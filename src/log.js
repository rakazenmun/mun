import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bare, unsaid } from "./hide.js";
import { facts, names } from "./errors.js";
import { check, print } from "./procs.js";
import { lose, move } from "./files.js";

const here = new URL("..", import.meta.url);
const root = fileURLToPath(here);
const roots = [here.href, root.replaceAll("\\", "/")];
const home = process.env.MUN_HOME || path.join(os.homedir(), ".mun");
const file = path.join(home, "log.txt");
const mark = path.join(home, "running.json");
const MAX = 200000;
const line = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)Z (start|end|box|local|refused|error) (.+)$/;

let clean = bare;
let last = { text: "", at: 0 };
let crashed = false;

export const cleanWith = (fn) => (clean = fn);

// log
export function log(kind, text) {
  try {
    const say = clean(text).replace(/[\p{C}\s]+/gu, " ").replaceAll("`", "'").trim().slice(0, 700);
    if (say === last.text && Date.now() - last.at < 60000) return;
    last = { text: say, at: Date.now() };
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX) fs.writeFileSync(file, fs.readFileSync(file, "utf8").slice(-MAX / 2).replace(/^.*\n/, ""), { mode: 0o600 });
    fs.appendFileSync(file, `${new Date().toISOString().slice(0, 19)}Z ${kind} ${say}\n`, { mode: 0o600 });
  } catch {}
}

export function lines() {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").map((l) => line.exec(l)).filter(Boolean).map(([, at, kind, text]) => ({ at: at.replace("T", " "), kind, text: clean(text) }));
}

// errors
function places(stack) {
  return String(stack || "").split("\n").flatMap((l) => {
    const at = l.replaceAll("\\", "/");
    const base = roots.find((r) => at.includes(r));
    const own = base && /^[\w.@/+-]+:\d+(?::\d+)?/.exec(at.slice(at.indexOf(base) + base.length));
    if (own) return [own[0]];
    if (/\/plugins\/[\w-]+\//.test(at)) return ["a plugin"];
    const page = /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/((?:[\w-]+\/)*[\w-]+\.js)(:\d+(?::\d+)?)/.exec(at);
    return page && fs.existsSync(path.join(root, "web", page[1])) ? [`web/${page[1]}${page[2]}`] : [];
  }).slice(0, 5);
}

function inCode(word, at) {
  const from = path.join(root, at?.split(":")[0] || "");
  return !!at?.includes(":") && fs.readFileSync(from, "utf8").includes(`.${word}`);
}

function said(text, at) {
  const read = /^Cannot (read|set) properties of (undefined|null)(?: \((?:reading|setting) '([\w$]{1,40})'\))?$/.exec(text);
  if (read) return `cannot ${read[1]} ${inCode(read[3], at) ? `'${read[3]}'` : "something"} of ${read[2]}`;
  const own = /^([\w$.]{1,60}) is not (a function|defined|iterable|a constructor)$/.exec(text);
  if (own && at) return text;
  return /^(Maximum call stack size exceeded|Invalid array length|Invalid string length|Invalid time value|Assignment to constant variable\.|fetch failed|terminated|Invalid URL)$/.test(text) ? text : "";
}

export function tell(err) {
  const at = places(err?.stack);
  const name = /^[A-Z]\w{1,40}$/.test(err?.name) ? err.name : "Error";
  const code = [err?.code, err?.cause?.code].find((c) => /^[A-Z][A-Z0-9_]{2,40}$/.test(c)) || "";
  const call = /^[a-z]+/.exec(err?.syscall || "")?.[0] || "";
  const own = err?.path && path.dirname(String(err.path)) === home && /^[\w-]+\.\w+$/.test(path.basename(err.path)) ? path.basename(err.path) : "";
  const all = [name, code, call, own, said(String(err?.message), at[0])].filter(Boolean).join(" ");
  return at.length ? `${all}, at ${at.join(" < ")}` : all;
}

export const oops = (what, err) => log("error", `${what}: ${tell(err)}`);

export const refused = (what, err) => log(err.name === "Error" && !err.code ? "refused" : "error", `${what}: ${tell(err)}`);

export function oopsModel(err, key, model, chat) {
  const who = names[key.provider] || (key.app ? "Added agent" : key.provider === "custom" ? "Custom server" : "Plugin model");
  const f = facts(err);
  const pick = names[key.provider] && key.provider !== "lmstudio" && !/^ft:/.test(model) ? model : "";
  log("error", [`Model: ${who}`, pick, f.status, unsaid(clean(f.kind), chat), f.status ? "" : tell(err), unsaid(clean(f.text), chat)].filter(Boolean).join(" · "));
}

// runs
let sure = {};

const host = os.hostname();
const BEAT = 60000;
const beatAt = () => fs.statSync(mark, { throwIfNoEntry: false })?.mtimeMs || 0;

// a mac gets another name on another wi-fi
const kit = `${os.cpus()[0]?.model} ${os.totalmem()} ${os.release()}`;
const elsewhere = (x) => !!x.host && x.host !== host && x.kit !== kit;
// a home folder on a network can be open on another computer, and its pids mean nothing here
const far = (x) => elsewhere(x) && Math.abs(Date.now() - beatAt()) < BEAT * 3;

function alive({ pid, at, print: was }) {
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err.code !== "EPERM") return false;
  }
  const who = `${pid} ${at}`;
  if (sure.was !== who || Date.now() - sure.at > 60000) {
    // powershell can take longer than mun waits for it, and then a second mun opened next to this one
    if (!(check(pid, at, was) ?? Date.now() - beatAt() < BEAT * 3)) return false;
    sure = { was: who, at: Date.now() };
  }
  return true;
}

