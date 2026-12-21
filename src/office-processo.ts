import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ_KTN_AI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface OpcoesProcessoOffice {
  porta?: number;
  workspaceDir?: string;
  arquivoDb?: string;
  dirOfficeServer?: string;
  exigirTokenAgente?: boolean;
  versaoEsperada?: string;
  timeoutInicioMs?: number;
}

export interface EstadoOfficeFilho {
  noAr: boolean;
  pid: number | null;
  porta: number;
  url: string;
  versaoPresa: string;
  versaoDetectada: string | null;
  workspaceNome: string | null;
  ultimoErro: string | null;
}

/** Localiza a pasta `server` do KTN-Office (env `KTN_OFFICE_SERVER_DIR` ou clone irmão `../KTN-Office/server`). */
export function localizarPastaOfficeServer(custom?: string): string {
  const candidatas = [
    custom,
    process.env.KTN_OFFICE_SERVER_DIR,
    path.resolve(RAIZ_KTN_AI, "../KTN-Office/server"),
    path.resolve(RAIZ_KTN_AI, "vendor/KTN-Office/server"),
  ].filter((x): x is string => !!x);

  for (const dir of candidatas) {
    const resolvido = path.resolve(dir);
    if (existsSync(path.join(resolvido, "dist", "index.js")) || existsSync(path.join(resolvido, "src", "index.ts"))) {
      return resolvido;
    }
  }
  throw new Error(
    `Servidor do KTN-Office não encontrado. Defina KTN_OFFICE_SERVER_DIR ou mantenha ../KTN-Office/server compilado.`,
  );
}

/** Lê a versão presa do KTN-Office declarada em KTN-AI/package.json. */
export function versaoOfficePresa(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(RAIZ_KTN_AI, "package.json"), "utf8"));
    return String(pkg?.ktnDeps?.officeVersion || "0.8.0");
  } catch {
    return "0.8.0";
  }
}

/**
 * Fase 1 — Gerencia o servidor do KTN-Office como processo filho do KTN-AI:
 * - Confere a versão presa do Office antes de subir.
 * - Sobe o processo apontando para `KTN-AI/config/` (workspace) e porta local `127.0.0.1`.
 * - Aguarda o endpoint `/api/v1/saude` responder OK.
 * - Ao fechar o KTN-AI, encerra o processo filho de forma limpa (SIGTERM + espera de saída).
 */
export class GerenciadorProcessoOffice {
  private filho: ChildProcess | null = null;
  private porta: number;
  private versaoPresa: string;
  private versaoDetectada: string | null = null;
  private workspaceNome: string | null = null;
  private ultimoErro: string | null = null;
  private encerrando = false;

  constructor(private opcoes: OpcoesProcessoOffice = {}) {
    this.porta = opcoes.porta ?? Number(process.env.KTN_OFFICE_PORT ?? 7777);
    this.versaoPresa = opcoes.versaoEsperada ?? versaoOfficePresa();
  }

  get url(): string {
    return `http://127.0.0.1:${this.porta}`;
  }

  async verificarSaude(): Promise<EstadoOfficeFilho> {
    try {
      const r = await fetch(`${this.url}/api/v1/saude`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) {
        const dados = (await r.json()) as {
          ok?: boolean;
          versaoOffice?: string;
          workspaceNome?: string | null;
        };
        this.versaoDetectada = dados.versaoOffice ?? null;
        this.workspaceNome = dados.workspaceNome ?? null;
        this.ultimoErro = null;
        return {
          noAr: true,
          pid: this.filho?.pid ?? null,
          porta: this.porta,
          url: this.url,
          versaoPresa: this.versaoPresa,
          versaoDetectada: this.versaoDetectada,
          workspaceNome: this.workspaceNome,
          ultimoErro: null,
        };
      }
      this.ultimoErro = `HTTP ${r.status}`;
    } catch (e) {
      this.ultimoErro = e instanceof Error ? e.message : String(e);
    }
    return {
      noAr: false,
      pid: this.filho?.pid ?? null,
      porta: this.porta,
      url: this.url,
      versaoPresa: this.versaoPresa,
      versaoDetectada: this.versaoDetectada,
      workspaceNome: this.workspaceNome,
      ultimoErro: this.ultimoErro,
    };
  }

  async iniciar(): Promise<EstadoOfficeFilho> {
    const dirServer = localizarPastaOfficeServer(this.opcoes.dirOfficeServer);
    const pkgPath = path.join(dirServer, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
      if (pkg.version && pkg.version !== this.versaoPresa) {
        throw new Error(
          `Versão do KTN-Office incompatível: esperado ${this.versaoPresa} (presa em KTN-AI/package.json), encontrado ${pkg.version}.`,
        );
      }
    }

    const distEntry = path.join(dirServer, "dist", "index.js");
    const usaDist = existsSync(distEntry);
    const workspaceDir = path.resolve(this.opcoes.workspaceDir ?? path.join(RAIZ_KTN_AI, "config"));

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // Dentro do Electron, process.execPath é o próprio Electron: roda como Node puro.
      ELECTRON_RUN_AS_NODE: "1",
      KTN_PORT: String(this.porta),
      KTN_WORKSPACE_DIR: workspaceDir,
      KTN_EXIGIR_TOKEN_AGENTE: this.opcoes.exigirTokenAgente === false ? "0" : "1",
      ...(this.opcoes.arquivoDb ? { KTN_DB: path.resolve(this.opcoes.arquivoDb) } : {}),
    };

    this.encerrando = false;
    const args = usaDist ? [distEntry, "--workspace", workspaceDir] : ["tsx", "src/index.ts", "--workspace", workspaceDir];
    const cmd = usaDist ? process.execPath : process.platform === "win32" ? "npx.cmd" : "npx";

    const logsErro: string[] = [];
    const filho = spawn(cmd, args, {
      cwd: dirServer,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.filho = filho;

    filho.stderr?.on("data", (buf) => {
      logsErro.push(String(buf));
      if (logsErro.length > 20) logsErro.shift();
    });
    filho.on("exit", (code) => {
      if (!this.encerrando && code !== 0) {
        this.ultimoErro = `KTN-Office encerrou inesperadamente (código ${code}): ${logsErro.join("").slice(-300)}`;
      }
      this.filho = null;
    });

    const limite = Date.now() + (this.opcoes.timeoutInicioMs ?? 15_000);
    while (Date.now() < limite) {
      if (!this.filho) {
        throw new Error(this.ultimoErro || "Processo do KTN-Office encerrou antes de ficar no ar.");
      }
      const st = await this.verificarSaude();
      if (st.noAr) return st;
      await new Promise((r) => setTimeout(r, 150));
    }

    await this.parar();
    throw new Error(`Tempo esgotado aguardando KTN-Office na porta ${this.porta}. ${logsErro.join("").slice(-300)}`);
  }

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
}
