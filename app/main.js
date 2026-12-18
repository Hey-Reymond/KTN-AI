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
    backgroundColor: "#0d1117",
    autoHideMenuBar: true,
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
        label: "⏹ PARAR TUDO agora",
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
