const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ktnDesktop", {
  notificar: (titulo, corpo) => ipcRenderer.invoke("ktn:notificar", titulo, corpo),
});
