const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mun", { pickFolder: () => ipcRenderer.invoke("pick-folder") });
