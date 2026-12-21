import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ_KTN_AI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface OpcoesProcessoBridge {
  porta?: number;
  dirBridgeHub?: string;
  versaoEsperada?: string;
  timeoutInicioMs?: number;
  /** Arquivo de configuração do hub (padrão do Bridge: ~/.ktn-bridge/config.json). */
  arquivoConfig?: string;
  /** Pasta dos logs JSONL do hub (padrão do Bridge: ~/.ktn-bridge/logs). */
  dirLogs?: string;
}

export interface NavegadorConectadoBridge {
  navegador?: string;
  versao?: string;
  [k: string]: unknown;
}

export interface EstadoBridge {
  noAr: boolean;
  /** true quando o hub já estava rodando (outra IA ou o usuário ligou): a Central usa, mas não desliga. */
  externo: boolean;
  pid: number | null;
  porta: number;
  url: string;
  versaoPresa: string;
  versaoDetectada: string | null;
  pausado: boolean;
  confirmarEscrita: boolean;
  navegadores: NavegadorConectadoBridge[];
  ultimoErro: string | null;
}

/** Localiza a pasta `hub` do KTN-Bridge (env `KTN_BRIDGE_HUB_DIR` ou clone irmão `../KTN-Bridge/hub`). */
export function localizarPastaBridgeHub(custom?: string): string | null {
  const candidatas = [
    custom,
    process.env.KTN_BRIDGE_HUB_DIR,
    path.resolve(RAIZ_KTN_AI, "../KTN-Bridge/hub"),
    path.resolve(RAIZ_KTN_AI, "vendor/KTN-Bridge/hub"),
  ].filter((x): x is string => !!x);
  for (const dir of candidatas) {
    const r = path.resolve(dir);
    if (existsSync(path.join(r, "dist", "index.js")) || existsSync(path.join(r, "src", "index.ts"))) return r;
  }
  return null;
}

/** Versão presa do KTN-Bridge declarada em KTN-AI/package.json (`ktnDeps.bridgeVersion`). */
export function versaoBridgePresa(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(RAIZ_KTN_AI, "package.json"), "utf8"));
    return String(pkg?.ktnDeps?.bridgeVersion || "0.2.0");
  } catch {
    return "0.2.0";
  }
}

/**
 * Etapa 1 — Navegador real integrado: sobe o hub do KTN-Bridge (`127.0.0.1:7788`) junto com a Central.
 * - Se o hub já estiver no ar (ligado por uma IA ou pelo usuário), só usa: não sobe outro e não desliga ao sair.
 * - Confere a versão presa antes de subir e encerra de forma limpa (SIGTERM → SIGKILL) ao fechar a Central.
 * - Nunca derruba a Central: sem o Bridge, o navegador real fica indisponível e o motivo aparece no HUD.
 */
export class GerenciadorProcessoBridge {
  private filho: ChildProcess | null = null;
  private porta: number;
  private versaoPresa: string;
  private externo = false;
  private versaoDetectada: string | null = null;
  private ultimoErro: string | null = null;
  private encerrando = false;

  constructor(private opcoes: OpcoesProcessoBridge = {}) {
    this.porta = opcoes.porta ?? Number(process.env.KTN_BRIDGE_PORT ?? 7788);
    this.versaoPresa = opcoes.versaoEsperada ?? versaoBridgePresa();
  }

  get url(): string {
    return `http://127.0.0.1:${this.porta}`;
  }

  get ehExterno(): boolean {
    return this.externo;
  }

  private estadoBase(noAr: boolean): EstadoBridge {
    return {
      noAr,
      externo: this.externo,
      pid: this.filho?.pid ?? null,
      porta: this.porta,
      url: this.url,
      versaoPresa: this.versaoPresa,
      versaoDetectada: this.versaoDetectada,
      pausado: false,
      confirmarEscrita: true,
      navegadores: [],
      ultimoErro: this.ultimoErro,
    };
  }

  async verificarSaude(): Promise<EstadoBridge> {
    try {
      const r = await fetch(`${this.url}/api/v1/status`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) {
        const d = (await r.json()) as {
          nome?: string;
          versao?: string;
          pausado?: boolean;
          confirmarEscrita?: boolean;
          navegadores?: NavegadorConectadoBridge[];
        };
        if (d.nome !== "KTN Bridge") {
          this.ultimoErro = `A porta ${this.porta} está ocupada por outro programa.`;
          return this.estadoBase(false);
        }
        this.versaoDetectada = d.versao ?? null;
        if (!this.filho) this.ultimoErro = null;
        return {
          ...this.estadoBase(true),
          ultimoErro: null,
          pausado: !!d.pausado,
          confirmarEscrita: d.confirmarEscrita !== false,
          navegadores: Array.isArray(d.navegadores) ? d.navegadores : [],
        };
      }
      this.ultimoErro = `HTTP ${r.status}`;
    } catch (e) {
      if (!this.ultimoErro || !this.filho) this.ultimoErro = e instanceof Error ? e.message : String(e);
    }
    return this.estadoBase(false);
  }

