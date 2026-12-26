import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, shell } from "electron";
import { fileURLToPath } from "node:url";
import { closed, log, oops, crash, holder } from "../src/log.js";
import { updates } from "./update.js";
import { fixPath } from "./path.js";
import { broken } from "./broken.js";
import { closePages, windowFor } from "./page.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("icon.png", import.meta.url)));
let url;
let key;
let win;
let full = Promise.resolve();

if (!app.requestSingleInstanceLock()) app.exit();

const path = fixPath();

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
  watchCrash(win);
  win.on("closed", () => {
    win = null;
    if (process.platform !== "darwin") closePages();
  });
  if (process.platform === "darwin") watchFull(win);

  win.webContents.setWindowOpenHandler(({ url: link }) => {
    if (/^https?:\/\//.test(link) && !link.startsWith(url)) shell.openExternal(link);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (ev, link) => {
    if (!link.startsWith(url)) ev.preventDefault();
  });

  win.loadURL(url + key + hash);
}

function watchCrash(w) {
  let at = 0;
  w.webContents.on("render-process-gone", (ev, { reason, exitCode }) => {
    if (reason === "clean-exit") return;
    log("error", `Window crash: ${reason}, code ${exitCode}`);
    crash();
    if (Date.now() - at > 60000) w.loadURL(url + key);
    at = Date.now();
  });
  w.on("unresponsive", () => log("error", "The window froze"));
  w.on("session-end", () => closed(0));
}

// a mac takes a second or two to go fullscreen and leaving before it's done left the page stuck
function watchFull(w) {
  let big = false;
  let done = () => {};
  w.on("enter-html-full-screen", () => {
    if (!big) full = new Promise((r) => (done = r));
    setTimeout(done, 5000);
  });
  for (const [ev, now] of [["enter-full-screen", true], ["leave-full-screen", false]]) w.on(ev, () => {
    big = now;
    done();
  });
}

function show(hash) {
  if (!win) return open(hash);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);
}

app.on("second-instance", () => {
  if (!win) return url && open();
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.on("activate", () => {
  if (!win && url) open();
});

app.on("before-quit", closePages);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("pick-folder", async (ev) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(ev.sender), { title: "Pick the agent's folder", buttonLabel: "Use Folder", properties: ["openDirectory", "createDirectory"] });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle("full-done", () => full);

// it only points at the file, so a file an agent made never runs from here
ipcMain.handle("show", async (ev, id, file) => {
  const { inside } = await import("./show.js");
  const at = inside(id, file);
  if (at) shell.showItemInFolder(at);
  return !!at;
});

app.whenReady().then(async () => {
  if (process.platform === "darwin") app.dock.setIcon(icon);
  process.on("unhandledRejection", (err) => {
    console.error(err);
    oops("Unhandled", err);
  });
  powerMonitor.on("shutdown", () => closed(0));
  for (let i = 0; i < 6 && holder(); i++) await new Promise((r) => setTimeout(r, 500));
  const other = holder();
  if (other) {
    dialog.showErrorBox(...(other.term ? ["A mun job is running in a terminal", "Open mun again when it's done."] : ["mun is already open", "Close the other one first."]));
    return app.exit();
  }
  try {
    const { start } = await import("../src/server.js");
    const { alerts } = await import("./alerts.js");
    const { awake } = await import("./awake.js");
    const { use } = await import("../src/page/view.js");
    use(windowFor);
    await path;
    const server = await start({ port: 0 });
    url = `http://127.0.0.1:${server.address().port}/`;
    key = `?k=${server.token}`;
    open();
    awake();
    alerts({ focused: () => !!win?.isFocused(), open: show });
    updates(() => win);
  } catch (err) {
    console.error(err);
    oops("Start", err);
    if (err.code === "unread") {
      dialog.showErrorBox("mun can't open a file", err.message);
      return app.exit();
    }
    broken(err, icon);
  }
});
