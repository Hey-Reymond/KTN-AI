import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import type { AgendadorBoletim } from "./boletim/agendador.js";
import type { VigiaSites } from "./operacao/vigia.js";

export const FERRAMENTAS_MCP_LEITURA = [
  "ler_boletim",
  "status_central",
  "buscar_biblioteca",
  "status_sites",
] as const;

export const TODAS_FERRAMENTAS_MCP = [
  ...FERRAMENTAS_MCP_LEITURA,
  "pedir_ao_supervisor",
] as const;

export type NomeFerramentaMcpCentral = (typeof TODAS_FERRAMENTAS_MCP)[number];

export interface ClienteMcpAutorizado {
  id: string;
  nome: string; // ex.: "Claude Desktop", "Cursor", "VS Code"
  tokenHash: string;
  prefixoToken: string;
  ferramentas: NomeFerramentaMcpCentral[];
  criadoEm: string;
  ultimoUsoEm?: string;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Fase 7 — KTN-AI como servidor MCP padrão em `127.0.0.1`:
 * - Liga/desliga por chave.
 * - Emite um token individual por programa cliente (Claude Desktop, Cursor, VS Code).
 * - Padrão é somente leitura (`ler_boletim`, `status_central`, `buscar_biblioteca`, `status_sites`).
 * - `pedir_ao_supervisor` só entra se habilitado explicitamente para o cliente.
 */
export class GerenciadorServidorMcpCentral {
  private clientes = new Map<string, ClienteMcpAutorizado>();
  private arquivo: string;
  ligado = true;

  constructor(dirDados: string) {
    this.arquivo = path.join(path.resolve(dirDados), "mcp-servidor-clientes.json");
    this.carregar();
  }

  private carregar() {
    if (!existsSync(this.arquivo)) return;
    try {
      const dados = JSON.parse(readFileSync(this.arquivo, "utf8")) as {
        ligado?: boolean;
        clientes?: ClienteMcpAutorizado[];
      };
      if (typeof dados.ligado === "boolean") this.ligado = dados.ligado;
      for (const c of dados.clientes ?? []) this.clientes.set(c.id, c);
    } catch {
      // ignora arquivo corrompido
    }
  }

  private salvar() {
    try {
      mkdirSync(path.dirname(this.arquivo), { recursive: true });
      writeFileSync(
        this.arquivo,
        JSON.stringify({ ligado: this.ligado, clientes: [...this.clientes.values()] }, null, 2) + "\n",
        { mode: 0o600 },
      );
    } catch {
      // erro de disco não interrompe o servidor
    }
  }

  definirLigado(ligado: boolean) {
    this.ligado = ligado;
    this.salvar();
  }

  /** Cria um cliente autorizado e devolve o token puro UMA ÚNICA VEZ. */
  criarCliente(
    nome: string,
    ferramentas: NomeFerramentaMcpCentral[] = [...FERRAMENTAS_MCP_LEITURA],
  ): { cliente: ClienteMcpAutorizado; token: string } {
    const limpo = nome.trim().slice(0, 60);
    if (!limpo) throw new Error("Informe o nome do programa cliente (ex.: Claude Desktop).");
    const permitidas = ferramentas.filter((f) => TODAS_FERRAMENTAS_MCP.includes(f));
    const token = "ktn_mcp_" + crypto.randomBytes(24).toString("hex");
    const cliente: ClienteMcpAutorizado = {
      id: "cli_" + crypto.randomBytes(5).toString("hex"),
      nome: limpo,
      tokenHash: hashToken(token),
      prefixoToken: token.slice(0, 14) + "…",
      ferramentas: permitidas.length ? permitidas : [...FERRAMENTAS_MCP_LEITURA],
      criadoEm: new Date().toISOString(),
    };
    this.clientes.set(cliente.id, cliente);
    this.salvar();
    return { cliente, token };
  }

  revogarCliente(id: string): boolean {
    const ok = this.clientes.delete(id);
    if (ok) this.salvar();
    return ok;
  }

  listarClientes(): Omit<ClienteMcpAutorizado, "tokenHash">[] {
    return [...this.clientes.values()].map(({ tokenHash: _h, ...pub }) => pub);
  }

