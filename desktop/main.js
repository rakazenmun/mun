import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, screen, session, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { put } from "../src/files.js";
import { closed, log, oops, crash, holder } from "../src/log.js";
import { updates } from "./update.js";
import { fixPath } from "./path.js";
import { broken } from "./broken.js";
import { closePages, windowFor } from "./page.js";
import { bye, gone, rush, watch } from "./quit.js";
import { call, claim } from "../src/term/door.js";
import { register, serve } from "./shell.js";
import { rightClick } from "./menu.js";
import { letHear } from "./hear.js";
import { proxyOf, through, trust } from "../src/proxy.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("icon.png", import.meta.url)));
let url;
let key;
let win;
let door;
let shells = false;
let full = Promise.resolve();

if (!app.requestSingleInstanceLock()) app.exit();
register();

const paths = fixPath();

app.setName("mun");
// the same one the installer puts on its shortcut, or alerts come from "electron.app.mun" and the taskbar shows mun twice
if (process.platform === "win32" && app.isPackaged) app.setAppUserModelId("dev.mun.app");
if (process.platform === "linux") app.commandLine.appendSwitch("enable-speech-dispatcher");

const file = path.join(app.getPath("userData"), "place.json");

function place() {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")).hash;
  } catch {
    return "";
  }
}

function stay(link) {
  const { hash } = new URL(link);
  if (hash.startsWith("#/")) put(file, JSON.stringify({ hash }));
}

function open(hash = "") {
  const back = !hash && !door && place();
  const { width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  // linux adds its title bar on top of this height
  const bar = process.platform === "linux" ? 40 : 0;
  win = new BrowserWindow({
    width: Math.min(1240, width),
    height: Math.min(820, height - bar),
    minWidth: 480,
    minHeight: 440,
    title: "mun",
    icon,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: fileURLToPath(new URL("preload.cjs", import.meta.url)), additionalArguments: [...(door ? ["--mun-far"] : []), ...(shells ? ["--mun-shell"] : []), ...(back ? ["--mun-back"] : [])] },
  });
  win.once("ready-to-show", () => win.show());
  watchCrash(win);
  win.on("close", (ev) => {
    if (process.platform === "darwin" || gone()) return;
    ev.preventDefault();
    leave();
  });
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

  win.webContents.on("did-navigate-in-page", (ev, link, top) => top && stay(link));

  win.loadURL(url + key + (hash || back || ""));
  if (door) key = "";
}

function watchCrash(w) {
  let at = 0;
  w.webContents.on("render-process-gone", async (ev, { reason, exitCode }) => {
    if (reason === "clean-exit") return;
    log("error", `Window crash: ${reason}, code ${exitCode}`);
    crash();
    // one that crashes as it opens would go round and round, and without a word it stayed white
    const again = Date.now() - at < 60000;
    at = Date.now();
    if (again && (await dialog.showMessageBox(w, { type: "warning", buttons: ["Open It Again", "Quit"], defaultId: 0, cancelId: 0, message: "mun's window crashed again", detail: "Your chats and files are safe. If it goes on, turn off the plugins you added." })).response) return leave();
    if (!w.isDestroyed()) w.loadURL(url + key);
  });
  w.on("unresponsive", () => log("error", "The window froze"));
  w.on("query-session-end", rush);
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

async function leave(go) {
  await bye(() => win, go);
  if (!gone() && !win) open();
}

app.on("before-quit", (ev) => {
  if (gone()) return closePages();
  ev.preventDefault();
  leave();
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
  letHear(() => win);
  trust();
  // a laptop leaves the office with mun open
  const way = () => session.defaultSession.resolveProxy("https://api.openai.com").then((said) => through(proxyOf(said))).catch(() => {});
  way();
  setInterval(way, 60000);
  powerMonitor.on("resume", way);
  process.on("unhandledRejection", (err) => {
    console.error(err);
    oops("Unhandled", err);
  });
  powerMonitor.on("shutdown", () => {
    rush();
    closed(0);
  });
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
    return updates(() => win, leave);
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
    watch(await import("../src/leave.js"));
    await paths;
    const server = await start({ port: 0 });
    url = `http://127.0.0.1:${server.address().port}/`;
    key = `?k=${server.token}`;
    serve(url, (await import("../src/shell/keys.js")).forApp);
    shells = true;
    open();
    awake();
    alerts({ focused: () => !!win?.isFocused(), up: () => !!win, open: show });
    updates(() => win, leave);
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
