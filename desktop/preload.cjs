const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mun", {
  far: process.argv.includes("--mun-far"),
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  fullDone: () => ipcRenderer.invoke("full-done"),
  show: (id, file) => ipcRenderer.invoke("show", id, file),
});
