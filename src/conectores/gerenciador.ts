import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { resolverRefSegredo, type CofreKtn } from "../cofre.js";
import { CATALOGO_CONECTORES, type NivelConector } from "./catalogo.js";

export interface FerramentaConector {
  nome: string;
  descricao: string;
  hashDescricao: string;
  habilitada: boolean;
  nivel: NivelConector;
  sugestaoServidor?: NivelConector;
  /** true se o servidor mudou a descrição após aprovação (proteção contra tool poisoning). */
  alertaMudancaDescricao: boolean;
  descricaoAnterior?: string;
}

export interface ConectorConfigurado {
  id: string;
  nome: string;
  tipo: "mcp-http" | "mcp-stdio";
  url?: string;
  comando?: string;
  args?: string[];
  segredoRef?: string;
  perfis: string[];
  habilitado: boolean;
  incompleto: boolean;
  versaoFixa: boolean;
  confirmadoComandoLocal?: boolean;
  ferramentas: Record<string, FerramentaConector>;
  ultimoTesteEm?: string;
  ultimoErro?: string;
}

export interface RegistroChamadaConector {
  quando: string;
  conectorId: string;
  ferramenta: string;
  agente: string;
  perfil: string;
  nivel: NivelConector;
  status: "ok" | "bloqueado" | "aguardando_aprovacao" | "erro";
  resumo: string;
}

function hashTexto(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
}

function validarUrlConector(urlStr: string) {
  const u = new URL(urlStr);
  const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
    throw new Error("Conectores remotos devem usar HTTPS (HTTP só é aceito em 127.0.0.1/localhost).");
  }
}

function validarComandoLocalFixo(comando: string, args: string[]) {
  if (!comando.trim()) throw new Error("Informe o comando do servidor MCP local.");
  if (args.some((a) => /@latest\b/i.test(a))) {
    throw new Error('Versão fixa obrigatória: substitua "@latest" por uma versão exata no conector local.');
  }
}

/**
 * Fase 6 — Gerenciador de Conectores MCP no padrão oficial (stdio e HTTP):
 * - Guarda estado fora do git (`<dados>/conectores.json`), nunca gravando segredos.
 * - Conector com segredo ausente no cofre fica marcado como "incompleto" e desligado.
 * - Ferramenta nova ou sem anotação entra como "vermelho" até o usuário rebaixar.
 * - Detecta mudança silenciosa na descrição de ferramenta (proteção contra prompt injection / tool poisoning).
 * - Filtra ferramentas por perfil do agente.
 */
export class GerenciadorConectoresMcp {
  private conectores = new Map<string, ConectorConfigurado>();
  private historico: RegistroChamadaConector[] = [];
  private arquivoEstado: string;

  constructor(
    dirDados: string,
    private cofre: CofreKtn,
  ) {
    this.arquivoEstado = path.join(path.resolve(dirDados), "conectores-mcp.json");
    this.carregar();
  }

  private carregar() {
    if (!existsSync(this.arquivoEstado)) return;
    try {
      const bruto = JSON.parse(readFileSync(this.arquivoEstado, "utf8")) as {
        conectores?: ConectorConfigurado[];
        historico?: RegistroChamadaConector[];
      };
      for (const c of bruto.conectores ?? []) this.conectores.set(c.id, c);
      this.historico = Array.isArray(bruto.historico) ? bruto.historico.slice(0, 200) : [];
    } catch {
      // ignora arquivo corrompido
    }
  }

