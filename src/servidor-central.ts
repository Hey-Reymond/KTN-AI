import { readFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { AgendadorBoletim } from "./boletim/agendador.js";
import type { ConfigLeitoresBoletim } from "./boletim/leitores.js";
import type { OpcoesSinteseBoletim } from "./boletim/sintetizar.js";
import { GerenciadorProcessoBridge, type OpcoesProcessoBridge } from "./bridge-processo.js";
import { CofreSistemaKtn, type CofreKtn } from "./cofre.js";
import { GerenciadorConectoresMcp } from "./conectores/gerenciador.js";
import {
  FERRAMENTAS_MCP_LEITURA,
  GerenciadorServidorMcpCentral,
  montarServidorMcpCentral,
  type NomeFerramentaMcpCentral,
} from "./mcp-servidor.js";
import { GerenciadorProcessoOffice, type OpcoesProcessoOffice } from "./office-processo.js";
import { PainelCustos } from "./operacao/custos.js";
import { SecretarioEmail } from "./operacao/secretario.js";
import { VigiaSites } from "./operacao/vigia.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLICO = path.join(RAIZ, "app", "public");

function resolverPastaLocal(caminho: string | undefined, subpasta: string): string {
  const c = (caminho || "").trim();
  if (!c) return path.join(RAIZ, subpasta);
  if (process.platform !== "win32" && /^[A-Za-z]:[\\/]/.test(c)) {
    const base = process.env.KTN_ROOT_DIR ? path.resolve(process.env.KTN_ROOT_DIR) : path.join(os.homedir(), "KTN");
    return path.join(base, subpasta);
  }
  return path.resolve(c);
}

export interface OpcoesCentral {
  portaCentral?: number;
  office?: OpcoesProcessoOffice;
  /** Etapa 1: hub do KTN-Bridge (navegador real). `desligado: true` não sobe o hub. */
  bridge?: OpcoesProcessoBridge & { desligado?: boolean };
  cofre?: CofreKtn;
  /** Sobrescritas opcionais de URLs dos leitores/Claude/ntfy (usadas em testes com dados falsos). */
  leitoresOverride?: Partial<ConfigLeitoresBoletim>;
  sinteseOverride?: OpcoesSinteseBoletim;
  ntfyOverride?: { topico?: string; servidor?: string };
  iniciarAgendador?: boolean;
  iniciarVigia?: boolean;
  aoGerarBoletim?: (texto: string, ok: boolean) => void;
}

export interface ServidorCentral {
  servidor: http.Server;
  porta: number;
  url: string;
  office: GerenciadorProcessoOffice;
  bridge: GerenciadorProcessoBridge;
  boletim: AgendadorBoletim;
  conectores: GerenciadorConectoresMcp;
  mcpServidor: GerenciadorServidorMcpCentral;
  vigia: VigiaSites;
  secretario: SecretarioEmail;
  custos: PainelCustos;
  cofre: CofreKtn;
  fechar: () => Promise<void>;
}

const SEGREDOS_CONHECIDOS = [
  "claude-api",
  "codex-api",
  "cloudflare-api",
  "gmail-oauth",
  "resend",
  "central-leitura",
  "github-token",
];

async function proxyOffice(officeUrl: string, rota: string, corpo?: unknown) {
  const r = await fetch(`${officeUrl}${rota}`, {
    method: corpo === undefined ? "GET" : "POST",
    headers: {
      ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}),
      "X-KTN": "1",
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(10_000),
  });
  const json = await r.json().catch(() => ({ erro: `HTTP ${r.status}` }));
  return { status: r.status, body: json };
}

/** Ferramentas de navegador que a Central deixa ligar/desligar pelo HUD. */
const FERRAMENTAS_NAVEGADOR = ["ktn-bridge", "playwright"] as const;

