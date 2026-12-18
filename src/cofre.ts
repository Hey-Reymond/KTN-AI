import { execFileSync } from "node:child_process";

export interface CofreKtn {
  obter(nome: string): string | null;
  definir(nome: string, valor: string): void;
  remover(nome: string): boolean;
  existe(nome: string): boolean;
}

export class CofreMemoriaKtn implements CofreKtn {
  private mapa = new Map<string, string>();
  constructor(iniciais: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(iniciais)) this.mapa.set(k, v);
  }
  obter(nome: string) {
    return this.mapa.get(nome) ?? null;
  }
  definir(nome: string, valor: string) {
    this.mapa.set(nome, valor);
  }
  remover(nome: string) {
    return this.mapa.delete(nome);
  }
  existe(nome: string) {
    return this.mapa.has(nome);
  }
}

/**
 * Lê e grava segredos no cofre nativo do sistema operacional (Credential Manager / Keychain / Secret Service).
 * Também respeita variáveis de ambiente `KTN_SECRET_<NOME>` (ex.: KTN_SECRET_CLAUDE_API).
 * Nunca grava segredos em disco dentro do repositório.
 */
export class CofreSistemaKtn implements CofreKtn {
  constructor(private servico = "ktn-ai") {}

  private envKey(nome: string) {
    return "KTN_SECRET_" + nome.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  }

  private validarNome(nome: string) {
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(nome)) {
      throw new Error(`Nome de segredo inválido: "${nome}".`);
    }
  }

  obter(nome: string): string | null {
    this.validarNome(nome);
    const env = process.env[this.envKey(nome)];
    if (env) return env;
    try {
      if (process.platform === "win32") {
        const script = `$v = New-Object Windows.Security.Credentials.PasswordVault; $c = $v.Retrieve('${this.servico}', '${nome}'); $c.RetrievePassword(); Write-Output $c.Password`;
        return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 8000,
        }).trim();
      }
      if (process.platform === "darwin") {
        return execFileSync("security", ["find-generic-password", "-s", this.servico, "-a", nome, "-w"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5000,
        }).trim();
      }
      if (process.platform === "linux") {
        return execFileSync("secret-tool", ["lookup", "service", this.servico, "account", nome], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5000,
        }).trim();
      }
    } catch {
      return null;
    }
    return null;
  }

  definir(nome: string, valor: string): void {
    this.validarNome(nome);
    if (process.platform === "win32") {
      const script = `$v = New-Object Windows.Security.Credentials.PasswordVault; $pw = [Console]::In.ReadToEnd(); $v.Add((New-Object Windows.Security.Credentials.PasswordCredential('${this.servico}', '${nome}', $pw)))`;
      execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
        input: valor,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 8000,
      });
      return;
    }
    if (process.platform === "darwin") {
      execFileSync("security", ["add-generic-password", "-U", "-s", this.servico, "-a", nome, "-w", valor], {
        stdio: "ignore",
        timeout: 5000,
      });
      return;
    }
    if (process.platform === "linux") {
      execFileSync("secret-tool", ["store", `--label=${this.servico}:${nome}`, "service", this.servico, "account", nome], {
        input: valor,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 5000,
      });
      return;
    }
    throw new Error(`Plataforma sem cofre nativo configurado: ${process.platform}`);
  }

  remover(nome: string): boolean {
    this.validarNome(nome);
    try {
      if (process.platform === "win32") {
        const script = `$v = New-Object Windows.Security.Credentials.PasswordVault; $v.Remove($v.Retrieve('${this.servico}', '${nome}'))`;
        execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", timeout: 8000 });
        return true;
      }
      if (process.platform === "darwin") {
        execFileSync("security", ["delete-generic-password", "-s", this.servico, "-a", nome], { stdio: "ignore", timeout: 5000 });
        return true;
      }
      if (process.platform === "linux") {
        execFileSync("secret-tool", ["clear", "service", this.servico, "account", nome], { stdio: "ignore", timeout: 5000 });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  existe(nome: string): boolean {
    return this.obter(nome) !== null;
  }
}

export function resolverRefSegredo(ref: string | undefined, cofre: CofreKtn): string | null {
  if (!ref) return null;
  const limpo = ref.trim();
  if (!limpo.startsWith("secret://")) return null;
  return cofre.obter(limpo.slice("secret://".length));
}
