import { app, dialog } from "electron";
import { settle, trouble } from "../src/files.js";

let work = null;
let sure = false;
let out = false;
let asking = false;

export const watch = (leave) => (work = leave);
export const gone = () => out;

function saved() {
  if (settle()) return true;
  sure ||= dialog.showMessageBoxSync({ type: "warning", buttons: ["Keep Open", "Quit Anyway"], defaultId: 0, cancelId: 0, message: "mun couldn't save everything yet", detail: `${trouble().text} If you quit now, what isn't saved is lost.` }) === 1;
  return sure;
}

const listed = (l) => (l.length > 3 ? `${l.length} agents are` : l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)} are` : `${l[0]} is`);

async function ask(win, names) {
  if (process.env.MUN_TEST_QUIT) return 0;
  const opts = { type: "question", buttons: ["Stop and Quit", "Quit When Done", "Keep Open"], defaultId: 1, cancelId: 2, message: `${listed(names)} still working`, detail: "If you stop now, nothing is lost. Press Resume when you open mun again." };
  const at = win();
  return (await (at ? dialog.showMessageBox(at, opts) : dialog.showMessageBox(opts))).response;
}

async function end(win, go) {
  out = true;
  // the box saves what you type a moment later
  await Promise.race([win()?.webContents.executeJavaScript("window.saveDraft?.()").catch(() => {}), new Promise((done) => setTimeout(done, 1000))]);
  win()?.hide();
  await work?.leave();
  go();
}

export async function bye(win, go = () => app.quit()) {
  if (asking || !saved()) return;
  const names = work?.busy() || [];
  if (!names.length) return end(win, go);
  asking = true;
  const pick = await ask(win, names).finally(() => (asking = false));
  if (pick === 0) return end(win, go);
  if (pick === 1) work.later(() => end(win, go));
}

// a mac calls off its shutdown when an app says no
export const rush = () => (out = true);