  /** Sobe o hub (ou adota o que já está no ar). Nunca lança: devolve o estado com o motivo da falha. */
  async iniciar(): Promise<EstadoBridge> {
    const jaNoAr = await this.verificarSaude();
    if (jaNoAr.noAr) {
      this.externo = !this.filho;
      return { ...jaNoAr, externo: this.externo };
    }
    if (this.filho) return jaNoAr;

    const dirHub = localizarPastaBridgeHub(this.opcoes.dirBridgeHub);
    if (!dirHub) {
      this.ultimoErro = "KTN-Bridge não encontrado. Defina KTN_BRIDGE_HUB_DIR ou mantenha ../KTN-Bridge/hub ao lado do KTN-AI.";
      return this.estadoBase(false);
    }
    const pkgPath = path.join(dirHub, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
      if (pkg.version && pkg.version !== this.versaoPresa) {
        this.ultimoErro = `Versão do KTN-Bridge incompatível: esperado ${this.versaoPresa} (presa em KTN-AI/package.json), encontrado ${pkg.version}.`;
        return this.estadoBase(false);
      }
    }

    const distEntry = path.join(dirHub, "dist", "index.js");
    const usaDist = existsSync(distEntry);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // Dentro do Electron, process.execPath é o próprio Electron: roda como Node puro.
      ELECTRON_RUN_AS_NODE: "1",
      KTN_BRIDGE_PORT: String(this.porta),
      ...(this.opcoes.arquivoConfig ? { KTN_BRIDGE_CONFIG: path.resolve(this.opcoes.arquivoConfig) } : {}),
      ...(this.opcoes.dirLogs ? { KTN_BRIDGE_LOGS: path.resolve(this.opcoes.dirLogs) } : {}),
    };
    const cmd = usaDist ? process.execPath : process.platform === "win32" ? "npx.cmd" : "npx";
    const args = usaDist ? [distEntry] : ["tsx", "src/index.ts"];

    this.encerrando = false;
    this.externo = false;
    const logsErro: string[] = [];
    let filho: ChildProcess;
    try {
      filho = spawn(cmd, args, { cwd: dirHub, env, stdio: ["ignore", "ignore", "pipe"], shell: !usaDist && process.platform === "win32" });
    } catch (e) {
      this.ultimoErro = `Não consegui iniciar o KTN-Bridge: ${e instanceof Error ? e.message : e}`;
      return this.estadoBase(false);
    }
    this.filho = filho;
    filho.stderr?.on("data", (buf) => {
      logsErro.push(String(buf));
      if (logsErro.length > 20) logsErro.shift();
    });
    filho.on("error", (e) => {
      this.ultimoErro = `Não consegui iniciar o KTN-Bridge: ${e.message}`;
      this.filho = null;
    });
    filho.on("exit", (code) => {
      if (!this.encerrando) {
        this.ultimoErro = `KTN-Bridge encerrou inesperadamente (código ${code}): ${logsErro.join("").slice(-300)}`;
      }
      this.filho = null;
    });

    const limite = Date.now() + (this.opcoes.timeoutInicioMs ?? 15_000);
    while (Date.now() < limite) {
      if (!this.filho) return this.estadoBase(false);
      const st = await this.verificarSaude();
      if (st.noAr) return st;
      await new Promise((r) => setTimeout(r, 150));
    }
    await this.parar();
    this.ultimoErro = `Tempo esgotado aguardando o KTN-Bridge na porta ${this.porta}. ${logsErro.join("").slice(-300)}`;
    return this.estadoBase(false);
  }

  /** Encerra o hub somente se foi a Central que o subiu. */
  async parar(): Promise<void> {
    const filho = this.filho;
    if (!filho) return;
    this.encerrando = true;
    await new Promise<void>((resolve) => {
      let terminado = false;
      const finalizar = () => {
        if (terminado) return;
        terminado = true;
        this.filho = null;
        resolve();
      };
      filho.once("exit", finalizar);
      try {
        filho.kill("SIGTERM");
      } catch {
        finalizar();
        return;
      }
      const timer = setTimeout(() => {
        try {
          filho.kill("SIGKILL");
        } catch {
          // ignora
        }
        finalizar();
      }, 4000);
      timer.unref();
    });
  }

  async religar(): Promise<EstadoBridge> {
    await this.parar();
    this.ultimoErro = null;
    return this.iniciar();
  }

  /** Chama uma rota do painel local do Bridge (protegida pelo cabeçalho X-KTN-Bridge). */
  async painel(rota: string, corpo?: unknown): Promise<{ status: number; body: any }> {
    const r = await fetch(`${this.url}/painel${rota}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: { ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}), "X-KTN-Bridge": "1" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(5000),
    });
    const body = await r.json().catch(() => ({ erro: `HTTP ${r.status}` }));
    return { status: r.status, body };
  }

  /** Lista as abas abertas no navegador real (registrada no log do Bridge como agente "ktn-ai-hud"). */
  async abas(): Promise<{ status: number; body: any }> {
    const r = await fetch(`${this.url}/api/v1/abas`, {
      headers: { "X-Agent": "ktn-ai-hud" },
      signal: AbortSignal.timeout(5000),
    });
    const body = await r.json().catch(() => ({ erro: `HTTP ${r.status}` }));
    return { status: r.status, body };
  }
}
