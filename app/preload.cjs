const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ktnDesktop", {
  notificar: (titulo, corpo) => ipcRenderer.invoke("ktn:notificar", titulo, corpo),
  autoIniciar: {
    obter: () => ipcRenderer.invoke("ktn:auto-iniciar:obter"),
    definir: (ligar) => ipcRenderer.invoke("ktn:auto-iniciar:definir", ligar === true),
  },
});
