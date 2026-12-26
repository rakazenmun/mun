import fs from "node:fs";
import path from "node:path";
import { app, dialog, shell } from "electron";
import updater from "electron-updater";
import { latest } from "../src/release.js";

const EVERY = 6 * 60 * 60 * 1000;
let told = "";

function ask(win, opts) {
  return win() ? dialog.showMessageBox(win(), opts) : dialog.showMessageBox(opts);
}

async function mac(win) {
  const r = await latest(app.getVersion()).catch(() => null);
  if (!r || r.version === told) return;
  told = r.version;
  const { response } = await ask(win, { type: "info", buttons: ["Download", "Later"], defaultId: 0, message: `mun ${r.version} is out`, detail: `You have ${app.getVersion()}. Download the new version, open it, and drag mun into Applications to replace this one.` });
  if (response === 0) shell.openExternal(r.url);
}

// the updater deletes the old AppImage before the new one is in, so a full disk or a kill there left no mun at all
export function swap(up, at, tell) {
  up.doInstall = ({ isSilent, isForceRunAfter }) => {
    const from = up.installerPath;
    const to = /\d+\.\d+\.\d+/.test(path.basename(at)) ? path.join(path.dirname(at), path.basename(from)) : at;
    try {
      put(from, to);
    } catch (err) {
      if (!isSilent) tell(err.code === "ENOSPC" ? "There's no room for the new version. This one still works." : "The new version couldn't be put in place. This one still works.");
      return false;
    }
    if (to !== at) fs.rmSync(at, { force: true });
    if (isForceRunAfter) up.spawnLog(to, [], { ...process.env, APPIMAGE_SILENT_INSTALL: "true" });
    return true;
  };
}

function put(from, to) {
  fs.chmodSync(from, 0o755);
  try {
    return fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
  }
  const half = path.join(path.dirname(to), ".mun-new");
  try {
    fs.copyFileSync(from, half);
    const fd = fs.openSync(half, "r+");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(half, to);
  } catch (err) {
    fs.rmSync(half, { force: true });
    throw err;
  }
  fs.rmSync(from, { force: true });
}

function auto(win, mayQuit) {
  const { autoUpdater } = updater;
  if (process.env.APPIMAGE) swap(autoUpdater, process.env.APPIMAGE, (detail) => dialog.showErrorBox("mun couldn't update", detail));
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", async (info) => {
    if (info.version === told) return;
    told = info.version;
    const { response } = await ask(win, { type: "info", buttons: ["Restart Now", "Later"], defaultId: 0, message: `mun ${info.version} is ready`, detail: "Restart mun to finish updating, or it updates the next time you quit." });
    if (response === 0 && mayQuit()) autoUpdater.quitAndInstall();
  });
  autoUpdater.on("error", () => {});
  return () => autoUpdater.checkForUpdates().catch(() => {});
}

export function updates(win, mayQuit) {
  if (!app.isPackaged) return;
  const check = process.platform === "darwin" ? () => mac(win) : auto(win, mayQuit);
  setTimeout(check, 10000);
  setInterval(check, EVERY).unref();
}
