import { app, BrowserWindow, nativeImage, nativeTheme, shell } from "electron";
import { fileURLToPath } from "node:url";
import { start } from "../src/server.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("icon.png", import.meta.url)));
let url;
let win;

if (!app.requestSingleInstanceLock()) app.quit();

app.setName("mun");

function open() {
  win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: "mun",
    icon,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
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

  win.loadURL(url);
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

app.whenReady().then(async () => {
  if (process.platform === "darwin") app.dock.setIcon(icon);
  const server = await start({ port: 0 });
  url = `http://127.0.0.1:${server.address().port}/`;
  open();
});
