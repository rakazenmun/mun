import { app } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log } from "../src/log.js";
import { closeWindows, windowFor as here } from "./view.js";

const REST = 60000;
const LATE = Number(process.env.MUN_PAGES_MS) || 8000;
let host = null;
let slow = false;
let n = 0;

function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-page-"));
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--user-data-dir=${dir}`, "--use-mock-keychain", "--password-store=basic", ...(app.commandLine.hasSwitch("no-sandbox") ? ["--no-sandbox"] : [])];
  const child = spawn(process.execPath, args, { env: { ...process.env, MUN_PAGES: "1" }, stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
  const h = { child, dir, waiting: new Map(), ears: new Map() };
  child.on("message", ({ n, id, out, err, method, params, kid }) => {
    if (method) return h.ears.get(id)?.forEach((fn) => fn(method, params, kid));
    const w = h.waiting.get(n);
    h.waiting.delete(n);
    if (err) w?.fail(new Error(err));
    else w?.done(out);
  });
  const gone = (why) => {
    if (host === h) host = null;
    clearTimeout(h.rest);
    for (const w of h.waiting.values()) w.fail(new Error(why));
    h.waiting.clear();
    for (const list of h.ears.values()) list.forEach((fn) => fn("mun.gone", {}));
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
  };
  child.on("error", (err) => gone(err.message));
  child.on("exit", (code, signal) => {
    if (host === h && h.ears.size) log("error", `The browser that runs pages ended: ${signal || code}`);
    gone("The browser closed.");
  });
  return h;
}

const ask = (h, m) => new Promise((done, fail) => {
  h.waiting.set(++n, { done, fail });
  h.child.send({ n, ...m }, (err) => err && fail(err));
});

export function closePages() {
  closeWindows();
  if (!host) return;
  const { child, dir } = host;
  host = null;
  child.kill("SIGKILL");
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {}
}

export async function windowFor(to) {
  if (slow) return here(to);
  const h = (host ||= start());
  const id = ++n;
  const list = [];
  h.ears.set(id, list);
  clearTimeout(h.rest);
  const tell = (m) => ask(h, { id, ...m }).catch(() => {});
  const close = () => {
    if (!h.ears.delete(id)) return;
    tell({ act: "close" });
    if (!h.ears.size) h.rest = setTimeout(() => h.child.kill(), REST);
  };
  let timer;
  const late = new Promise((done) => (timer = setTimeout(done, LATE, true)));
  try {
    slow = !!(await Promise.race([ask(h, { act: "open", id, to }), late]));
  } catch (err) {
    close();
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (slow) {
    close();
    if (!h.ears.size) h.child.kill("SIGKILL");
    log("error", "The browser that runs pages was too slow to start, so mun runs them itself");
    return here(to);
  }
  return {
    send: (method, params, kid) => ask(h, { act: "send", id, method, params, kid }),
    on: (fn) => list.push(fn),
    size: (w, h) => tell({ act: "size", w, h }),
    close,
  };
}
