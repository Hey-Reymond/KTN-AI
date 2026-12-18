import { resolverRefSegredo, type CofreKtn } from "../cofre.js";

export interface SiteConfig {
  nome: string;
  url: string;
}

export interface ResultadoSite {
  nome: string;
  url: string;
  noAr: boolean;
  statusHttp: number | null;
  latenciaMs: number;
  erro?: string;
}

export interface ResultadoWorkers {
  configurado: boolean;
  totalErros24h: number;
  workers: { nome: string; erros: number; ultimoErro?: string }[];
  aviso?: string;
}

export interface ResultadoEmails {
  configurado: boolean;
  totalNovos: number;
  porCaixa: Record<string, { quantidade: number; assuntos: string[] }>;
  aviso?: string;
}

export interface ResultadoLeads {
  configurado: boolean;
  totalNovos: number;
  leads: { nome: string; origem?: string; criadoEm?: string }[];
  aviso?: string;
}

export interface ColetaBoletim {
  coletadoEm: string;
  sites: ResultadoSite[];
  workers: ResultadoWorkers;
  emails: ResultadoEmails;
  leads: ResultadoLeads;
}

export interface ConfigLeitoresBoletim {
  sites: SiteConfig[];
  caixas: string[];
  cloudflare?: { base?: string; accountId?: string; tokenRef?: string };
  gmail?: { base?: string; tokenRef?: string };
  central?: { base?: string; tokenRef?: string };
  timeoutMs?: number;
}

