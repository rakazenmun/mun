const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mun", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  fullDone: () => ipcRenderer.invoke("full-done"),
  show: (id, file) => ipcRenderer.invoke("show", id, file),
});
