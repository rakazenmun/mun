import path from "node:path";
import * as store from "../store.js";
import * as agents from "../agent.js";
import { roots } from "../roots.js";
import { placeOf, where } from "./where.js";
import { answer } from "../../web/shell/text.js";

const KEEP = 2e6;
const FULL = 4e5;
const MOST = 8;
const win = process.platform === "win32";
const all = new Map();
const opening = new Map();
let pty = null;

const load = () => (pty ||= import("node-pty").then((m) => (atExit(), m)).catch((err) => {
  pty = null;
  if (err.code === "ERR_MODULE_NOT_FOUND") throw new Error("A part of the terminal is missing. Run npm install in mun's folder, then start mun again.");
  throw new Error(`Terminals don't work on this computer. ${err.message.split("\n")[0]}`);
}));

const agentOf = (id) => {
  const a = agents.get(id)?.data;
  if (!a) throw new Error("That agent is gone.");
  return a;
};
const size = (n, low, high, usual) => Math.min(high, Math.max(low, Math.round(Number(n)) || usual));
const mine = (id) => [...all.values()].filter((t) => t.agentId === id);
const show = (t) => ({ id: t.id, name: t.name, folder: t.folder, place: t.place });

export function list(id) {
  const a = agentOf(id);
  return { agent: a.name, terms: mine(id).map(show), place: placeOf(a), folders: roots(a).map((r) => r.name) };
}

function find(id, tid) {
  const t = all.get(tid);
  if (!t || t.agentId !== id) throw Object.assign(new Error("That terminal is closed."), { gone: true });
  return t;
}

export async function open(id, { cols, rows, folder } = {}) {
  const a = agentOf(id);
  const waits = opening.get(id) || 0;
  if (mine(id).length + waits >= MOST) throw new Error(`${a.name} has ${MOST} terminals open. Close one first.`);
  opening.set(id, waits + 1);
  let at;
  try {
    const root = roots(a).find((r) => r.name === folder) || roots(a)[0];
    const tid = store.newId();
    const { spawn } = await load();
    at = await where(a, root, tid);
    agentOf(id);
    const box = { cols: size(cols, 2, 500, 80), rows: size(rows, 1, 300, 24) };
    const child = spawn(at.file, at.args, { name: "xterm-256color", ...box, cwd: at.cwd, env: at.env });
    const t = { ...box, id: tid, agentId: id, child, name: at.leave ? "box" : path.basename(at.file).replace(/\.exe$/i, ""), folder: root.name, place: at.leave ? "box" : "own", leave: at.leave, done: at.done, parts: [], kept: 0, fresh: "", modes: new Map(), views: new Set(), at: Date.now(), typed: 0 };
    all.set(tid, t);
    child.onData((text) => heard(t, text));
    child.onExit(({ exitCode, signal }) => ended(t, !exitCode && !signal));
    return show(t);
  } catch (err) {
    at?.done?.();
    throw err;
  } finally {
    opening.set(id, opening.get(id) - 1);
  }
}

// output
const tell = (t, x) => t.views.forEach((v) => v.send(x));
const behind = (t) => [...t.views].filter((v) => v.sent - v.seen > FULL);

