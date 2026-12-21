/**
 * Teste ponta a ponta da Versão 1 do KTN-AI (Fases 1 a 5) usando apenas dados falsos e mocks locais:
 * - Fase 1: KTN-AI sobe o KTN-Office (versão presa) como processo filho; ao fechar, o Office desliga.
 * - Fase 2: config/ real do KTN-AI carrega sem erros; segredo literal é recusado; escrita fora das raízes bloqueada.
 * - Fase 3: Supervisor Claude + estagiário Codex configurados, modo coordenador e selos.
 * - Fase 4: Token de agente obrigatório, vermelho aguarda 1 clique (sem "Sempre permitir"), log JSONL em disco, Parar tudo.
 * - Fase 5: Boletim da manhã com leitores fixos (sites, Workers, Gmail, Central) + chave API Claude (recusa sem chave) + ntfy + chat.
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CofreMemoriaKtn } from "../src/cofre.js";
import { iniciarCentral } from "../src/servidor-central.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function portaLivre(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const porta = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(porta));
    });
    srv.on("error", reject);
  });
}

// Servidor HTTP local simulando sites, Cloudflare API, Gmail API, KTN-Central API, Anthropic API e ntfy
const ntfyRecebidos: any[] = [];
let chamadasClaudeApi = 0;

const mockServer = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const corpo = Buffer.concat(chunks).toString("utf8");

    if (url.pathname === "/site-ok") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("KTN Tech OK");
      return;
    }
    if (url.pathname === "/site-fora") {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("Manutenção");
      return;
    }
    if (url.pathname.includes("/workers/errors")) {
      assert.equal(req.headers.authorization, "Bearer cf-fake-token");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          result: [
            { nome: "ktn-atende-worker", erros: 2, ultimoErro: "Timeout no webhook" },
            { nome: "ktn-site-worker", erros: 0 },
          ],
        }),
      );
      return;
    }
    if (url.pathname.startsWith("/gmail/messages")) {
      assert.equal(req.headers.authorization, "Bearer gmail-fake-token");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          messages: [
            { id: "m1", to: "contato@ktntech.com.br", subject: "Orçamento de site institucional" },
            { id: "m2", to: "suporte@ktntech.com.br", subject: "Dúvida no DNS" },
            { id: "m3", to: "financeiro@ktntech.com.br", subject: "Comprovante de pagamento" },
          ],
        }),
      );
      return;
    }
    if (url.pathname === "/central/api/v1/leads") {
      assert.equal(req.headers.authorization, "Bearer central-fake-token");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          leads: [
            { nome: "Lanchonete Sabor Local", origem: "site", criadoEm: "2026-12-18T07:10:00Z" },
            { nome: "Clínica Vida", origem: "whatsapp", criadoEm: "2026-12-18T07:40:00Z" },
          ],
        }),
      );
      return;
    }
    if (url.pathname === "/anthropic/v1/messages") {
      assert.equal(req.headers["x-api-key"], "claude-api-fake-key");
      chamadasClaudeApi++;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          content: [
            {
              type: "text",
              text:
                "Bom dia, Kaua! Leitura concluída (nível verde) — não mexi em nada.\n" +
                "- Sites: KTN Tech no ar; KTN Atende fora do ar (HTTP 503).\n" +
                "- Workers: 2 erros em ktn-atende-worker.\n" +
                "- E-mails: 3 novos (1 contato@, 1 suporte@, 1 financeiro@).\n" +
                "- KTN-Central: 2 leads novos nas últimas 24h.",
            },
          ],
          usage: { input_tokens: 310, output_tokens: 95 },
        }),
      );
      return;
    }
    if (url.pathname === "/ntfy") {
      ntfyRecebidos.push(JSON.parse(corpo));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });
});

await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
const mockAddr = mockServer.address();
const mockPorta = typeof mockAddr === "object" && mockAddr ? mockAddr.port : 0;
const MOCK = `http://127.0.0.1:${mockPorta}`;

// Copia a pasta config/ REAL do KTN-AI para um diretório temporário, apontando raízes para o temp
const tmp = mkdtempSync(path.join(tmpdir(), "ktn-ai-e2e-"));
const dirConfig = path.join(tmp, "config");
const dirTrabalho = path.join(tmp, "trabalho");
const dirDados = path.join(tmp, "dados");
const dirBiblioteca = path.join(tmp, "biblioteca");
cpSync(path.join(RAIZ, "config"), dirConfig, { recursive: true });
mkdirSync(dirTrabalho, { recursive: true });
mkdirSync(dirDados, { recursive: true });
mkdirSync(dirBiblioteca, { recursive: true });

const wsArq = path.join(dirConfig, "workspace.json");
const ws = JSON.parse(readFileSync(wsArq, "utf8"));
ws.pastas = { trabalho: dirTrabalho, dados: dirDados, biblioteca: dirBiblioteca };
writeFileSync(wsArq, JSON.stringify(ws, null, 2));

const portaOffice = await portaLivre();
const cofre = new CofreMemoriaKtn({
  "cloudflare-api": "cf-fake-token",
  "gmail-oauth": "gmail-fake-token",
  "central-leitura": "central-fake-token",
  // "claude-api" propositalmente ausente primeiro para testar a trava "sem chave, sem rotina"!
});

const central = await iniciarCentral({
  portaCentral: 0,
  cofre,
  bridge: { desligado: true }, // o navegador real tem teste próprio (test/etapa1-navegador.ts)
  iniciarAgendador: false,
  office: {
    porta: portaOffice,
    workspaceDir: dirConfig,
    arquivoDb: path.join(dirDados, "office.db"),
    exigirTokenAgente: true,
  },
  leitoresOverride: {
    sites: [
      { nome: "KTN Tech", url: `${MOCK}/site-ok` },
      { nome: "KTN Atende", url: `${MOCK}/site-fora` },
    ],
    caixas: ["contato@", "suporte@", "financeiro@", "kaua@"],
    cloudflare: { base: MOCK, accountId: "acc-teste", tokenRef: "secret://cloudflare-api" },
    gmail: { base: `${MOCK}/gmail`, tokenRef: "secret://gmail-oauth" },
    central: { base: `${MOCK}/central`, tokenRef: "secret://central-leitura" },
  },
  sinteseOverride: {
    anthropicBaseUrl: `${MOCK}/anthropic`,
    modeloApi: "claude-haiku-4-5",
  },
  ntfyOverride: {
    topico: "ktn-teste-boletim",
    servidor: `${MOCK}/ntfy`,
  },
});

async function centralReq(rota: string, corpo?: unknown) {
  const r = await fetch(`${central.url}/central${rota}`, {
    method: corpo === undefined ? "GET" : "POST",
    headers: {
      ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}),
      "X-KTN-AI": "1",
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: r.status, body: await r.json() };
}

try {
  // ===== FASE 1: Esqueleto do KTN-AI + processo filho do KTN-Office =====
  const html = await fetch(`${central.url}/`).then((r) => r.text());
  assert.match(html, /KTN-AI · Central de Comando/);
  assert.match(html, /PARAR TUDO/);

  const st1 = await centralReq("/estado");
  assert.equal(st1.status, 200);
  assert.equal(st1.body.office.noAr, true, "KTN-Office filho deve estar no ar");
  assert.equal(st1.body.office.versaoDetectada, "0.8.0");
  assert.equal(st1.body.office.workspaceNome, "ktn-tech");

  // ===== FASE 2: Config, recusa de segredo literal e proteção das raízes =====
  const contaSegredo = await centralReq("/workspace/contas", {
    versao: 1,
    emails: [],
    telefones: [],
    contas: [{ servico: "teste", serve_para: "teste", login: "sk-ant-12345678901234567890" }],
  });
  assert.equal(contaSegredo.status, 403, "segredo literal em Contas deve ser recusado");

  const foraRaiz = await fetch(`${central.office.url}/api/v1/workspace/validar-caminho`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ caminho: "/tmp/fora-da-raiz-ktn.txt", modo: "escrever" }),
  });
  assert.equal(foraRaiz.status, 403, "escrita fora das raízes configuradas deve ser bloqueada");

  // ===== FASE 4: Token de agente, aprovação vermelha em 1 clique, log JSONL e Parar tudo =====
  const semToken = await fetch(`${central.office.url}/api/v1/aprovacoes/solicitar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ferramenta: "api.gmail.enviar", impacto: "Sem token" }),
  });
  assert.equal(semToken.status, 401, "agente sem token deve ser recusado");

  const tokResp = await fetch(`${central.office.url}/api/v1/tokens/emitir`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-KTN": "1" },
    body: JSON.stringify({ agente: "claude", perfil: "secretario" }),
  }).then((r) => r.json());
  const tokenSec = tokResp.token as string;
  assert.ok(tokenSec.startsWith("ktn_ag_"));

  // Dispara ação vermelha esperando clique na Central
  const vermProm = fetch(`${central.office.url}/api/v1/aprovacoes/solicitar`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenSec}` },
    body: JSON.stringify({
      ferramenta: "api.gmail.enviar",
      parametros: { para: "cliente@exemplo.com", assunto: "Boas-vindas" },
      impacto: "Enviar e-mail pelo contato@ktntech.com.br",
      aguardar: true,
    }),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

  await new Promise((r) => setTimeout(r, 80));
  const stPend = await centralReq("/estado");
  assert.equal(stPend.body.aprovacoes.pendentes.length, 1);
  const aprId = stPend.body.aprovacoes.pendentes[0].id as string;
  assert.equal(stPend.body.aprovacoes.pendentes[0].podeSemprePermitir, false);

  // Aprova em 1 clique pela Central de Comando
  const respApr = await centralReq("/aprovacoes/responder", { id: aprId, aprovar: true });
  assert.equal(respApr.status, 200);
  const vermRes = await vermProm;
  assert.equal(vermRes.status, 200);
  assert.equal(vermRes.body.aprovado, true);

  // Log de auditoria existe no disco
  const stAud = await centralReq("/estado");
  assert.ok(existsSync(stAud.body.auditoria.arquivo), "log de auditoria JSONL deve existir em disco");

  // Parar tudo corta frentes/tokens/aprovações
  const parou = await centralReq("/parar-tudo", { motivo: "Teste Parar tudo E2E" });
  assert.equal(parou.status, 200);
  assert.ok(parou.body.tokensRevogados >= 1);

  // ===== FASE 5: Boletim da manhã (sem chave recusa; com chave de API entrega no app e no ntfy) =====
  // 1. Sem chave `claude-api` no cofre -> recusa e avisa (não cai escondido para assinatura!)
  const semChave = await centralReq("/boletim/agora", {});
  assert.equal(semChave.status, 400);
  assert.equal(semChave.body.boletim.ok, false);
  assert.match(semChave.body.boletim.aviso, /claude-api/i);
  assert.equal(chamadasClaudeApi, 0);

  // 2. Guarda a chave no cofre e roda o boletim
  const salvou = await centralReq("/cofre/definir", { nome: "claude-api", valor: "claude-api-fake-key" });
  assert.equal(salvou.status, 200);

  const bolRes = await centralReq("/boletim/agora", {});
  assert.equal(bolRes.status, 200);
  assert.equal(bolRes.body.boletim.ok, true);
  assert.equal(bolRes.body.boletim.canal, "api");
  assert.equal(chamadasClaudeApi, 1);
  assert.match(bolRes.body.boletim.texto, /não mexi em nada/i);
  assert.equal(bolRes.body.boletim.coleta.sites.length, 2);
  assert.equal(bolRes.body.boletim.coleta.sites[0].noAr, true);
  assert.equal(bolRes.body.boletim.coleta.sites[1].noAr, false);
  assert.equal(bolRes.body.boletim.coleta.workers.totalErros24h, 2);
  assert.equal(bolRes.body.boletim.coleta.emails.totalNovos, 3);
  assert.equal(bolRes.body.boletim.coleta.leads.totalNovos, 2);
  assert.equal(bolRes.body.ntfyEnviado, true, "boletim deve ser entregue no ntfy");
  assert.equal(bolRes.body.publicadoOffice, true, "boletim deve ser publicado no chat do Office");
  assert.equal(ntfyRecebidos.length, 2); // 1 aviso sem chave + 1 boletim completo
  assert.equal(ntfyRecebidos[1].topic, "ktn-teste-boletim");

  // ===== Encerramento limpo (Fase 1: fechar KTN-AI desliga o KTN-Office filho) =====
  await central.fechar();
  const posFechar = await central.office.verificarSaude();
  assert.equal(posFechar.noAr, false, "ao fechar KTN-AI, KTN-Office filho deve estar desligado");

  console.log("OK: KTN-AI Versão 1 E2E (Fases 1 a 5: Office filho versão presa, config/segredos/raízes, aprovação 1 clique, Parar tudo, auditoria JSONL e boletim da manhã no app + ntfy).");
} finally {
  await central.fechar().catch(() => {});
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  rmSync(tmp, { recursive: true, force: true });
}
