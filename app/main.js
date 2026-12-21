// KTN-AI — App Desktop Privado (Electron): Central de Comando.
// Fase 1: abre o KTN-Office como processo filho (versão presa) e fecha o Office ao encerrar o app.
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, Tray } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { iniciarCentral } from "../dist/servidor-central.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let janela = null;
let bandeja = null;
let central = null;
let saindo = false;
// Aberto pelo Windows no login: sobe direto para a bandeja, sem janela na frente.
const INICIO_OCULTO = process.argv.includes("--oculto");

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => mostrar());

function mostrar() {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function criarJanela(urlCentral, urlOffice) {
  janela = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: "KTN-AI · Central de Comando",
    backgroundColor: "#15171d",
    autoHideMenuBar: true,
    show: !INICIO_OCULTO,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  janela.loadURL(urlCentral);

  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !url.startsWith(urlCentral) && !url.startsWith(urlOffice)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  janela.on("close", (ev) => {
    if (saindo) return;
    ev.preventDefault();
    janela.hide();
  });
}

function montarBandeja() {
  try {
    bandeja = new Tray(path.join(__dirname, "public", "tray.png"));
  } catch {
    return; // sem ícone de bandeja no ambiente de desenvolvimento
  }
  bandeja.setToolTip("KTN-AI · Central de Comando");
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Abrir Central de Comando", click: mostrar },
      { type: "separator" },
      {
        label: "Parar tudo agora",
        click: async () => {
          if (!central) return;
          await fetch(`${central.url}/central/parar-tudo`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-KTN-AI": "1" },
            body: JSON.stringify({ motivo: "Parar tudo pela bandeja do sistema." }),
          }).catch(() => {});
        },
      },
      { type: "separator" },
      {
        label: "Sair (desliga KTN-AI e KTN-Office)",
        click: () => {
          saindo = true;
          app.quit();
        },
      },
    ]),
  );
  bandeja.on("click", mostrar);
}

// ---------- Iniciar com o Windows ----------
// Em desenvolvimento (npm start) o executável é o electron.exe e precisa receber o caminho do app;
// empacotado, o próprio .exe basta. Os mesmos path/args são usados para ler e gravar o registro.
function opcoesLogin() {
  const args = app.isPackaged ? ["--oculto"] : [path.join(__dirname, "main.js"), "--oculto"];
  return { path: process.execPath, args };
}

function estadoAutoIniciar() {
  const suportado = process.platform === "win32" || process.platform === "darwin";
  if (!suportado) return { suportado, ligado: false };
  return { suportado, ligado: !!app.getLoginItemSettings(opcoesLogin()).openAtLogin };
}

ipcMain.handle("ktn:auto-iniciar:obter", () => estadoAutoIniciar());
ipcMain.handle("ktn:auto-iniciar:definir", (_ev, ligar) => {
  if (estadoAutoIniciar().suportado) {
    app.setLoginItemSettings({ openAtLogin: ligar === true, ...opcoesLogin() });
  }
  return estadoAutoIniciar();
});

ipcMain.handle("ktn:notificar", (_ev, titulo, corpo) => {
  if (Notification.isSupported()) {
    new Notification({ title: String(titulo || "KTN-AI"), body: String(corpo || "") }).show();
  }
});

app.whenReady().then(async () => {
  try {
    central = await iniciarCentral({
      aoGerarBoletim: (texto, ok) => {
        if (Notification.isSupported()) {
          new Notification({
            title: ok ? "KTN-AI · Boletim da manhã" : "KTN-AI · Aviso do boletim",
            body: texto.slice(0, 200),
          }).show();
        }
      },
    });
  } catch (e) {
    dialog.showErrorBox(
      "KTN-AI",
      `Não foi possível iniciar o servidor do KTN-Office.\n\n${e instanceof Error ? e.message : String(e)}`,
    );
    app.exit(1);
    return;
  }

  Menu.setApplicationMenu(null);
  criarJanela(central.url, central.office.url);
  montarBandeja();
  // Sem ícone na bandeja não há como reabrir uma janela oculta: abre minimizada na barra de tarefas.
  if (INICIO_OCULTO && !bandeja) {
    janela.showInactive();
    janela.minimize();
  }
});

app.on("before-quit", async (ev) => {
  if (!central) return;
  ev.preventDefault();
  saindo = true;
  const c = central;
  central = null;
  await c.fechar().catch(() => {});
  app.quit();
});

app.on("window-all-closed", (ev) => {
  if (!saindo) ev.preventDefault();
});

app.on("activate", mostrar);
