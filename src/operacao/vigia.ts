import { enviarBoletimNtfy } from "../boletim/agendador.js";
import { lerSitesNoAr, type ResultadoSite, type SiteConfig } from "../boletim/leitores.js";

export interface AlertaVigia {
  quando: string;
  site: string;
  url: string;
  tipo: "caiu" | "voltou";
  detalhe: string;
  ntfyEnviado: boolean;
}

export interface EstadoVigia {
  ligado: boolean;
  intervaloMin: number;
  ultimaChecagemEm: string | null;
  sites: ResultadoSite[];
  alertas: AlertaVigia[];
}

/**
 * Fase 8 — Vigia dos sites (nível verde):
 * Confere periodicamente os sites da KTN e dispara aviso no PC + ntfy sempre que algum cai ou volta.
 */
export class VigiaSites {
  private timer: ReturnType<typeof setInterval> | null = null;
  private ultimos = new Map<string, ResultadoSite>();
  private alertas: AlertaVigia[] = [];
  private ultimaChecagemEm: string | null = null;
  private ligado = false;

  constructor(
    private opcoes: {
      sites: SiteConfig[];
      intervaloMin?: number;
      timeoutMs?: number;
      ntfy?: { topico?: string; servidor?: string };
      aoAlertar?: (alerta: AlertaVigia) => void;
    },
  ) {}

  atualizarSites(sites: SiteConfig[]) {
    this.opcoes.sites = sites;
  }

  async verificarAgora(): Promise<{ resultados: ResultadoSite[]; novosAlertas: AlertaVigia[] }> {
    const resultados = await lerSitesNoAr(this.opcoes.sites, this.opcoes.timeoutMs ?? 8000);
    const agora = new Date().toISOString();
    this.ultimaChecagemEm = agora;
    const novosAlertas: AlertaVigia[] = [];

    for (const r of resultados) {
      const anterior = this.ultimos.get(r.url);
      this.ultimos.set(r.url, r);

      const caiu = !r.noAr && (anterior === undefined || anterior.noAr);
      const voltou = r.noAr && anterior !== undefined && !anterior.noAr;

      if (caiu || voltou) {
        const detalhe = caiu
          ? r.erro
            ? `Erro: ${r.erro}`
            : `HTTP ${r.statusHttp}`
          : `Voltou ao ar (HTTP ${r.statusHttp}, ${r.latenciaMs}ms)`;
        const titulo = caiu ? `🔴 KTN Vigia: ${r.nome} fora do ar` : `🟢 KTN Vigia: ${r.nome} voltou ao ar`;
        const ntfyEnviado = await enviarBoletimNtfy(this.opcoes.ntfy, titulo, `${r.url}\n${detalhe}`);
        const alerta: AlertaVigia = {
          quando: agora,
          site: r.nome,
          url: r.url,
          tipo: caiu ? "caiu" : "voltou",
          detalhe,
          ntfyEnviado,
        };
        this.alertas.unshift(alerta);
        if (this.alertas.length > 50) this.alertas.length = 50;
        novosAlertas.push(alerta);
        this.opcoes.aoAlertar?.(alerta);
      }
    }

    return { resultados, novosAlertas };
  }

  iniciar() {
    this.parar();
    this.ligado = true;
    const ms = Math.max(1, this.opcoes.intervaloMin ?? 5) * 60_000;
    this.timer = setInterval(() => {
      void this.verificarAgora();
    }, ms);
    this.timer.unref();
  }

  parar() {
    this.ligado = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  estado(): EstadoVigia {
    return {
      ligado: this.ligado,
      intervaloMin: this.opcoes.intervaloMin ?? 5,
      ultimaChecagemEm: this.ultimaChecagemEm,
      sites: [...this.ultimos.values()],
      alertas: this.alertas.slice(0, 20),
    };
  }
}
