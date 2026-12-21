/**
 * Super J.A.R.V.I.S. · Etapa 1 — Navegador real integrado (dados falsos, tudo em 127.0.0.1):
 * - A Central sobe o hub do KTN-Bridge (versão presa) junto com o KTN-Office e o desliga ao fechar.
 * - Hub já no ar (ligado por uma IA) é adotado e NÃO é desligado pela Central.
 * - Versão errada do Bridge não derruba a Central: vira aviso no HUD.
 * - Painel do HUD: status, ferramentas de navegador do Office (KTN Bridge + Playwright), domínios,
 *   confirmação de escrita, abas (sem extensão: aviso amigável) e código de pareamento nunca exposto.
 * - Parar tudo trava o navegador real (pausa no Bridge).
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GerenciadorProcessoBridge } from "../src/bridge-processo.js";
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

const tmp = mkdtempSync(path.join(tmpdir(), "ktn-ai-e1-"));
const dirConfig = path.join(tmp, "config");
const dirDados = path.join(tmp, "dados");
cpSync(path.join(RAIZ, "config"), dirConfig, { recursive: true });
for (const d of ["trabalho", "dados", "biblioteca"]) mkdirSync(path.join(tmp, d), { recursive: true });
const wsArq = path.join(dirConfig, "workspace.json");
const ws = JSON.parse(readFileSync(wsArq, "utf8"));
ws.pastas = { trabalho: path.join(tmp, "trabalho"), dados: dirDados, biblioteca: path.join(tmp, "biblioteca") };
writeFileSync(wsArq, JSON.stringify(ws, null, 2));

const portaOffice = await portaLivre();
const portaBridge = await portaLivre();
const bridgeCfg = { porta: portaBridge, arquivoConfig: path.join(tmp, "bridge", "config.json"), dirLogs: path.join(tmp, "bridge", "logs") };

const bridgeNoAr = async (porta: number) =>
  fetch(`http://127.0.0.1:${porta}/api/v1/status`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok).catch(() => false);

// 1. Versão presa errada: a Central não sobe o hub, mas também não cai.
const errado = new GerenciadorProcessoBridge({ ...bridgeCfg, versaoEsperada: "9.9.9" });
const stErrado = await errado.iniciar();
assert.equal(stErrado.noAr, false);
assert.match(stErrado.ultimoErro ?? "", /incompatível: esperado 9\.9\.9/);
assert.equal(await bridgeNoAr(portaBridge), false);

const central = await iniciarCentral({
  portaCentral: 0,
  cofre: new CofreMemoriaKtn({}),
  iniciarAgendador: false,
  iniciarVigia: false,
  office: { porta: portaOffice, workspaceDir: dirConfig, arquivoDb: path.join(dirDados, "office.db"), exigirTokenAgente: true },
  bridge: bridgeCfg,
});

async function req(rota: string, corpo?: unknown) {
  const r = await fetch(`${central.url}/central${rota}`, {
    method: corpo === undefined ? "GET" : "POST",
    headers: { ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}), "X-KTN-AI": "1" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: r.status, body: (await r.json()) as any };
}

let centralFechada = false;
try {
  // 2. Auto-start: o hub subiu junto, na versão presa, e é da Central (não externo).
  assert.equal(await bridgeNoAr(portaBridge), true, "KTN-Bridge deve subir com a Central");
  const st = await req("/estado");
  const nav = st.body.navegador;
  assert.equal(nav.bridge.noAr, true);
  assert.equal(nav.bridge.externo, false);
  assert.equal(nav.bridge.versaoDetectada, "0.2.0");
  assert.equal(nav.bridge.versaoPresa, "0.2.0");
  assert.equal(nav.bridge.confirmarEscrita, true, "confirmação de escrita ligada por padrão");
  assert.equal(nav.bridge.pausado, false);
  assert.deepEqual(nav.bridge.navegadores, [], "nenhuma extensão conectada no teste");
  assert.ok(!JSON.stringify(nav).includes("codigoPareamento"), "código de pareamento nunca vai para o HUD");
  assert.deepEqual(nav.ferramentas.map((f: any) => f.id), ["ktn-bridge", "playwright"]);
  const pw = nav.ferramentas.find((f: any) => f.id === "playwright");
  assert.equal(pw.ligada, false);
  assert.ok(pw.opcoes.includes("firefox") && pw.opcoes.includes("chrome"));
  assert.ok(nav.dominiosProtegidosQtd > 0, "bancos/gov/senhas protegidos");

  // 3. Rotas do painel exigem o cabeçalho local (anti-CSRF).
  const semCab = await fetch(`${central.url}/central/navegador/pausa`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(semCab.status, 403);
  assert.equal((await req("/navegador/ferramenta", { id: "tela", ligada: true })).status, 400, "só ferramentas de navegador");
  assert.equal((await req("/navegador/dominio", { acao: "apagar-tudo", dominio: "x.com" })).status, 400);

  // 4. Domínios e confirmação de escrita.
  assert.equal((await req("/navegador/liberar-todos", { ligado: false })).status, 200);
  assert.equal((await req("/navegador/dominio", { acao: "liberar", dominio: "https://Example.com/caminho" })).status, 200);
  assert.equal((await req("/navegador/dominio", { acao: "bloquear", dominio: "ruim.example" })).status, 200);
  const st2 = (await req("/estado")).body.navegador;
  assert.equal(st2.liberarTodos, false);
  assert.ok(st2.dominiosLiberados.includes("example.com"), JSON.stringify(st2.dominiosLiberados));
  assert.ok(st2.dominiosBloqueados.includes("ruim.example"));
  assert.equal((await req("/navegador/dominio", { acao: "remover", dominio: "example.com" })).status, 200);
  assert.equal((await req("/navegador/confirmar-escrita", { confirmar: false })).status, 200);
  assert.equal((await req("/estado")).body.navegador.bridge.confirmarEscrita, false);
  await req("/navegador/confirmar-escrita", { confirmar: true });
  assert.equal((await req("/navegador/confirmacao", { id: "nao-existe", permitir: true })).status, 400);

  // 5. Abas sem extensão conectada: aviso amigável, sem erro 500; leitura do HUD não polui o log.
  const abas = await req("/navegador/abas");
  assert.equal(abas.status, 200);
  assert.deepEqual(abas.body.abas, []);
  assert.ok(abas.body.aviso, "explica que falta conectar o navegador");

  // 6. Parar tudo trava o navegador real.
  const parar = await req("/parar-tudo", { motivo: "Teste Etapa 1" });
  assert.equal(parar.status, 200, JSON.stringify(parar.body));
  assert.equal(parar.body.navegadorPausado, true);
  assert.equal((await req("/estado")).body.navegador.bridge.pausado, true);
  assert.equal((await req("/navegador/pausa", { pausado: false })).status, 200);
  assert.equal((await req("/estado")).body.navegador.bridge.pausado, false);
  const logs = (await req("/estado")).body.navegador.logs;
  assert.ok(logs.some((l: any) => l.acao === "pausar"), "pausa registrada no log do Bridge");

  // 7. Hub já no ar é adotado por outro gerenciador (ex.: IA ligou primeiro) e não é desligado por ele.
  const adotado = new GerenciadorProcessoBridge(bridgeCfg);
  const stAdotado = await adotado.iniciar();
  assert.equal(stAdotado.noAr, true);
  assert.equal(stAdotado.externo, true);
  await adotado.parar();
  assert.equal(await bridgeNoAr(portaBridge), true, "adotado não desliga o hub dos outros");
  const religar = await req("/navegador/religar", {});
  assert.equal(religar.status, 200, JSON.stringify(religar.body));
  assert.equal(religar.body.noAr, true);

  // 8. Encerramento limpo: ao fechar a Central, o hub que ela subiu desliga.
  await central.fechar();
  centralFechada = true;
  assert.equal(await bridgeNoAr(portaBridge), false, "KTN-Bridge deve desligar com a Central");

  console.log("OK: KTN-AI Etapa 1 (KTN-Bridge auto-start com versão presa e encerramento limpo, hub adotado, painel Navegador no HUD, domínios, confirmação, abas e Parar tudo travando o navegador).");
} finally {
  if (!centralFechada) await central.fechar().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
