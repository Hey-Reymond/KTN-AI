import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolverRefSegredo, type CofreKtn } from "../cofre.js";

export interface RascunhoEmail {
  id: string;
  gmailDraftId?: string;
  caixa: string;
  para: string;
  assunto: string;
  corpo: string;
  criadoEm: string;
  /** Sempre "rascunho_amarelo": o Secretário NUNCA envia e-mail sozinho! */
  status: "rascunho_amarelo";
  enviado: false;
  salvoNoGmail: boolean;
}

/**
 * Fase 8 — Secretário de e-mail (triagem verde + rascunhos amarelo):
 * Separa contato@, suporte@, financeiro@ e kaua@ e salva rascunhos prontos no Gmail.
 * Regra inviolável da Fase 8: NUNCA envia e-mail; enviar é ação vermelha da versão 3.
 */
export class SecretarioEmail {
  private rascunhos: RascunhoEmail[] = [];
  private arquivo: string;

  constructor(
    dirDados: string,
    private cofre: CofreKtn,
    private opcoes: { gmailBaseUrl?: string; tokenRef?: string } = {},
  ) {
    this.arquivo = path.join(path.resolve(dirDados), "secretario-rascunhos.json");
    this.carregar();
  }

  private carregar() {
    if (!existsSync(this.arquivo)) return;
    try {
      const lista = JSON.parse(readFileSync(this.arquivo, "utf8")) as RascunhoEmail[];
      if (Array.isArray(lista)) this.rascunhos = lista.slice(0, 100);
    } catch {
      // ignora
    }
  }

  private salvar() {
    try {
      mkdirSync(path.dirname(this.arquivo), { recursive: true });
      writeFileSync(this.arquivo, JSON.stringify(this.rascunhos.slice(0, 100), null, 2) + "\n", "utf8");
    } catch {
      // ignora
    }
  }

  /** Classifica um e-mail recebido na caixa correta (contato@, suporte@, financeiro@, kaua@). */
  classificarCaixa(destinatario: string, assunto: string, caixas: string[]): string {
    const dest = destinatario.toLowerCase();
    const direta = caixas.find((c) => dest.includes(c.toLowerCase()));
    if (direta) return direta;
    const txt = `${dest} ${assunto}`.toLowerCase();
    if (/boleto|nota|pix|fatura|cobran|pagament/.test(txt)) return "financeiro@";
    if (/erro|bug|dns|fora do ar|suporte|chamado|servidor/.test(txt)) return "suporte@";
    return "contato@";
  }

  /**
   * Cria um rascunho de resposta (nível AMARELO) e, se `secret://gmail-oauth` estiver no cofre,
   * grava diretamente como Draft na API do Gmail (NUNCA chama `/messages/send`).
   */
  async criarRascunho(dados: {
    caixa: string;
    para: string;
    assunto: string;
    corpo: string;
  }): Promise<RascunhoEmail> {
    const para = dados.para.trim();
    const assunto = dados.assunto.trim();
    const corpo = dados.corpo.trim();
    if (!para || !assunto || !corpo) {
      throw new Error("Informe destinatário, assunto e texto do rascunho.");
    }

    const token = resolverRefSegredo(this.opcoes.tokenRef ?? "secret://gmail-oauth", this.cofre);
    let gmailDraftId: string | undefined;
    let salvoNoGmail = false;

    if (token) {
      const base = (this.opcoes.gmailBaseUrl || "https://gmail.googleapis.com/gmail/v1/users/me").replace(/\/+$/, "");
      const mime = [
        `To: ${para}`,
        `Subject: ${assunto}`,
        `Content-Type: text/plain; charset=utf-8`,
        "",
        corpo,
      ].join("\r\n");
      const raw = Buffer.from(mime, "utf8").toString("base64url");
      const r = await fetch(`${base}/drafts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message: { raw } }),
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const json = (await r.json()) as { id?: string };
        gmailDraftId = json.id;
        salvoNoGmail = true;
      }
    }

    const rascunho: RascunhoEmail = {
      id: "rasc_" + Date.now().toString(36),
      gmailDraftId,
      caixa: dados.caixa,
      para,
      assunto,
      corpo,
      criadoEm: new Date().toISOString(),
      status: "rascunho_amarelo",
      enviado: false,
      salvoNoGmail,
    };
    this.rascunhos.unshift(rascunho);
    if (this.rascunhos.length > 100) this.rascunhos.length = 100;
    this.salvar();
    return rascunho;
  }

  listar(limite = 30): RascunhoEmail[] {
    return this.rascunhos.slice(0, limite);
  }
}
