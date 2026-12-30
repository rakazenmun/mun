import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, screen, shell } from "electron";
import { fileURLToPath } from "node:url";
import { closed, log, oops, crash, holder } from "../src/log.js";
import { updates } from "./update.js";
import { fixPath } from "./path.js";
import { broken } from "./broken.js";
import { closePages, windowFor } from "./page.js";
import { settle, trouble } from "../src/files.js";
import { call, claim } from "../src/term/door.js";
import { register, serve } from "./shell.js";
import { rightClick } from "./menu.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("icon.png", import.meta.url)));
let url;
let key;
let win;
let door;
let shells = false;
let full = Promise.resolve();

if (!app.requestSingleInstanceLock()) app.exit();
register();

const path = fixPath();

app.setName("mun");
if (process.platform === "linux") app.commandLine.appendSwitch("enable-speech-dispatcher");

function open(hash = "") {
  const { width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  // linux adds its title bar on top of this height
  const bar = process.platform === "linux" ? 40 : 0;
  win = new BrowserWindow({
    width: Math.min(1240, width),
    height: Math.min(820, height - bar),
    minWidth: 700,
    minHeight: 440,
    title: "mun",
    icon,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: fileURLToPath(new URL("preload.cjs", import.meta.url)), additionalArguments: [...(door ? ["--mun-far"] : []), ...(shells ? ["--mun-shell"] : [])] },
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
  rightClick(win.webContents, url);
  win.webContents.on("will-navigate", (ev, link) => {
    if (!link.startsWith(url)) ev.preventDefault();
  });

  win.loadURL(url + key + hash);
  if (door) key = "";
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

// a mac takes a while to go fullscreen, a slow one over 5 seconds, and a page that leaves before it's done is stuck for good
function watchFull(w) {
  let big = false;
  let done = () => {};
  w.on("enter-html-full-screen", () => {
    if (!big) full = new Promise((r) => (done = r));
    setTimeout(done, process.platform === "darwin" ? 30000 : 5000);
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

let sure = false;

function mayQuit() {
  if (settle()) return true;
  sure ||= dialog.showMessageBoxSync({ type: "warning", buttons: ["Keep Open", "Quit Anyway"], defaultId: 0, cancelId: 0, message: "mun couldn't save everything yet", detail: `${trouble().text} If you quit now, what isn't saved is lost.` }) === 1;
  return sure;
}

app.on("before-quit", (ev) => {
  if (mayQuit()) return closePages();
  ev.preventDefault();
  if (!win) open();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("pick-folder", async (ev) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(ev.sender), { title: "Pick the agent's folder", buttonLabel: "Use Folder", properties: ["openDirectory", "createDirectory"] });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle("full-done", () => full);

async function placesOf(id) {
  const agent = door ? (await call(door, "GET", `/api/agents/${id}`).catch(() => ({}))).agent : (await import("../src/store.js")).getAgentData(id);
  if (!agent) return [];
  return door ? agent.repos || [agent] : (await import("../src/roots.js")).roots(agent);
}

// it only points at the file, so a file an agent made never runs from here
ipcMain.handle("show", async (ev, id, file) => {
  const { inside } = await import("./show.js");
  const at = inside(await placesOf(id), file);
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
  let other = null;
  for (let i = 0; !(await claim(true)); i++) {
    other = holder();
    // one that's still starting has no port yet
    if (other && i > 5 && (other.port || other.away || i > 40)) break;
    other = null;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (other?.version && other.port && !other.term && !other.app && !other.away) {
    door = other;
    url = `http://127.0.0.1:${door.port}/`;
    shells = !!door.shell;
    if (shells) serve(url, () => holder()?.shell);
    key = `#in=${(await call(door, "POST", "/api/devices/code", { name: "the mun app" })).code}`;
    open();
    return updates(() => win, mayQuit);
  }
  if (other) {
    dialog.showErrorBox(...(other.away ? [`mun is open on ${other.away}`, "It uses this same folder. Close it there first."] : other.term ? ["A mun job is running in a terminal", "Open mun again when it's done."] : ["mun is already open", "Close the other one first."]));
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
    serve(url, (await import("../src/shell/keys.js")).forApp);
    shells = true;
    open();
    awake();
    alerts({ focused: () => !!win?.isFocused(), up: () => !!win, open: show });
    updates(() => win, mayQuit);
  } catch (err) {
    console.error(err);
    oops("Start", err);
    if (err.code === "unread") {
      dialog.showErrorBox(err.title || "mun can't open a file", err.message);
      return app.exit();
    }
    broken(err, icon);
  }
});
