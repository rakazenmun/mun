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

function auto(win, mayQuit) {
  const { autoUpdater } = updater;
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