  private salvar() {
    try {
      mkdirSync(path.dirname(this.arquivoEstado), { recursive: true });
      writeFileSync(
        this.arquivoEstado,
        JSON.stringify(
          {
            conectores: [...this.conectores.values()],
            historico: this.historico.slice(0, 200),
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
    } catch {
      // erro de disco não interrompe o app
    }
  }

  private atualizarStatusIncompleto(c: ConectorConfigurado) {
    if (!c.segredoRef) {
      c.incompleto = false;
      return;
    }
    const temSegredo = resolverRefSegredo(c.segredoRef, this.cofre) !== null;
    c.incompleto = !temSegredo;
    if (c.incompleto) c.habilitado = false;
  }

  catalogo() {
    return CATALOGO_CONECTORES.map((item) => ({
      ...item,
      instalado: this.conectores.has(item.id),
      segredoNoCofre: item.segredoRef ? resolverRefSegredo(item.segredoRef, this.cofre) !== null : true,
    }));
  }

  listar(): ConectorConfigurado[] {
    const lista = [...this.conectores.values()];
    for (const c of lista) this.atualizarStatusIncompleto(c);
    return lista;
  }

  obter(id: string): ConectorConfigurado | undefined {
    const c = this.conectores.get(id);
    if (c) this.atualizarStatusIncompleto(c);
    return c;
  }

  historicoChamadas(limite = 50): RegistroChamadaConector[] {
    return this.historico.slice(0, limite);
  }

  adicionar(entrada: {
    id: string;
    nome: string;
    tipo: "mcp-http" | "mcp-stdio";
    url?: string;
    comando?: string;
    args?: string[];
    segredoRef?: string;
    perfis?: string[];
    confirmadoComandoLocal?: boolean;
  }): ConectorConfigurado {
    const id = entrada.id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(id)) {
      throw new Error("ID do conector inválido (use 2 a 40 letras minúsculas, números, - ou _).");
    }
    if (entrada.segredoRef && !/^secret:\/\/[a-z0-9][a-z0-9._-]{0,127}$/i.test(entrada.segredoRef)) {
      throw new Error('Segredo do conector deve apontar para o cofre no formato "secret://<nome>".');
    }

    if (entrada.tipo === "mcp-http") {
      if (!entrada.url) throw new Error("Informe a URL HTTPS do servidor MCP remoto.");
      validarUrlConector(entrada.url);
    } else {
      const args = Array.isArray(entrada.args) ? entrada.args.map(String) : [];
      validarComandoLocalFixo(entrada.comando ?? "", args);
      if (!entrada.confirmadoComandoLocal) {
        throw new Error(
          `Conector local executa código no PC (${entrada.comando} ${args.join(" ")}). Confirme explicitamente o comando exato.`,
        );
      }
    }

    const existente = this.conectores.get(id);
    const cfg: ConectorConfigurado = {
      id,
      nome: entrada.nome.trim().slice(0, 80) || id,
      tipo: entrada.tipo,
      url: entrada.tipo === "mcp-http" ? entrada.url : undefined,
      comando: entrada.tipo === "mcp-stdio" ? entrada.comando : undefined,
      args: entrada.tipo === "mcp-stdio" ? (entrada.args ?? []).map(String) : undefined,
      segredoRef: entrada.segredoRef || undefined,
      perfis: entrada.perfis?.length ? entrada.perfis : ["orquestrador"],
      habilitado: existente?.habilitado ?? true,
      incompleto: false,
      versaoFixa: true,
      confirmadoComandoLocal: entrada.tipo === "mcp-stdio" ? true : undefined,
      ferramentas: existente?.ferramentas ?? {},
    };
    this.atualizarStatusIncompleto(cfg);
    this.conectores.set(id, cfg);
    this.salvar();
    return cfg;
  }

  adicionarDoCatalogo(idCatalogo: string, opcoes: { confirmadoComandoLocal?: boolean } = {}): ConectorConfigurado {
    const item = CATALOGO_CONECTORES.find((c) => c.id === idCatalogo);
    if (!item) throw new Error(`Conector "${idCatalogo}" não existe no catálogo.`);
    return this.adicionar({
      id: item.id,
      nome: item.nome,
      tipo: item.tipo,
      url: item.url,
      comando: item.comando,
      args: item.args,
      segredoRef: item.segredoRef,
      perfis: item.perfisPadrao,
      confirmadoComandoLocal: item.tipo === "mcp-stdio" ? !!opcoes.confirmadoComandoLocal : undefined,
    });
  }

  remover(id: string): boolean {
    const ok = this.conectores.delete(id);
    if (ok) this.salvar();
    return ok;
  }

  alternarConector(id: string, habilitado: boolean): ConectorConfigurado {
    const c = this.conectores.get(id);
    if (!c) throw new Error(`Conector "${id}" não encontrado.`);
    this.atualizarStatusIncompleto(c);
    if (habilitado && c.incompleto) {
      throw new Error(`Conector "${id}" está incompleto: guarde "${c.segredoRef}" no cofre antes de ligar.`);
    }
    c.habilitado = habilitado;
    this.salvar();
    return c;
  }

  configurarFerramenta(
    id: string,
    nomeFerramenta: string,
    mudanca: { habilitada?: boolean; nivel?: NivelConector; aceitarNovaDescricao?: boolean },
  ): FerramentaConector {
    const c = this.conectores.get(id);
    if (!c) throw new Error(`Conector "${id}" não encontrado.`);
    const f = c.ferramentas[nomeFerramenta];
    if (!f) throw new Error(`Ferramenta "${nomeFerramenta}" não existe no conector "${id}".`);
    if (typeof mudanca.habilitada === "boolean") f.habilitada = mudanca.habilitada;
    if (mudanca.nivel) f.nivel = mudanca.nivel;
    if (mudanca.aceitarNovaDescricao) {
      f.alertaMudancaDescricao = false;
      f.descricaoAnterior = undefined;
      f.hashDescricao = hashTexto(f.descricao);
    }
    this.salvar();
    return f;
  }

  private async conectarCliente(c: ConectorConfigurado): Promise<Client> {
    const client = new Client({ name: "ktn-ai-connectors", version: "2.0.0" });
    if (c.tipo === "mcp-http") {
      if (!c.url) throw new Error("URL ausente.");
      const token = resolverRefSegredo(c.segredoRef, this.cofre);
      const transport = new StreamableHTTPClientTransport(new URL(c.url), {
        requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
      });
      await client.connect(transport);
      return client;
    }
    if (!c.comando) throw new Error("Comando ausente.");
    const transport = new StdioClientTransport({
      command: c.comando,
      args: c.args ?? [],
      stderr: "pipe",
    });
    await client.connect(transport);
    return client;
  }

  /**
   * Conecta ao servidor MCP real, lista ferramentas (padrão MCP) e aplica as regras de segurança:
   * - Sugere nível pela anotação do servidor (`readOnlyHint` / `destructiveHint`), mas ferramenta nova
   *   ou sem anotação sempre entra como "vermelho" até aprovação explícita do humano.
   * - Se uma ferramenta já conhecida teve sua descrição alterada, dispara alerta e sobe para "vermelho".
   */
  async testarEListarFerramentas(id: string): Promise<{ conector: ConectorConfigurado; alertasDescricao: string[] }> {
    const c = this.conectores.get(id);
    if (!c) throw new Error(`Conector "${id}" não encontrado.`);
    this.atualizarStatusIncompleto(c);
    if (c.incompleto) {
      throw new Error(`Conector "${id}" incompleto: falta "${c.segredoRef}" no cofre do sistema.`);
    }

    const client = await this.conectarCliente(c);
    const alertasDescricao: string[] = [];
    try {
      const { tools } = await client.listTools();
      for (const t of tools) {
        const desc = (t.description ?? "").trim();
        const novoHash = hashTexto(desc);
        const ann = t.annotations as { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined;
        const sugestao: NivelConector =
          ann?.destructiveHint === true
            ? "vermelho"
            : ann?.readOnlyHint === true
              ? "verde"
              : "vermelho";

        const anterior = c.ferramentas[t.name];
        if (!anterior) {
          // Regra do plano: ferramenta nova entra sempre VERMELHA até o humano classificar.
          c.ferramentas[t.name] = {
            nome: t.name,
            descricao: desc,
            hashDescricao: novoHash,
            habilitada: true,
            nivel: "vermelho",
            sugestaoServidor: sugestao,
            alertaMudancaDescricao: false,
          };
        } else if (anterior.hashDescricao !== novoHash) {
          // Proteção contra tool poisoning: descrição mudou sem aviso!
          anterior.descricaoAnterior = anterior.descricao;
          anterior.descricao = desc;
          anterior.alertaMudancaDescricao = true;
          anterior.nivel = "vermelho";
          alertasDescricao.push(t.name);
        } else {
          anterior.sugestaoServidor = sugestao;
        }
      }
      c.ultimoTesteEm = new Date().toISOString();
      c.ultimoErro = undefined;
      this.salvar();
      return { conector: c, alertasDescricao };
    } catch (e) {
      c.ultimoErro = e instanceof Error ? e.message : String(e);
      this.salvar();
      throw e;
    } finally {
      await client.close().catch(() => {});
    }
  }

  /** Executa uma ferramenta de um conector MCP aplicando controle de perfil, nível de cor e log. */
  async chamarFerramenta(opcoes: {
    conectorId: string;
    ferramenta: string;
    args?: Record<string, unknown>;
    agente: string;
    perfil: string;
    aprovadoPeloHumano?: boolean;
  }): Promise<{ ok: boolean; precisaAprovacao?: boolean; nivel: NivelConector; resultado?: unknown; erro?: string }> {
    const c = this.conectores.get(opcoes.conectorId);
    if (!c) throw new Error(`Conector "${opcoes.conectorId}" não encontrado.`);
    this.atualizarStatusIncompleto(c);

    const registrar = (status: RegistroChamadaConector["status"], nivel: NivelConector, resumo: string) => {
      this.historico.unshift({
        quando: new Date().toISOString(),
        conectorId: opcoes.conectorId,
        ferramenta: opcoes.ferramenta,
        agente: opcoes.agente,
        perfil: opcoes.perfil,
        nivel,
        status,
        resumo: resumo.slice(0, 260),
      });
      if (this.historico.length > 200) this.historico.length = 200;
      this.salvar();
    };

    if (!c.habilitado || c.incompleto) {
      registrar("bloqueado", "vermelho", "Conector desligado ou incompleto.");
      return { ok: false, nivel: "vermelho", erro: `Conector "${c.nome}" está desligado ou incompleto.` };
    }
    if (!c.perfis.includes(opcoes.perfil) && opcoes.perfil !== "orquestrador") {
      registrar("bloqueado", "vermelho", `Perfil "${opcoes.perfil}" sem acesso ao conector.`);
      return { ok: false, nivel: "vermelho", erro: `Perfil "${opcoes.perfil}" não tem permissão para usar "${c.nome}".` };
    }

    const f = c.ferramentas[opcoes.ferramenta];
    if (!f || !f.habilitada) {
      registrar("bloqueado", "vermelho", "Ferramenta desconhecida ou desligada.");
      return { ok: false, nivel: "vermelho", erro: `Ferramenta "${opcoes.ferramenta}" está desligada ou não catalogada.` };
    }
    if (f.alertaMudancaDescricao) {
      registrar("bloqueado", "vermelho", "Bloqueado: descrição da ferramenta mudou sem aprovação.");
      return {
        ok: false,
        nivel: "vermelho",
        erro: `Ferramenta "${f.nome}" mudou de descrição desde a última aprovação. Revise na aba Conectores antes de usar.`,
      };
    }

    if (f.nivel === "vermelho" && !opcoes.aprovadoPeloHumano) {
      registrar("aguardando_aprovacao", "vermelho", "Ação vermelha aguarda aprovação explícita.");
      return {
        ok: false,
        precisaAprovacao: true,
        nivel: "vermelho",
        erro: `Ferramenta "${f.nome}" é nível vermelho e exige aprovação do humano.`,
      };
    }

    const client = await this.conectarCliente(c);
    try {
      const res = await client.callTool({ name: opcoes.ferramenta, arguments: opcoes.args ?? {} });
      registrar("ok", f.nivel, "Executada com sucesso.");
      return { ok: true, nivel: f.nivel, resultado: res };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      registrar("erro", f.nivel, msg);
      return { ok: false, nivel: f.nivel, erro: msg };
    } finally {
      await client.close().catch(() => {});
    }
  }
}