/** Resumo do navegador real (Bridge) + ferramentas de navegador ligadas no Office, para o HUD. */
async function resumoNavegador(bridge: GerenciadorProcessoBridge, officeUrl: string, officeNoAr: boolean) {
  const status = await bridge.verificarSaude();
  let painel: any = null;
  if (status.noAr) {
    const r = await bridge.painel("/estado").catch(() => null);
    if (r?.status === 200) painel = r.body;
  }
  let ferramentas: any = null;
  if (officeNoAr) {
    const r = await proxyOffice(officeUrl, "/api/v1/ferramentas").catch(() => null);
    if (r?.status === 200) ferramentas = r.body;
  }
  return {
    bridge: status,
    // Código de pareamento e snippets de conexão ficam só no painel do próprio Bridge.
    liberarTodos: painel?.liberarTodos ?? true,
    dominiosLiberados: painel?.dominiosLiberados ?? [],
    dominiosBloqueados: painel?.dominiosBloqueados ?? [],
    dominiosProtegidosQtd: painel?.dominiosProtegidosQtd ?? 0,
    pendentes: painel?.pendentes ?? [],
    logs: ((painel?.logs ?? []) as any[])
      .filter((l) => !(l.agente === "ktn-ai-hud" && l.acao === "listar_abas"))
      .slice(0, 25),
    ferramentas: FERRAMENTAS_NAVEGADOR.map((id) => ({
      id,
      nome: ferramentas?.catalogo?.[id]?.nome ?? id,
      descricao: ferramentas?.catalogo?.[id]?.descricao ?? "",
      ligada: !!ferramentas?.estado?.[id]?.ligada,
      navegador: ferramentas?.estado?.[id]?.navegador ?? ferramentas?.catalogo?.[id]?.padrao ?? "",
      opcoes: Object.keys(ferramentas?.catalogo?.[id]?.navegadores ?? {}),
      paraApi: (ferramentas?.paraApi ?? []).includes(id),
    })),
    navegadoresInstalados: Object.keys(ferramentas?.navegadores ?? {}),
  };
}

/**
 * Sobe a Central de Comando do KTN-AI (Versões 1 e 2 · Fases 1 a 8):
 * - Fase 1: KTN-Office como processo filho (versão presa + workspace config)
 * - Fases 2-5: Config/Cofre, Supervisor+Codex, Aprovações 1 clique, Parar tudo, Boletim da manhã
 * - Fase 6: Conectores MCP padrão (stdio + HTTP + catálogo + guarda contra tool poisoning)
 * - Fase 7: KTN-AI como servidor MCP em 127.0.0.1 com token por programa
 * - Fase 8: Vigia dos sites, Secretário de e-mail (rascunhos amarelos) e Painel de custo
 * - Super J.A.R.V.I.S. Etapa 1: navegador real (KTN-Bridge auto-start + Playwright + painel no HUD)
 */