export function holder() {
  try {
    const x = JSON.parse(fs.readFileSync(mark, "utf8"));
    return alive(x) ? x : far(x) ? { ...x, away: x.host } : null;
  } catch {
    return null;
  }
}

let me = null;

// half written it looked like no mun was open, and a second one opened next to this one
function save(x) {
  const tmp = `${mark}.${process.pid}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(x), { mode: 0o600 });
    move(tmp, mark);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
  }
}

export function door(x) {
  if (!me) return;
  Object.assign(me, x);
  save(me);
}

// another mun that took this folder while this computer slept would lose what it saved to this one's old copy
function beat() {
  let x = null;
  try {
    x = JSON.parse(fs.readFileSync(mark, "utf8"));
  } catch {}
  const other = !x || x.pid !== process.pid || elsewhere(x);
  if (x && other && (elsewhere(x) ? far(x) : alive(x))) return lose();
  if (other) return save(me);
  try {
    fs.utimesSync(mark, new Date(), new Date());
  } catch {}
}

export function opened(what, app, term) {
  if (!me) take(app, term);
  if (what) log("start", what);
}

function take(app, term) {
  me = { pid: process.pid, at: Date.now() - process.uptime() * 1000, print: print(process.pid), host, kit, app, ...(term && { term }) };
  let left = null;
  try {
    left = JSON.parse(fs.readFileSync(mark, "utf8"));
  } catch {}
  if (left && !alive(left)) {
    crashed = !!(left.app || left.fatal);
    log("end", left.fatal ? "mun crashed" : "mun closed without shutting down");
  }
  save(me);
  setInterval(beat, Number(process.env.MUN_BEAT_MS) || BEAT).unref();
  process.on("uncaughtExceptionMonitor", (err) => {
    oops("Crash", err);
    save({ ...me, fatal: true });
  });
  process.on("exit", closed);
}

export function closed(code) {
  try {
    if (code || JSON.parse(fs.readFileSync(mark, "utf8")).pid !== process.pid) return;
    log("end", "mun closed");
    fs.rmSync(mark);
  } catch {}
}

// what's saved on the way out has to be done before the next mun may open
export function leave(code) {
  process.off("exit", closed);
  process.on("exit", () => closed(0));
  process.exit(code);
}

export const sudden = () => crashed;
export const crash = () => (crashed = true);
export const forget = () => (crashed = false);