  validarToken(bruto: string | undefined | null): ClienteMcpAutorizado | null {
    if (!bruto) return null;
    const limpo = bruto.replace(/^Bearer\s+/i, "").trim();
    if (!limpo) return null;
    const alvo = Buffer.from(hashToken(limpo), "hex");
    for (const c of this.clientes.values()) {
      const ref = Buffer.from(c.tokenHash, "hex");
      if (ref.length === alvo.length && crypto.timingSafeEqual(ref, alvo)) {
        c.ultimoUsoEm = new Date().toISOString();
        return c;
      }
    }
    return null;
  }
}

export function montarServidorMcpCentral(
  app: Express,
  gerenciador: GerenciadorServidorMcpCentral,
  deps: {
    boletim: AgendadorBoletim;
    vigia: VigiaSites;
    officeUrl: () => string;
    estadoResumo: () => Promise<unknown>;
  },
) {
  const criarServidorParaCliente = (cliente: ClienteMcpAutorizado) => {
    const server = new McpServer(
      { name: "ktn-ai-central", version: "2.0.0" },
      {
        instructions:
          "Você está conectado ao KTN-AI (Central de Comando J.A.R.V.I.S.). Por padrão este acesso é somente leitura. Ações vermelhas sempre exigem aprovação no app do KTN-AI.",
      },
    );

    const okJson = (d: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(d, null, 2) }],
    });

    if (cliente.ferramentas.includes("ler_boletim")) {
      server.registerTool(
        "ler_boletim",
        {
          description: "Lê o último boletim matinal gerado pelo KTN-AI (somente leitura).",
          annotations: { readOnlyHint: true },
          inputSchema: {},
        },
        async () => {
          const lista = deps.boletim.listar(1);
          return okJson(lista[0] ?? { aviso: "Nenhum boletim gerado ainda." });
        },
      );
    }

    if (cliente.ferramentas.includes("status_central")) {
      server.registerTool(
        "status_central",
        {
          description: "Retorna o estado atual da Central de Comando (Office, selos, frentes, aprovações pendentes).",
          annotations: { readOnlyHint: true },
          inputSchema: {},
        },
        async () => okJson(await deps.estadoResumo()),
      );
    }

    if (cliente.ferramentas.includes("status_sites")) {
      server.registerTool(
        "status_sites",
        {
          description: "Retorna o monitoramento atual dos sites da KTN pelo Vigia (somente leitura).",
          annotations: { readOnlyHint: true },
          inputSchema: {},
        },
        async () => okJson(deps.vigia.estado()),
      );
    }

    if (cliente.ferramentas.includes("buscar_biblioteca")) {
      server.registerTool(
        "buscar_biblioteca",
        {
          description: "Busca entregas, anexos e repositórios salvos na biblioteca compartilhada do KTN-Office.",
          annotations: { readOnlyHint: true },
          inputSchema: {
            busca: z.string().default("").describe("Termos de busca"),
          },
        },
        async ({ busca }) => {
          const r = await fetch(`${deps.officeUrl()}/api/biblioteca?busca=${encodeURIComponent(busca)}`, {
            signal: AbortSignal.timeout(5000),
          });
          return okJson(await r.json());
        },
      );
    }

    if (cliente.ferramentas.includes("pedir_ao_supervisor")) {
      server.registerTool(
        "pedir_ao_supervisor",
        {
          description: "Envia uma tarefa/pedido para a conversa principal do supervisor (ações vermelhas continuam aguardando clique).",
          inputSchema: {
            texto: z.string().min(1).max(4000).describe("Pedido ao supervisor"),
          },
        },
        async ({ texto }) => {
          const r = await fetch(`${deps.officeUrl()}/api/mensagem`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-KTN": "1" },
            body: JSON.stringify({ texto: `[Via MCP · ${cliente.nome}] ${texto}`, para: "claude" }),
            signal: AbortSignal.timeout(8000),
          });
          return okJson(await r.json());
        },
      );
    }

    return server;
  };

  app.post("/mcp", async (req: Request, res: Response) => {
    if (!gerenciador.ligado) {
      res.status(503).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Servidor MCP do KTN-AI está desligado nas configurações." },
        id: null,
      });
      return;
    }

    const tokenBruto = req.get("Authorization") || req.get("X-MCP-Token") || "";
    const cliente = gerenciador.validarToken(tokenBruto);
    if (!cliente) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Token MCP ausente ou inválido. Gere um token na aba Servidor MCP do KTN-AI." },
        id: null,
      });
      return;
    }

    const server = criarServidorParaCliente(cliente);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno no servidor MCP" }, id: null });
      }
    }
  });
}
