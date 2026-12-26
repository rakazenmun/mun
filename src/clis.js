import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import spawn from "cross-spawn";
import * as store from "./store.js";
import { send } from "./bus.js";
import { roots } from "./roots.js";

const win = process.platform === "win32";

export const apps = {
  claudecode: { name: "Claude Code", bin: "claude", home: "CLAUDE_CONFIG_DIR", main: ".claude", login: "auth login" },
  codex: { name: "Codex", bin: "codex", home: "CODEX_HOME", main: ".codex", login: "login" },
};

const state = {};
const checks = new Map();
let checking = null;

// find
function spots(from) {
  const home = os.homedir();
  const more = win ? [path.join(home, ".local", "bin"), process.env.APPDATA && path.join(process.env.APPDATA, "npm")] : [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), path.join(home, ".npm-global", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...String(from || "").split(path.delimiter), ...more].filter(Boolean);
}

export function where(bin, from = process.env.PATH) {
  const set = process.env[`MUN_${bin.toUpperCase()}_BIN`];
  if (set !== undefined) return set;
  const ends = !win || /\.(exe|cmd|bat|com)$/i.test(bin) ? [""] : [".exe", ".cmd", ".bat", ".com"];
  for (const dir of spots(from)) for (const ext of ends) {
    const file = path.join(dir, bin + ext);
    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return "";
}

const kinds = new Map();

// a removed account's program can still be closing
function kind(id) {
  const p = store.getKey(id)?.provider;
  if (p) kinds.set(id, p);
  return apps[p || kinds.get(id)];
}

export const find = (id) => where(kind(id).bin);

const mine = /^(MUN_.*|CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_SESSION|SSE_PORT)|ELECTRON_RUN_AS_NODE)$/;

// a proxy would get mun's own localhost calls
export function env(extra = {}) {
  const out = Object.fromEntries(Object.entries(process.env).filter(([k]) => !mine.test(k)));
  const skip = [out.NO_PROXY || out.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");
  return { ...out, NO_PROXY: skip, no_proxy: skip, ...(win && { NoDefaultCurrentDirectoryInExePath: "1" }), ...extra };
}

// accounts
const logins = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)|OPENAI_API_KEY|CODEX_API_KEY|CODEX_ACCESS_TOKEN)$/i;

// a login set for the whole computer would win over the one in the account's folder
function side(id, extra) {
  const all = env(extra);
  const dir = store.getKey(id)?.dir;
  if (!dir) return all;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { ...Object.fromEntries(Object.entries(all).filter(([k]) => !logins.test(k))), [kind(id).home]: dir };
}

export function login(id) {
  const { bin, home, login } = kind(id);
  const dir = store.getKey(id)?.dir;
  if (!dir) return "";
  return win ? `cmd /c "set ${home}=${dir}&& ${bin} ${login}"` : `${home}='${dir.replaceAll("'", "'\\''")}' ${bin} ${login}`;
}

const real = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};

export function account({ provider, name, dir }) {
  const app = apps[provider];
  if (!app) throw new Error("Pick an app.");
  name = String(name || "").trim();
  if (!name) throw new Error("Give the account a name.");
  const label = `${app.name} ${name}`;
  const all = store.listKeys();
  if (all.some((k) => k.label.toLowerCase() === label.toLowerCase())) throw new Error(`There's already a ${label}.`);
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "2";
  const want = (String(dir || "").trim() || `~/${app.main}-${slug}`).replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(want)) throw new Error("Pick a full folder path, like ~/.claude-work.");
  const to = real(want);
  if (/["%\r\n]/.test(to)) throw new Error("That folder's name won't work in a terminal. Pick another one.");
  const same = (x) => store.under(x, to) && store.under(to, x);
  const main = real(process.env[app.home] || path.join(os.homedir(), app.main));
  if (same(main)) throw new Error(`Your first ${app.name} account is in that folder. Pick another one.`);
  if (all.some((k) => k.dir && same(real(k.dir)))) throw new Error("Another account is in that folder. Pick another one.");
  if ([store.home, ...store.listAgents().flatMap(roots).map((r) => r.folder)].map(real).some((x) => (store.under(x, to) && !store.under(x, main)) || store.under(to, x))) throw new Error("An agent could read the sign-in there. Pick a folder away from mun's and your agents' folders.");
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  return store.addAccount({ provider, label, dir: to });
}

export function run(id, args, { cwd = place(), extra } = {}) {
  const bin = find(id);
  if (!bin) throw trouble(id, "missing");
  const child = spawn(bin, args, { cwd, env: side(id, extra), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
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
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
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

// status
export function trouble(id, status, extra = "") {
  const { bin } = kind(id);
  const name = store.getKey(id)?.label || kind(id).name;
  const [line, fix] = {
    missing: [`${kind(id).name} isn't on this computer.`, "Install it, then press Check Again on the API Keys page."],
    signedout: [`${name} isn't signed in.`, `Run \`${login(id) || bin}\` in a terminal and sign in there. Then send the message again.`],
    old: [`This ${kind(id).name} is too old for mun.`, "Update it, then send the message again."],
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

const ids = () => store.listKeys().filter((k) => k.app).map((k) => k.id);
const of = (id) => (state[id] ||= { status: "unknown" });
export const list = () => Object.fromEntries(ids().map((id) => [id, of(id)]));
export const plan = (id) => of(id).plan !== false;

const tell = () => send({ op: "clis", clis: list() });

export function mark(id, patch) {
  Object.assign(of(id), patch);
  tell();
}

export async function ready(id) {
  if (of(id).status === "unknown") await check();
  return of(id).status === "ready" && plan(id);
}

async function look(id) {
  const run = login(id);
  if (!find(id)) return { status: "missing" };
  try {
    return { status: "ready", ...(await checks.get(store.getKey(id).provider)(id)) };
  } catch (err) {
    return { ...(run && { run }), status: ["old", "signedout", "missing"].includes(err.state) ? err.state : "failed", error: err.message };
  }
}

export async function checkOne(id) {
  state[id] = await look(id);
  tell();
}

export function check() {
  checking ||= Promise.all(ids().map(async (id) => {
    state[id] = await look(id);
  })).then(() => {
    checking = null;
    tell();
    return list();
  });
  return checking;
}
