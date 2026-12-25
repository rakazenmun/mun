import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import spawn from "cross-spawn";
import * as store from "./store.js";
import { send } from "./bus.js";
import { resolve } from "./tools.js";

const win = process.platform === "win32";

export const apps = {
  claudecode: { name: "Claude Code", bin: "claude", notes: ["CLAUDE.md", "AGENTS.md"] },
  codex: { name: "Codex", bin: "codex", notes: ["AGENTS.md", "CLAUDE.md"] },
};

const state = Object.fromEntries(Object.keys(apps).map((id) => [id, { status: "unknown" }]));
const checks = new Map();
let checking = null;

// find
function spots() {
  const home = os.homedir();
  const more = win ? [path.join(home, ".local", "bin"), process.env.APPDATA && path.join(process.env.APPDATA, "npm")] : [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), path.join(home, ".npm-global", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...String(process.env.PATH || "").split(path.delimiter), ...more].filter(Boolean);
}

export function where(bin) {
  const set = process.env[`MUN_${bin.toUpperCase()}_BIN`];
  if (set !== undefined) return set;
  for (const dir of spots()) for (const ext of win ? [".exe", ".cmd"] : [""]) {
    const file = path.join(dir, bin + ext);
    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return "";
}

export const find = (id) => where(apps[id].bin);

const mine = /^(MUN_.*|CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_SESSION|SSE_PORT)|ELECTRON_RUN_AS_NODE)$/;

// a proxy would get mun's own localhost calls
export function env(extra = {}) {
  const out = Object.fromEntries(Object.entries(process.env).filter(([k]) => !mine.test(k)));
  const skip = [out.NO_PROXY || out.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");
  return { ...out, NO_PROXY: skip, no_proxy: skip, ...(win && { NoDefaultCurrentDirectoryInExePath: "1" }), ...extra };
}

export function run(id, args, { cwd = place(), extra } = {}) {
  const bin = find(id);
  if (!bin) throw trouble(id, "missing");
  const child = spawn(bin, args, { cwd, env: env(extra), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => {});
  child.tail = "";
  child.stderr.on("data", (d) => (child.tail = (child.tail + d).slice(-2000)));
  return child;
}

export function kill(child) {
  if (child.exitCode !== null || child.signalCode) return;
  if (win) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
  else child.kill("SIGKILL");
}

export function capture(id, args, { input = "", ms = 120000, signal, ...opts } = {}) {
  return new Promise((done, fail) => {
    const child = run(id, args, opts);
    let out = "";
    const stop = () => kill(child);
    const timer = setTimeout(stop, ms);
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (d) => (out += d));
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      done({ code, out, tail: child.tail });
    });
    child.stdin.end(input);
  });
}

export function lines(stream, fn) {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (d) => {
    const parts = (buf + d).split("\n");
    buf = parts.pop();
    for (const p of parts) {
      let m;
      try {
        m = JSON.parse(p);
      } catch {
        continue;
      }
      fn(m);
    }
  });
}

export function place() {
  const dir = path.join(store.home, "clis");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// the apps stay out of the agent's folder so mun reads its notes file for them
export function notes(id, folder) {
  for (const name of apps[id].notes) {
    const spot = resolve(folder, name);
    const stat = spot.inside && fs.lstatSync(spot.full, { throwIfNoEntry: false });
    if (stat && stat.isFile() && stat.size < 60000) return `${name} in your folder says:\n\n${fs.readFileSync(spot.full, "utf8")}`;
  }
  return "";
}

// status
export function trouble(id, status, extra = "") {
  const { name, bin } = apps[id];
  const [line, fix] = {
    missing: [`${name} isn't on this computer.`, "Install it, then press Check Again on the API Keys page."],
    signedout: [`${name} isn't signed in.`, `Run \`${bin}\` in a terminal and sign in there. Then send the message again.`],
    old: [`This ${name} is too old for mun.`, "Update it, then send the message again."],
    tools: [`${name} has tools mun can't hold to your asks, so mun stopped it.`, extra],
    closed: [`${name} closed before it finished.`, extra],
    limit: [`Your ${name} usage limit is reached.`, extra],
    failed: [extra || `${name} had a problem.`, ""],
  }[status];
  return Object.assign(new Error(line), { app: id, fix, state: status });
}

export function checker(id, fn) {
  checks.set(id, fn);
}

export const list = () => state;
export const plan = (id) => state[id].plan !== false;

export function mark(id, patch) {
  Object.assign(state[id], patch);
  send({ op: "clis", clis: state });
}

async function look(id) {
  if (!find(id)) return { status: "missing" };
  try {
    return { status: "ready", ...(await checks.get(id)()) };
  } catch (err) {
    return { status: ["old", "signedout", "missing"].includes(err.state) ? err.state : "failed", error: err.message };
  }
}

export function check() {
  checking ||= Promise.all(Object.keys(apps).map(async (id) => {
    state[id] = await look(id);
  })).then(() => {
    checking = null;
    send({ op: "clis", clis: state });
    return state;
  });
  return checking;
}