export function modesIn(text, modes) {
  for (const [, nums, on] of text.matchAll(/\x1b\[\?([\d;]{1,40})([hl])/g)) for (const n of nums.split(";")) modes.set(n, on);
}

function keep(t, text) {
  t.parts.push(text);
  t.kept += text.length;
  while (t.kept > KEEP && t.parts.length > 1) {
    const old = t.parts.shift();
    t.kept -= old.length;
    t.cut = true;
    modesIn(old, t.modes);
  }
}

function past(t) {
  const text = t.parts.join("");
  if (!t.cut) return text;
  const from = text.indexOf("\n") + 1;
  const modes = new Map(t.modes);
  modesIn(text.slice(0, from), modes);
  return `${[...modes].map(([n, on]) => `\x1b[?${n}${on}`).join("")}${text.slice(from)}`;
}

// thousands of small pieces a second would each cost a line and a redraw
function flush(t) {
  clearTimeout(t.soon);
  t.soon = null;
  if (!t.fresh) return;
  for (const v of t.views) v.sent += t.fresh.length;
  tell(t, { out: t.fresh });
  t.fresh = "";
}

function heard(t, text) {
  keep(t, text);
  t.fresh += text;
  if (t.fresh.length > 60000) flush(t);
  else t.soon ||= setTimeout(flush, 4, t);
  named(t);
  if (!t.held && behind(t).length) {
    t.child.pause();
    t.held = setTimeout(() => {
      for (const v of behind(t)) t.views.delete(v), v.end();
      go(t);
    }, 5000);
  }
}

function go(t) {
  if (!t.held || behind(t).length) return;
  clearTimeout(t.held);
  t.held = null;
  t.child.resume();
}

function named(t) {
  if (win || t.place === "box" || t.naming) return;
  t.naming = setTimeout(() => {
    t.naming = null;
    if (!all.has(t.id) || t.over) return;
    const name = path.basename(t.child.process || "").slice(0, 40);
    if (name && name !== t.name) tell(t, { name: (t.name = name) });
  }, 300);
}

function ended(t, well) {
  t.over = true;
  flush(t);
  t.done?.();
  clearTimeout(t.held);
  const meant = t.closed || well || (Date.now() - t.typed < 2000 && Date.now() - t.at > 1500);
  if (meant) all.delete(t.id);
  t.end = { end: true, stays: !meant };
  tell(t, t.end);
}

export function watch(id, tid, view) {
  const t = find(id, tid);
  flush(t);
  Object.assign(view, { id: store.newId(), sent: 0, seen: 0 });
  t.views.add(view);
  view.send({ view: view.id, past: past(t), fresh: !t.seen, cols: t.cols, rows: t.rows });
  t.seen = true;
  if (t.end) view.send(t.end);
  return () => (t.views.delete(view), go(t));
}

export function saw(id, tid, { view, n }) {
  const t = find(id, tid);
  const v = [...t.views].find((v) => v.id === view);
  if (v) v.seen = Math.min(v.sent, Math.max(v.seen, Number(n) || 0));
  go(t);
}

// input
export function type(id, tid, text, view) {
  const t = find(id, tid);
  if (t.over) return;
  // every window with it open answers a program's question, and the second answer got typed into the shell
  if (!answer.test(text)) t.front = view;
  else if (view && ([...t.views].find((v) => v.id === t.front) || [...t.views][0])?.id !== view) return;
  t.typed = Date.now();
  t.child.write(String(text ?? ""));
}

export function resize(id, tid, { cols, rows, redraw }) {
  const t = find(id, tid);
  if (t.over) return;
  Object.assign(t, { cols: size(cols, 2, 500, t.cols), rows: size(rows, 1, 300, t.rows) });
  if (redraw && t.rows > 1) t.child.resize(t.cols, t.rows - 1);
  t.child.resize(t.cols, t.rows);
  tell(t, { cols: t.cols, rows: t.rows });
}

// close
function kill(t, now) {
  if (t.over) return;
  t.closed = true;
  try {
    win ? t.child.kill() : t.child.kill(now ? "SIGKILL" : "SIGHUP");
  } catch {}
  if (now) return;
  t.leave?.();
  if (!win) setTimeout(() => kill(t, true), 3000).unref();
}

export function close(id, tid) {
  const t = find(id, tid);
  kill(t);
  all.delete(tid);
}

export const closeAll = (id) => mine(id).forEach((t) => close(id, t.id));

function atExit() {
  process.setMaxListeners(process.getMaxListeners() + 1);
  process.on("exit", () => all.forEach((t) => kill(t)));
}
