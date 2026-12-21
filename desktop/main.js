import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, shell } from "electron";
import { fileURLToPath } from "node:url";
import { start } from "../src/server.js";
import { alerts } from "./alerts.js";
import { updates } from "./update.js";
import { fixPath } from "./path.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("icon.png", import.meta.url)));
let url;
let key;
let win;

if (!app.requestSingleInstanceLock()) app.quit();

fixPath();

app.setName("mun");

function open(hash = "") {
  win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: "mun",
    icon,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: fileURLToPath(new URL("preload.cjs", import.meta.url)) },
  });
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => (win = null));

  win.webContents.setWindowOpenHandler(({ url: link }) => {
    if (/^https?:\/\//.test(link) && !link.startsWith(url)) shell.openExternal(link);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (ev, link) => {
    if (!link.startsWith(url)) ev.preventDefault();
  });

  win.loadURL(url + key + hash);
}

function show(hash) {
  if (!win) return open(hash);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);
}

app.on("second-instance", () => {
  if (!win) return open();
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.on("activate", () => {
  if (!win && url) open();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("pick-folder", async (ev) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(ev.sender), { title: "Pick the agent's folder", buttonLabel: "Use Folder", properties: ["openDirectory", "createDirectory"] });
  return res.canceled ? null : res.filePaths[0];
});

app.whenReady().then(async () => {
  if (process.platform === "darwin") app.dock.setIcon(icon);
  const server = await start({ port: 0 });
  url = `http://127.0.0.1:${server.address().port}/`;
  key = `?k=${server.token}`;
  open();
  alerts({ focused: () => !!win?.isFocused(), open: show });
  updates(() => win);
});