export async function iniciarCentral(opcoes: OpcoesCentral = {}): Promise<ServidorCentral> {
  const portaCentral = opcoes.portaCentral ?? Number(process.env.KTN_AI_PORT ?? 7790);
  const workspaceDir = path.resolve(opcoes.office?.workspaceDir ?? path.join(RAIZ, "config"));
  const cofre = opcoes.cofre ?? new CofreSistemaKtn("ktn-ai");

  const office = new GerenciadorProcessoOffice({
    ...opcoes.office,
    workspaceDir,
  });
  await office.iniciar();

  // Etapa 1: navegador real. O hub do KTN-Bridge sobe junto (ou é adotado se já estiver no ar).
  const bridge = new GerenciadorProcessoBridge(opcoes.bridge);
  if (!opcoes.bridge?.desligado) await bridge.iniciar();

  const wsJson = JSON.parse(readFileSync(path.join(workspaceDir, "workspace.json"), "utf8")) as {
    pastas?: { dados?: string };
    usuario?: { comoChamar?: string; tom?: string; formato?: string; horarioBoletim?: string };
    sites?: { nome: string; url: string }[];
    caixas?: string[];
    conectores?: Record<string, { base?: string; token?: string }>;
    notificacoes?: { ntfyTopico?: string; ntfyServidor?: string };
  };

  const dirDados = resolverPastaLocal(wsJson.pastas?.dados, "dados");
  const leitores: ConfigLeitoresBoletim = {
    sites: opcoes.leitoresOverride?.sites ?? wsJson.sites ?? [],
    caixas: opcoes.leitoresOverride?.caixas ?? wsJson.caixas ?? ["contato@", "suporte@", "financeiro@", "kaua@"],
    cloudflare: opcoes.leitoresOverride?.cloudflare ?? {
      base: wsJson.conectores?.cloudflare?.base,
      tokenRef: wsJson.conectores?.cloudflare?.token ?? "secret://cloudflare-api",
    },
    gmail: opcoes.leitoresOverride?.gmail ?? {
      tokenRef: wsJson.conectores?.gmail?.token ?? "secret://gmail-oauth",
    },
    central: opcoes.leitoresOverride?.central ?? {
      base: wsJson.conectores?.["ktn-central"]?.base,
      tokenRef: wsJson.conectores?.["ktn-central"]?.token ?? "secret://central-leitura",
    },
    timeoutMs: opcoes.leitoresOverride?.timeoutMs,
  };

  const ntfyCfg = opcoes.ntfyOverride ?? {
    topico: wsJson.notificacoes?.ntfyTopico,
    servidor: wsJson.notificacoes?.ntfyServidor,
  };

  const custos = new PainelCustos(dirDados);
  const conectores = new GerenciadorConectoresMcp(dirDados, cofre);
  const mcpServidor = new GerenciadorServidorMcpCentral(dirDados);
  const vigia = new VigiaSites({
    sites: leitores.sites,
    intervaloMin: 5,
    timeoutMs: leitores.timeoutMs,
    ntfy: ntfyCfg,
  });
  const secretario = new SecretarioEmail(dirDados, cofre, {
    gmailBaseUrl: leitores.gmail?.base,
    tokenRef: leitores.gmail?.tokenRef,
  });

  const boletim = new AgendadorBoletim(
    {
      horario: wsJson.usuario?.horarioBoletim || "08:00",
      dirBoletins: path.join(dirDados, "boletins"),
      leitores,
      sintese: {
        comoChamar: wsJson.usuario?.comoChamar,
        tom: wsJson.usuario?.tom,
        formato: wsJson.usuario?.formato,
        ...opcoes.sinteseOverride,
      },
      ntfy: ntfyCfg,
      officeUrl: office.url,
      aoGerar: (b) => {
        if (b.ok && b.tokens) {
          custos.registrar({
            ia: "claude",
            modelo: b.modelo || "claude-haiku-4-5",
            nivel: "basico",
            canal: "api",
            tokensEntrada: b.tokens.entrada,
            tokensSaida: b.tokens.saida,
            tarefa: "Boletim da manhã",
          });
        }
        opcoes.aoGerarBoletim?.(b.ok ? b.texto : b.aviso || "", b.ok);
      },
    },
    cofre,
  );

  if (opcoes.iniciarAgendador !== false) boletim.iniciar();
  if (opcoes.iniciarVigia !== false) vigia.iniciar();

  const app = express();
  app.use(express.json({ limit: "20mb" }));
  app.get("/favicon.ico", (_req: Request, res: Response) => {
    res
      .type("image/svg+xml")
      .send(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#050a12"/><circle cx="32" cy="32" r="22" fill="none" stroke="#2dd4ff" stroke-width="2.5" stroke-dasharray="18 6" opacity="0.85"/><circle cx="32" cy="32" r="14" fill="none" stroke="#8ef0ff" stroke-width="2"/><circle cx="32" cy="32" r="6" fill="#2dd4ff"/></svg>`,
      );
  });
  app.use(express.static(PUBLICO));

  // Fase 7: KTN-AI como servidor MCP padrão em 127.0.0.1/mcp
  montarServidorMcpCentral(app, mcpServidor, {
    boletim,
    vigia,
    officeUrl: () => office.url,
    estadoResumo: async () => {
      const saude = await office.verificarSaude();
      const apr = saude.noAr ? (await proxyOffice(office.url, "/api/v1/aprovacoes")).body : { pendentes: [] };
      const fr = saude.noAr ? (await proxyOffice(office.url, "/api/v1/frentes")).body : { frentes: [] };
      return {
        office: saude,
        aprovacoesPendentes: (apr.pendentes ?? []).length,
        frentesAtivas: (fr.frentes ?? []).filter((f: any) => ["na_fila", "trabalhando", "aguardando_voce"].includes(f.status)).length,
        vigia: vigia.estado(),
        custosMes: custos.resumoMes(),
      };
    },
  });

  const protegido = (req: Request, res: Response, next: NextFunction) => {
    if (req.get("X-KTN-AI") !== "1") {
      res.status(403).json({ erro: "Use a interface local do KTN-AI." });
      return;
    }
    next();
  };

  const tentar =
    (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
      try {
        const out = await fn(req, res);
        if (!res.headersSent) res.json(out ?? { ok: true });
      } catch (e) {
        if (!res.headersSent) res.status(400).json({ erro: e instanceof Error ? e.message : String(e) });
      }
    };

  const central = express.Router();

  central.get("/estado", async (_req: Request, res: Response) => {
    const saudeOffice = await office.verificarSaude();
    let workspace = null;
    let selos = null;
    let aprovacoes = { pendentes: [], historico: [] };
    let frentes = { supervisorId: "claude", maxFrentes: 4, frentes: [] };
    let auditoria = { arquivo: "", registros: [] };
    let historico = null;

    if (saudeOffice.noAr) {
      const [wsR, selosR, aprR, frR, audR, histR] = await Promise.all([
        proxyOffice(office.url, "/api/v1/workspace"),
        proxyOffice(office.url, "/api/v1/selos?apenasConectadas=1&semLocais=1"),
        proxyOffice(office.url, "/api/v1/aprovacoes"),
        proxyOffice(office.url, "/api/v1/frentes"),
        proxyOffice(office.url, "/api/v1/auditoria?limite=80"),
        proxyOffice(office.url, "/api/historico/status"),
      ]);
      if (wsR.status === 200) workspace = wsR.body;
      if (selosR.status === 200) selos = selosR.body;
      if (aprR.status === 200) aprovacoes = aprR.body;
      if (frR.status === 200) frentes = frR.body;
      if (audR.status === 200) auditoria = audR.body;
      if (histR.status === 200) historico = histR.body;
    }

    const cofreStatus = Object.fromEntries(SEGREDOS_CONHECIDOS.map((k) => [k, cofre.existe(k)]));
    const addrAtual = servidor.address();
    const portaAtual = typeof addrAtual === "object" && addrAtual ? addrAtual.port : portaCentral;

    res.json({
      ok: true,
      office: saudeOffice,
      workspace,
      selos,
      aprovacoes,
      frentes,
      auditoria,
      historico,
      boletins: boletim.listar(10),
      cofreStatus,
      // Versão 2 (Fases 6, 7 e 8)
      conectores: conectores.listar(),
      catalogoConectores: conectores.catalogo(),
      historicoConectores: conectores.historicoChamadas(30),
      mcpServidor: {
        ligado: mcpServidor.ligado,
        endpoint: `http://127.0.0.1:${portaAtual}/mcp`,
        clientes: mcpServidor.listarClientes(),
      },
      vigia: vigia.estado(),
      secretario: {
        caixas: leitores.caixas,
        rascunhos: secretario.listar(20),
      },
      custos: custos.resumoMes(),
      // Super J.A.R.V.I.S. · Etapa 1
      navegador: await resumoNavegador(bridge, office.url, saudeOffice.noAr),
    });
  });

  central.post("/selos/checar", protegido, async (_req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/selos/checar", {
      apenasConectadas: true,
      semLocais: true,
    });
    res.status(r.status).json(r.body);
  });

  central.post("/aprovacoes/responder", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/aprovacoes/responder", {
      id: req.body?.id,
      aprovar: !!req.body?.aprovar,
      sempre: false,
    });
    res.status(r.status).json(r.body);
  });

  central.post("/parar-tudo", protegido, async (req, res) => {
    // O navegador real é travado primeiro: nenhuma IA clica/digita enquanto o resto é cancelado.
    let navegadorPausado = false;
    if ((await bridge.verificarSaude()).noAr) {
      const p = await bridge.painel("/pausa", { pausado: true }).catch(() => null);
      navegadorPausado = p?.status === 200;
    }
    const r = await proxyOffice(office.url, "/api/v1/parar-tudo", {
      motivo: req.body?.motivo || "Botão Parar tudo clicado no KTN-AI.",
    });
    res.status(r.status).json({ ...r.body, navegadorPausado });
  });

  // ---------- Super J.A.R.V.I.S. · Etapa 1: Navegador real ----------
  const exigirBridge = async () => {
    const st = await bridge.verificarSaude();
    if (!st.noAr) throw new Error(st.ultimoErro || "KTN-Bridge fora do ar.");
  };
  const painelBridge = async (rota: string, corpo: unknown) => {
    await exigirBridge();
    const r = await bridge.painel(rota, corpo);
    if (r.status !== 200) throw new Error(r.body?.erro || `HTTP ${r.status}`);
    return r.body;
  };

  central.get("/navegador/abas", tentar(async () => {
    await exigirBridge();
    const r = await bridge.abas();
    if (r.status !== 200) return { navegador: null, abas: [], aviso: r.body?.erro || `HTTP ${r.status}` };
    return r.body;
  }));
  central.post("/navegador/pausa", protegido, tentar((req) => painelBridge("/pausa", { pausado: !!req.body?.pausado })));
  central.post("/navegador/confirmar-escrita", protegido, tentar((req) =>
    painelBridge("/confirmar-escrita", { confirmar: !!req.body?.confirmar }),
  ));
  central.post("/navegador/liberar-todos", protegido, tentar((req) =>
    painelBridge("/liberar-todos", { ligado: !!req.body?.ligado }),
  ));
  central.post("/navegador/confirmacao", protegido, tentar((req) =>
    painelBridge("/confirmacao/responder", { id: String(req.body?.id ?? ""), permitir: !!req.body?.permitir }),
  ));
  central.post("/navegador/dominio", protegido, tentar((req) => {
    const acao = String(req.body?.acao ?? "");
    if (!["liberar", "remover", "bloquear"].includes(acao)) throw new Error("Ação de domínio inválida.");
    return painelBridge(`/dominio/${acao}`, { dominio: String(req.body?.dominio ?? "") });
  }));
  central.post("/navegador/ferramenta", protegido, async (req, res) => {
    const id = String(req.body?.id ?? "");
    if (!(FERRAMENTAS_NAVEGADOR as readonly string[]).includes(id)) {
      res.status(400).json({ erro: "Ferramenta de navegador inválida." });
      return;
    }
    const r = await proxyOffice(office.url, "/api/ferramenta", {
      id,
      ...(typeof req.body?.ligada === "boolean" ? { ligada: req.body.ligada } : {}),
      ...(typeof req.body?.navegador === "string" ? { navegador: req.body.navegador } : {}),
    });
    res.status(r.status).json(r.body);
  });
  central.post("/navegador/religar", protegido, tentar(async () => {
    if (bridge.ehExterno) throw new Error("O KTN-Bridge foi ligado fora da Central; feche-o por lá para religar.");
    return bridge.religar();
  }));

  central.post("/boletim/agora", protegido, async (_req, res) => {
    const resultado = await boletim.executarAgora();
    res.status(resultado.boletim.ok ? 200 : 400).json(resultado);
  });

  central.post("/workspace/usuario", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/workspace/usuario", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/workspace/pastas", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/workspace/pastas", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/historico/sincronizar", protegido, async (_req, res) => {
    const r = await proxyOffice(office.url, "/api/historico/sincronizar", {});
    res.status(r.status).json(r.body);
  });

  central.post("/workspace/contas", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/workspace/contas", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/frentes/abrir", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/frentes/abrir", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/cofre/definir", protegido, tentar((req) => {
    const nome = String(req.body?.nome ?? "").trim();
    const valor = String(req.body?.valor ?? "").trim();
    if (!nome || !valor) throw new Error("Informe o nome do segredo e o valor.");
    cofre.definir(nome, valor);
    return { ok: true, nome, salvo: true };
  }));

  // ---------- Fase 6: Conectores MCP ----------
  central.post("/conectores/catalogo", protegido, tentar((req) => ({
    conector: conectores.adicionarDoCatalogo(String(req.body?.id ?? ""), {
      confirmadoComandoLocal: !!req.body?.confirmadoComandoLocal,
    }),
  })));
  central.post("/conectores/adicionar", protegido, tentar((req) => ({
    conector: conectores.adicionar(req.body ?? {}),
  })));
  central.post("/conectores/alternar", protegido, tentar((req) => ({
    conector: conectores.alternarConector(String(req.body?.id ?? ""), !!req.body?.habilitado),
  })));
  central.post("/conectores/testar", protegido, tentar((req) => conectores.testarEListarFerramentas(String(req.body?.id ?? ""))));
  central.post("/conectores/ferramenta", protegido, tentar((req) => ({
    ferramenta: conectores.configurarFerramenta(String(req.body?.id ?? ""), String(req.body?.ferramenta ?? ""), {
      habilitada: typeof req.body?.habilitada === "boolean" ? req.body.habilitada : undefined,
      nivel: req.body?.nivel,
      aceitarNovaDescricao: !!req.body?.aceitarNovaDescricao,
    }),
  })));
  central.post("/conectores/chamar", protegido, tentar((req) => conectores.chamarFerramenta({
    conectorId: String(req.body?.id ?? ""),
    ferramenta: String(req.body?.ferramenta ?? ""),
    args: req.body?.args,
    agente: String(req.body?.agente ?? "claude"),
    perfil: String(req.body?.perfil ?? "orquestrador"),
    aprovadoPeloHumano: !!req.body?.aprovadoPeloHumano,
  })));
  central.post("/conectores/remover", protegido, tentar((req) => ({
    removido: conectores.remover(String(req.body?.id ?? "")),
  })));

  // ---------- Fase 7: KTN-AI como Servidor MCP ----------
  central.post("/mcp-servidor/alternar", protegido, tentar((req) => {
    mcpServidor.definirLigado(!!req.body?.ligado);
    return { ligado: mcpServidor.ligado };
  }));
  central.post("/mcp-servidor/cliente", protegido, tentar((req) => {
    const ferramentas: NomeFerramentaMcpCentral[] = Array.isArray(req.body?.ferramentas)
      ? req.body.ferramentas
      : [...FERRAMENTAS_MCP_LEITURA];
    return mcpServidor.criarCliente(String(req.body?.nome ?? ""), ferramentas);
  }));
  central.post("/mcp-servidor/revogar", protegido, tentar((req) => ({
    revogado: mcpServidor.revogarCliente(String(req.body?.id ?? "")),
  })));

  // ---------- Fase 8: Vigia, Secretário e Painel de Custo ----------
  central.post("/vigia/verificar", protegido, tentar(() => vigia.verificarAgora()));
  central.post("/secretario/rascunho", protegido, tentar((req) =>
    secretario.criarRascunho({
      caixa: String(req.body?.caixa ?? "contato@"),
      para: String(req.body?.para ?? ""),
      assunto: String(req.body?.assunto ?? ""),
      corpo: String(req.body?.corpo ?? ""),
    }),
  ));
  central.post("/custos/registrar", protegido, tentar((req) => ({
    registro: custos.registrar({
      ia: String(req.body?.ia ?? "claude"),
      modelo: String(req.body?.modelo ?? "desconhecido"),
      nivel: req.body?.nivel,
      canal: req.body?.canal === "cli" ? "cli" : "api",
      tokensEntrada: Number(req.body?.tokensEntrada) || 0,
      tokensSaida: Number(req.body?.tokensSaida) || 0,
      tarefa: req.body?.tarefa,
    }),
  })));

  app.use("/central", central);

  const servidor = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(portaCentral, "127.0.0.1", () => resolve());
  });
  const addr = servidor.address();
  const portaReal = typeof addr === "object" && addr ? addr.port : portaCentral;

  return {
    servidor,
    porta: portaReal,
    url: `http://127.0.0.1:${portaReal}`,
    office,
    bridge,
    boletim,
    conectores,
    mcpServidor,
    vigia,
    secretario,
    custos,
    cofre,
    fechar: async () => {
      boletim.parar();
      vigia.parar();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
      await bridge.parar();
      await office.parar();
    },
  };
}
