import { readFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { AgendadorBoletim } from "./boletim/agendador.js";
import type { ConfigLeitoresBoletim } from "./boletim/leitores.js";
import type { OpcoesSinteseBoletim } from "./boletim/sintetizar.js";
import { CofreSistemaKtn, type CofreKtn } from "./cofre.js";
import { GerenciadorProcessoOffice, type OpcoesProcessoOffice } from "./office-processo.js";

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
  cofre?: CofreKtn;
  /** Sobrescritas opcionais de URLs dos leitores/Claude/ntfy (usadas em testes com dados falsos). */
  leitoresOverride?: Partial<ConfigLeitoresBoletim>;
  sinteseOverride?: OpcoesSinteseBoletim;
  ntfyOverride?: { topico?: string; servidor?: string };
  iniciarAgendador?: boolean;
  aoGerarBoletim?: (texto: string, ok: boolean) => void;
}

export interface ServidorCentral {
  servidor: http.Server;
  porta: number;
  url: string;
  office: GerenciadorProcessoOffice;
  boletim: AgendadorBoletim;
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

/**
 * Sobe a Central de Comando do KTN-AI:
 * 1. Sobe o servidor do KTN-Office como processo filho (versão presa + workspace config).
 * 2. Liga o agendador do Boletim da manhã (Fase 5).
 * 3. Expõe a tela da Central de Comando + API `/central/*` em 127.0.0.1.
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

  // Lê workspace.json para montar leitores fixos do boletim da manhã.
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
      ntfy: opcoes.ntfyOverride ?? {
        topico: wsJson.notificacoes?.ntfyTopico,
        servidor: wsJson.notificacoes?.ntfyServidor,
      },
      officeUrl: office.url,
      aoGerar: (b) => opcoes.aoGerarBoletim?.(b.ok ? b.texto : b.aviso || "", b.ok),
    },
    cofre,
  );

  if (opcoes.iniciarAgendador !== false) {
    boletim.iniciar();
  }

  const app = express();
  app.use(express.json({ limit: "20mb" }));
  app.get("/favicon.ico", (_req: Request, res: Response) => {
    res
      .type("image/svg+xml")
      .send(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2563eb"/><stop offset="100%" stop-color="#06b6d4"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-weight="800" font-size="22">KTN</text></svg>`,
      );
  });
  app.use(express.static(PUBLICO));

  const protegido = (req: Request, res: Response, next: NextFunction) => {
    if (req.get("X-KTN-AI") !== "1") {
      res.status(403).json({ erro: "Use a interface local do KTN-AI." });
      return;
    }
    next();
  };

  const central = express.Router();

  central.get("/estado", async (_req: Request, res: Response) => {
    const saudeOffice = await office.verificarSaude();
    let workspace = null;
    let selos = null;
    let aprovacoes = { pendentes: [], historico: [] };
    let frentes = { supervisorId: "claude", maxFrentes: 4, frentes: [] };
    let auditoria = { arquivo: "", registros: [] };

    if (saudeOffice.noAr) {
      const [wsR, selosR, aprR, frR, audR] = await Promise.all([
        proxyOffice(office.url, "/api/v1/workspace"),
        proxyOffice(office.url, "/api/v1/selos?apenasConectadas=1&semLocais=1"),
        proxyOffice(office.url, "/api/v1/aprovacoes"),
        proxyOffice(office.url, "/api/v1/frentes"),
        proxyOffice(office.url, "/api/v1/auditoria?limite=80"),
      ]);
      if (wsR.status === 200) workspace = wsR.body;
      if (selosR.status === 200) selos = selosR.body;
      if (aprR.status === 200) aprovacoes = aprR.body;
      if (frR.status === 200) frentes = frR.body;
      if (audR.status === 200) auditoria = audR.body;
    }

    const cofreStatus = Object.fromEntries(SEGREDOS_CONHECIDOS.map((k) => [k, cofre.existe(k)]));

    res.json({
      ok: true,
      office: saudeOffice,
      workspace,
      selos,
      aprovacoes,
      frentes,
      auditoria,
      boletins: boletim.listar(10),
      cofreStatus,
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
      // Na Central de Comando, ações vermelhas NUNCA enviam sempre: true.
      sempre: false,
    });
    res.status(r.status).json(r.body);
  });

  central.post("/parar-tudo", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/parar-tudo", {
      motivo: req.body?.motivo || "Botão Parar tudo clicado no KTN-AI.",
    });
    res.status(r.status).json(r.body);
  });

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

  central.post("/workspace/contas", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/workspace/contas", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/frentes/abrir", protegido, async (req, res) => {
    const r = await proxyOffice(office.url, "/api/v1/frentes/abrir", req.body);
    res.status(r.status).json(r.body);
  });

  central.post("/cofre/definir", protegido, (req, res) => {
    try {
      const nome = String(req.body?.nome ?? "").trim();
      const valor = String(req.body?.valor ?? "").trim();
      if (!nome || !valor) {
        res.status(400).json({ erro: "Informe o nome do segredo e o valor." });
        return;
      }
      cofre.definir(nome, valor);
      res.json({ ok: true, nome, salvo: true });
    } catch (e) {
      res.status(400).json({ erro: e instanceof Error ? e.message : String(e) });
    }
  });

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
    boletim,
    cofre,
    fechar: async () => {
      boletim.parar();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
      await office.parar();
    },
  };
}
