import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CofreKtn } from "../cofre.js";
import { coletarDadosBoletim, type ConfigLeitoresBoletim } from "./leitores.js";
import { sintetizarBoletimComApiClaude, type BoletimPronto, type OpcoesSinteseBoletim } from "./sintetizar.js";

export interface OpcoesAgendadorBoletim {
  horario: string; // HH:MM (ex.: "08:00")
  dirBoletins: string;
  leitores: ConfigLeitoresBoletim;
  sintese?: OpcoesSinteseBoletim;
  ntfy?: { topico?: string; servidor?: string };
  officeUrl?: string;
  aoGerar?: (boletim: BoletimPronto) => void;
}

export async function enviarBoletimNtfy(
  ntfy: { topico?: string; servidor?: string } | undefined,
  titulo: string,
  texto: string,
): Promise<boolean> {
  const topico = ntfy?.topico?.trim();
  if (!topico) return false;
  const base = (ntfy?.servidor?.trim() || "https://ntfy.sh").replace(/\/+$/, "");
  try {
    const r = await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: topico,
        title: titulo.slice(0, 100),
        message: texto.slice(0, 1000),
        priority: 3,
        tags: ["ktn-ai", "boletim"],
      }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Agenda o boletim da manhã (padrão 08:00) e permite execução sob demanda.
 * Salva histórico em `<dados>/boletins/` (fora do git), posta no chat do Office e envia no ntfy.
 */
export class AgendadorBoletim {
  private timer: ReturnType<typeof setInterval> | null = null;
  private ultimoDiaExecutado: string | null = null;
  private historicoMemoria: BoletimPronto[] = [];

  constructor(
    private opcoes: OpcoesAgendadorBoletim,
    private cofre: CofreKtn,
  ) {
    this.carregarHistorico();
  }

  private carregarHistorico() {
    try {
      if (!existsSync(this.opcoes.dirBoletins)) return;
      const arqs = readdirSync(this.opcoes.dirBoletins)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .slice(-30);
      this.historicoMemoria = arqs
        .map((f) => {
          try {
            return JSON.parse(readFileSync(path.join(this.opcoes.dirBoletins, f), "utf8")) as BoletimPronto;
          } catch {
            return null;
          }
        })
        .filter((b): b is BoletimPronto => b !== null)
        .reverse();
    } catch {
      // ignora erro de disco
    }
  }

  private salvarEmDisco(boletim: BoletimPronto) {
    try {
      mkdirSync(this.opcoes.dirBoletins, { recursive: true });
      const nomeArq = `${boletim.geradoEm.replace(/[:.]/g, "-")}.json`;
      writeFileSync(path.join(this.opcoes.dirBoletins, nomeArq), JSON.stringify(boletim, null, 2) + "\n", "utf8");
    } catch {
      // erro de disco não interrompe o aviso
    }
  }

  /** Publica o boletim como mensagem no chat do KTN-Office (se estiver no ar). */
  private async publicarNoOffice(boletim: BoletimPronto): Promise<boolean> {
    if (!this.opcoes.officeUrl) return false;
    try {
      const corpoTexto = boletim.ok
        ? `☀️ Boletim da manhã KTN\n\n${boletim.texto}`
        : `⚠️ Boletim da manhã não rodou: ${boletim.aviso}`;
      const r = await fetch(`${this.opcoes.officeUrl.replace(/\/+$/, "")}/api/mensagem`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-KTN": "1" },
        body: JSON.stringify({ texto: corpoTexto, para: "claude" }),
        signal: AbortSignal.timeout(5000),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  async executarAgora(): Promise<{ boletim: BoletimPronto; ntfyEnviado: boolean; publicadoOffice: boolean }> {
    const coleta = await coletarDadosBoletim(this.opcoes.leitores, this.cofre);
    const boletim = await sintetizarBoletimComApiClaude(coleta, this.cofre, this.opcoes.sintese);
    this.historicoMemoria.unshift(boletim);
    if (this.historicoMemoria.length > 30) this.historicoMemoria.length = 30;
    this.salvarEmDisco(boletim);

    const titulo = boletim.ok ? "KTN-AI · Boletim da manhã" : "KTN-AI · Aviso do boletim";
    const corpo = boletim.ok ? boletim.texto : boletim.aviso || "Boletim falhou.";
    const [ntfyEnviado, publicadoOffice] = await Promise.all([
      enviarBoletimNtfy(this.opcoes.ntfy, titulo, corpo),
      this.publicarNoOffice(boletim),
    ]);

    this.opcoes.aoGerar?.(boletim);
    return { boletim, ntfyEnviado, publicadoOffice };
  }

  iniciar() {
    this.parar();
    this.timer = setInterval(() => {
      const agora = new Date();
      const dia = agora.toISOString().slice(0, 10);
      const hhmm = `${String(agora.getHours()).padStart(2, "0")}:${String(agora.getMinutes()).padStart(2, "0")}`;
      if (hhmm === this.opcoes.horario && this.ultimoDiaExecutado !== dia) {
        this.ultimoDiaExecutado = dia;
        void this.executarAgora();
      }
    }, 30_000);
    this.timer.unref();
  }

  parar() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  listar(limite = 15): BoletimPronto[] {
    return this.historicoMemoria.slice(0, limite);
  }
}