/** 1. Checagem HTTP somente leitura dos sites configurados (nível verde). */
export async function lerSitesNoAr(sites: SiteConfig[], timeoutMs = 8000): Promise<ResultadoSite[]> {
  return Promise.all(
    sites.map(async (site) => {
      const inicio = Date.now();
      try {
        const r = await fetch(site.url, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        return {
          nome: site.nome,
          url: site.url,
          noAr: r.status >= 200 && r.status < 400,
          statusHttp: r.status,
          latenciaMs: Date.now() - inicio,
        };
      } catch (e) {
        return {
          nome: site.nome,
          url: site.url,
          noAr: false,
          statusHttp: null,
          latenciaMs: Date.now() - inicio,
          erro: e instanceof Error ? e.message : String(e),
        };
      }
    }),
  );
}

/** 2. Leitura somente-leitura de erros de Workers na API da Cloudflare (nível verde). */
export async function lerErrosWorkers(
  cfg: ConfigLeitoresBoletim["cloudflare"],
  cofre: CofreKtn,
  timeoutMs = 8000,
): Promise<ResultadoWorkers> {
  const token = resolverRefSegredo(cfg?.tokenRef ?? "secret://cloudflare-api", cofre);
  if (!cfg?.base || !token) {
    return {
      configurado: false,
      totalErros24h: 0,
      workers: [],
      aviso: "Cloudflare não configurada ou token ausente no cofre (secret://cloudflare-api).",
    };
  }
  const base = cfg.base.replace(/\/+$/, "");
  const accountId = cfg.accountId || cofre.obter("cloudflare-account-id") || "default";
  try {
    const r = await fetch(`${base}/accounts/${encodeURIComponent(accountId)}/workers/errors`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      return {
        configurado: true,
        totalErros24h: 0,
        workers: [],
        aviso: `API da Cloudflare respondeu HTTP ${r.status}.`,
      };
    }
    const json = (await r.json()) as {
      result?: { nome?: string; name?: string; erros?: number; errors?: number; ultimoErro?: string; lastError?: string }[];
    };
    const lista = Array.isArray(json?.result) ? json.result : [];
    const workers = lista.map((w) => ({
      nome: String(w.nome ?? w.name ?? "worker"),
      erros: Number(w.erros ?? w.errors ?? 0),
      ultimoErro: w.ultimoErro ?? w.lastError,
    }));
    const totalErros24h = workers.reduce((s, w) => s + w.erros, 0);
    return { configurado: true, totalErros24h, workers };
  } catch (e) {
    return {
      configurado: true,
      totalErros24h: 0,
      workers: [],
      aviso: `Falha ao consultar Workers: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/** 3. Leitura somente-leitura de e-mails novos no Gmail separados por caixa (nível verde). */
export async function lerEmailsNovos(
  caixas: string[],
  cfg: ConfigLeitoresBoletim["gmail"],
  cofre: CofreKtn,
  timeoutMs = 8000,
): Promise<ResultadoEmails> {
  const token = resolverRefSegredo(cfg?.tokenRef ?? "secret://gmail-oauth", cofre);
  const porCaixa: ResultadoEmails["porCaixa"] = {};
  for (const c of caixas) porCaixa[c] = { quantidade: 0, assuntos: [] };

  if (!token) {
    return {
      configurado: false,
      totalNovos: 0,
      porCaixa,
      aviso: "Gmail não conectado (token ausente no cofre: secret://gmail-oauth).",
    };
  }

  const base = (cfg?.base || "https://gmail.googleapis.com/gmail/v1/users/me").replace(/\/+$/, "");
  try {
    const r = await fetch(`${base}/messages?q=${encodeURIComponent("is:unread newer_than:1d")}&maxResults=30`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      return { configurado: true, totalNovos: 0, porCaixa, aviso: `Gmail API respondeu HTTP ${r.status}.` };
    }
    const json = (await r.json()) as {
      messages?: { id: string; to?: string; subject?: string }[];
    };
    const msgs = Array.isArray(json?.messages) ? json.messages : [];
    let totalNovos = 0;

    for (const m of msgs) {
      let destino = m.to ?? "";
      let assunto = m.subject ?? "";
      // Se o endpoint devolver apenas IDs (formato padrão Gmail API), busca os headers To/Subject.
      if (!destino && !assunto && m.id) {
        const det = await fetch(`${base}/messages/${encodeURIComponent(m.id)}?format=metadata`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (det.ok) {
          const d = (await det.json()) as {
            payload?: { headers?: { name: string; value: string }[] };
          };
          const headers = d.payload?.headers ?? [];
          destino = headers.find((h) => h.name.toLowerCase() === "to")?.value ?? "";
          assunto = headers.find((h) => h.name.toLowerCase() === "subject")?.value ?? "(sem assunto)";
        }
      }
      const caixaMatch = caixas.find((c) => destino.toLowerCase().includes(c.toLowerCase())) ?? "outras";
      if (!porCaixa[caixaMatch]) porCaixa[caixaMatch] = { quantidade: 0, assuntos: [] };
      porCaixa[caixaMatch].quantidade++;
      if (assunto) porCaixa[caixaMatch].assuntos.push(assunto.slice(0, 120));
      totalNovos++;
    }

    return { configurado: true, totalNovos, porCaixa };
  } catch (e) {
    return {
      configurado: true,
      totalNovos: 0,
      porCaixa,
      aviso: `Falha ao ler Gmail: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/** 4. Leitura opcional somente-leitura de leads novos na API da KTN-Central (nível verde). */
export async function lerLeadsCentral(
  cfg: ConfigLeitoresBoletim["central"],
  cofre: CofreKtn,
  timeoutMs = 8000,
): Promise<ResultadoLeads> {
  const token = resolverRefSegredo(cfg?.tokenRef ?? "secret://central-leitura", cofre);
  if (!cfg?.base || !token) {
    return {
      configurado: false,
      totalNovos: 0,
      leads: [],
      aviso: "KTN-Central sem token de leitura no cofre (secret://central-leitura).",
    };
  }
  const base = cfg.base.replace(/\/+$/, "");
  try {
    const r = await fetch(`${base}/api/v1/leads?periodo=24h`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      return {
        configurado: true,
        totalNovos: 0,
        leads: [],
        aviso: `KTN-Central respondeu HTTP ${r.status}.`,
      };
    }
    const json = (await r.json()) as {
      leads?: { nome?: string; name?: string; origem?: string; source?: string; criadoEm?: string; createdAt?: string }[];
    };
    const lista = Array.isArray(json?.leads) ? json.leads : [];
    const leads = lista.map((l) => ({
      nome: String(l.nome ?? l.name ?? "Lead"),
      origem: l.origem ?? l.source,
      criadoEm: l.criadoEm ?? l.createdAt,
    }));
    return { configurado: true, totalNovos: leads.length, leads };
  } catch (e) {
    return {
      configurado: true,
      totalNovos: 0,
      leads: [],
      aviso: `KTN-Central indisponível: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/** Executa todos os leitores fixos (somente leitura / nível verde) em paralelo. */
export async function coletarDadosBoletim(cfg: ConfigLeitoresBoletim, cofre: CofreKtn): Promise<ColetaBoletim> {
  const timeout = cfg.timeoutMs ?? 8000;
  const [sites, workers, emails, leads] = await Promise.all([
    lerSitesNoAr(cfg.sites, timeout),
    lerErrosWorkers(cfg.cloudflare, cofre, timeout),
    lerEmailsNovos(cfg.caixas, cfg.gmail, cofre, timeout),
    lerLeadsCentral(cfg.central, cofre, timeout),
  ]);
  return {
    coletadoEm: new Date().toISOString(),
    sites,
    workers,
    emails,
    leads,
  };
}
