import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Preços de referência em USD por 1 milhão de tokens (entrada / saída) para modelos pagos por API. */
const TABELA_PRECOS_USD_1M: Record<string, { entrada: number; saida: number }> = {
  "claude-haiku-4-5": { entrada: 1.0, saida: 5.0 },
  haiku: { entrada: 1.0, saida: 5.0 },
  sonnet: { entrada: 3.0, saida: 15.0 },
  opus: { entrada: 15.0, saida: 75.0 },
  "deepseek-v4-flash": { entrada: 0.14, saida: 0.28 },
  "deepseek-v4-pro": { entrada: 0.435, saida: 0.87 },
};

export interface RegistroCusto {
  quando: string;
  ia: string;
  modelo: string;
  nivel: "basico" | "economico" | "padrao" | "dificil" | "desconhecido";
  canal: "cli" | "api";
  tokensEntrada: number;
  tokensSaida: number;
  /** null quando o custo não é conhecido (NUNCA gravado como 0 enganoso — regra do Claudexor). */
  custoUsd: number | null;
  custoExibicao: string;
  tarefa?: string;
}

export interface ResumoCustosMes {
  mes: string;
  totalUsdConhecido: number;
  temCustoDesconhecido: boolean;
  chamadasApi: number;
  chamadasAssinatura: number;
  porIa: Record<
    string,
    {
      chamadas: number;
      tokensEntrada: number;
      tokensSaida: number;
      usdConhecido: number | null;
      exibicao: string;
    }
  >;
  porNivel: Record<string, { chamadas: number; usdConhecido: number | null; exibicao: string }>;
  recentes: RegistroCusto[];
}

/**
 * Fase 8 — Painel de custo por IA e por nível (persistido em `<dados>/custos-AAAA-MM.json`, fora do git).
 * Regra trazida do Claudexor: "custo desconhecido nunca aparece como R$ 0".
 */
export class PainelCustos {
  private dirDados: string;

  constructor(dirDados: string) {
    this.dirDados = path.resolve(dirDados);
  }

  private mesAtual(data = new Date()): string {
    return data.toISOString().slice(0, 7);
  }

  private arquivoMes(mes: string): string {
    return path.join(this.dirDados, `custos-${mes}.json`);
  }

  private lerMes(mes: string): RegistroCusto[] {
    const arq = this.arquivoMes(mes);
    if (!existsSync(arq)) return [];
    try {
      const lista = JSON.parse(readFileSync(arq, "utf8")) as RegistroCusto[];
      return Array.isArray(lista) ? lista : [];
    } catch {
      return [];
    }
  }

  private gravarMes(mes: string, lista: RegistroCusto[]) {
    try {
      mkdirSync(this.dirDados, { recursive: true });
      writeFileSync(this.arquivoMes(mes), JSON.stringify(lista, null, 2) + "\n", "utf8");
    } catch {
      // erro de disco não interrompe o app
    }
  }

  registrar(entrada: {
    ia: string;
    modelo: string;
    nivel?: RegistroCusto["nivel"];
    canal: "cli" | "api";
    tokensEntrada: number;
    tokensSaida: number;
    tarefa?: string;
  }): RegistroCusto {
    const agora = new Date();
    const mes = this.mesAtual(agora);
    const modeloNorm = entrada.modelo.trim().toLowerCase();
    const preco = entrada.canal === "api" ? TABELA_PRECOS_USD_1M[modeloNorm] : undefined;

    let custoUsd: number | null = null;
    let custoExibicao: string;

    if (entrada.canal === "cli") {
      custoUsd = null;
      custoExibicao = "Cota da assinatura";
    } else if (preco) {
      custoUsd = Number(
        ((entrada.tokensEntrada / 1_000_000) * preco.entrada + (entrada.tokensSaida / 1_000_000) * preco.saida).toFixed(6),
      );
      custoExibicao = `US$ ${custoUsd.toFixed(4)}`;
    } else {
      // Regra: custo desconhecido NUNCA aparece como R$ 0 / US$ 0!
      custoUsd = null;
      custoExibicao = "Desconhecido";
    }

    const reg: RegistroCusto = {
      quando: agora.toISOString(),
      ia: entrada.ia.trim().toLowerCase(),
      modelo: entrada.modelo,
      nivel: entrada.nivel ?? "desconhecido",
      canal: entrada.canal,
      tokensEntrada: Math.max(0, Math.round(entrada.tokensEntrada)),
      tokensSaida: Math.max(0, Math.round(entrada.tokensSaida)),
      custoUsd,
      custoExibicao,
      tarefa: entrada.tarefa?.slice(0, 120),
    };

    const lista = this.lerMes(mes);
    lista.unshift(reg);
    this.gravarMes(mes, lista.slice(0, 1000));
    return reg;
  }

  resumoMes(mes = this.mesAtual()): ResumoCustosMes {
    const lista = this.lerMes(mes);
    let totalUsdConhecido = 0;
    let temCustoDesconhecido = false;
    let chamadasApi = 0;
    let chamadasAssinatura = 0;

    const porIa: ResumoCustosMes["porIa"] = {};
    const porNivel: ResumoCustosMes["porNivel"] = {};

    for (const r of lista) {
      if (r.canal === "api") chamadasApi++;
      else chamadasAssinatura++;

      if (r.custoUsd !== null) totalUsdConhecido += r.custoUsd;
      else if (r.canal === "api") temCustoDesconhecido = true;

      if (!porIa[r.ia]) {
        porIa[r.ia] = { chamadas: 0, tokensEntrada: 0, tokensSaida: 0, usdConhecido: null, exibicao: "Desconhecido" };
      }
      const ia = porIa[r.ia];
      ia.chamadas++;
      ia.tokensEntrada += r.tokensEntrada;
      ia.tokensSaida += r.tokensSaida;
      if (r.custoUsd !== null) {
        ia.usdConhecido = Number(((ia.usdConhecido ?? 0) + r.custoUsd).toFixed(6));
      }

      if (!porNivel[r.nivel]) {
        porNivel[r.nivel] = { chamadas: 0, usdConhecido: null, exibicao: "Desconhecido" };
      }
      const nv = porNivel[r.nivel];
      nv.chamadas++;
      if (r.custoUsd !== null) {
        nv.usdConhecido = Number(((nv.usdConhecido ?? 0) + r.custoUsd).toFixed(6));
      }
    }

    for (const ia of Object.values(porIa)) {
      ia.exibicao = ia.usdConhecido !== null ? `US$ ${ia.usdConhecido.toFixed(4)}` : "Desconhecido / Assinatura";
    }
    for (const nv of Object.values(porNivel)) {
      nv.exibicao = nv.usdConhecido !== null ? `US$ ${nv.usdConhecido.toFixed(4)}` : "Desconhecido / Assinatura";
    }

    return {
      mes,
      totalUsdConhecido: Number(totalUsdConhecido.toFixed(6)),
      temCustoDesconhecido,
      chamadasApi,
      chamadasAssinatura,
      porIa,
      porNivel,
      recentes: lista.slice(0, 30),
    };
  }
}
