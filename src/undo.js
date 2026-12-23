import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { agentDir, newId } from "./store.js";
import { send } from "./bus.js";
import { diff } from "./diff.js";

export const KEEP = 200;
export const BIG = 10e6;
export const MANY = 2000;

function where(id) {
  const dir = path.join(agentDir(id), "undo");
  fs.mkdirSync(path.join(dir, "blobs"), { recursive: true });
  return dir;
}

export function list(id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(where(id), "changes.json"), "utf8"));
  } catch {
    return [];
  }
}

function save(id, changes) {
  const file = path.join(where(id), "changes.json");
  fs.writeFileSync(file + ".tmp", JSON.stringify(changes), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}

function look(full, id) {
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isDirectory()) return "dir";
  if (!stat.isFile() || stat.size > BIG) return "big";
  const data = fs.readFileSync(full);
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  if (id) {
    const blob = path.join(where(id), "blobs", sha);
    if (!fs.existsSync(blob)) {
      fs.writeFileSync(blob + ".tmp", data, { mode: 0o600 });
      fs.renameSync(blob + ".tmp", blob);
    }
  }
  return sha;
}

function add(id, change) {
  if (!change.files.length) return;
  const all = [...list(id), { id: newId(), at: Date.now(), ...change }];
  const gone = all.splice(0, Math.max(0, all.length - KEEP));
  save(id, all);
  if (gone.length) {
    const used = new Set(all.flatMap((c) => c.files.flatMap((f) => [f.before, f.after])));
    const blobs = path.join(where(id), "blobs");
    for (const b of fs.readdirSync(blobs)) if (!used.has(b)) fs.rmSync(path.join(blobs, b));
  }
  send({ op: "changes", agentId: id });
}

export function track(agent, tool, label, full, show) {
  const before = look(full, agent.id);
  return () => {
    const after = look(full, agent.id);
    add(agent.id, { tool, label, files: before === after ? [] : [{ path: full, show, before, after }] });
  };
}

function scan(folder) {
  const out = [];
  const walk = (dir) => {
    for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
      if (it.name === "node_modules" || it.name === ".git") continue;
      if (out.length >= MANY) return;
      const full = path.join(dir, it.name);
      out.push(full);
      if (it.isDirectory()) walk(full);
    }
  };
  walk(folder);
  return out;
}

export function watch(agent) {
  const folder = agent.folder;
  const first = scan(folder);
  const before = new Map(first.map((f) => [f, look(f, agent.id)]));
  return (label) => {
    const files = [];
    const now = scan(folder);
    for (const f of new Set([...first, ...now])) {
      const was = before.get(f) ?? null;
      let is = look(f);
      if (was !== is && is && is.length === 64) is = look(f, agent.id);
      if (was !== is && !(was === "big" && is === "big")) files.push({ path: f, show: path.relative(folder, f), before: was, after: is });
    }
    add(agent.id, { tool: "run_command", label, files, over: first.length >= MANY || now.length >= MANY });
  };
}

function blob(id, sha, full) {
  if (!sha || sha === "dir") return "";
  const file = path.join(where(id), "blobs", sha);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  if (look(full) === sha) return fs.readFileSync(full);
  return null;
}

export function lines(id, changeId, n) {
  const c = list(id).find((c) => c.id === changeId);
  if (!c) throw new Error("That change is gone.");
  const f = c.files[n];
  if (!f) throw new Error("That file isn't in this change.");
  if (f.before === "dir" || f.after === "dir") return { note: "This is a folder." };
  if (f.before === "big" || f.after === "big") return { note: "This file is over 10 MB, so mun didn't keep a copy." };
  const a = blob(id, f.before, f.path);
  const b = blob(id, f.after, f.path);
  if (a === null || b === null) return { note: "mun didn't keep a copy of this version. Changes made from now on show their lines." };
  return text(a, b);
}

export function text(a, b) {
  if (a.includes(0) || b.includes(0)) return { note: "This isn't a text file." };
  const out = diff(a.toString("utf8"), b.toString("utf8"));
  if (!out) return { note: "This file is too big to compare line by line." };
  return { lines: out };
}

export function straight(p) {
  if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  let dir = path.dirname(p);
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return fs.realpathSync(dir) === dir;
}

function undoOne(id, c) {
  for (const f of c.files) {
    if (!straight(f.path)) throw new Error(`${f.show} is behind a link now, so mun left it alone. Nothing from this change was undone.`);
    if (look(f.path) !== f.after) throw new Error(`${f.show} changed since then, so mun left it alone. Nothing from this change was undone.`);
  }
  const skipped = [];
  const order = [...c.files].sort((a, b) => a.path.length - b.path.length);
  for (const f of order.filter((f) => f.before === "dir")) fs.mkdirSync(f.path, { recursive: true });
  for (const f of order) {
    if (f.before === "big") skipped.push(f.show);
    else if (f.before && f.before !== "dir") {
      fs.mkdirSync(path.dirname(f.path), { recursive: true });
      if (!straight(f.path)) throw new Error(`${f.show} is behind a link now, so mun stopped.`);
      // the kept copy is private to you so putting it back as is made scripts stop running
      const mode = f.mode ?? fs.lstatSync(f.path, { throwIfNoEntry: false })?.mode ?? 0o644;
      fs.rmSync(f.path, { force: true });
      fs.copyFileSync(path.join(where(id), "blobs", f.before), f.path, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(f.path, mode);
    } else if (f.before === null && f.after !== "dir") fs.rmSync(f.path, { force: true });
  }
  for (const f of order.reverse().filter((f) => f.before === null && f.after === "dir")) {
    try {
      fs.rmdirSync(f.path);
    } catch {
      skipped.push(f.show);
    }
  }
  c.undone = Date.now();
  return skipped;
}

// landing
const half = (p) => `${p}.mun-new`;

export function land(id, race, label, items) {
  const files = items.map((x) => {
    const before = look(x.path, id);
    const was = before && before !== "dir" ? { mode: fs.lstatSync(x.path).mode } : {};
    return { path: x.path, show: x.show, before, after: !x.from ? null : x.dir ? "dir" : look(x.from, id), ...was };
  });
  const change = { id: newId(), at: Date.now(), tool: "race", race, label, files };
  add(id, change);
  const short = (a, b) => a.path.length - b.path.length;
  try {
    for (const x of items) if (!x.dir && !x.from) fs.rmSync(x.path, { force: true });
    for (const x of items.filter((x) => x.dir && x.from).sort(short)) fs.mkdirSync(x.path, { recursive: true });
    for (const x of items.filter((x) => !x.dir && x.from)) {
      fs.mkdirSync(path.dirname(x.path), { recursive: true });
      fs.copyFileSync(x.from, half(x.path));
      fs.renameSync(half(x.path), x.path);
    }
    for (const x of items.filter((x) => x.dir && !x.from).sort(short).reverse()) if (!fs.readdirSync(x.path).length) fs.rmdirSync(x.path);
  } catch (err) {
    revert(id, change.id);
    throw err;
  }
  const all = list(id);
  const mine = all.find((c) => c.id === change.id);
  mine.files = mine.files.filter((f) => f.before !== "dir" || !fs.existsSync(f.path));
  save(id, all);
  send({ op: "changes", agentId: id });
  return mine;
}

export function revert(id, changeId) {
  const all = list(id);
  const c = all.find((c) => c.id === changeId);
  if (!c) return;
  for (const f of c.files) fs.rmSync(half(f.path), { force: true });
  undoOne(id, { files: c.files.filter((f) => look(f.path) === f.after) });
  save(id, all.filter((x) => x !== c));
  send({ op: "changes", agentId: id });
}

export function undo(id, changeId, back) {
  const all = list(id);
  const at = all.findIndex((c) => c.id === changeId);
  if (at < 0) throw new Error("That change is gone.");
  if (all[at].undone) throw new Error("That change is already undone.");
  const later = all.slice(at + 1).filter((c) => !c.undone);
  if (!back) {
    const paths = new Set(all[at].files.map((f) => f.path));
    const hit = later.flatMap((c) => c.files).find((f) => paths.has(f.path));
    if (hit) throw new Error(`A later change touched ${hit.show}. Use Roll Back to Here to undo both.`);
  }
  const todo = back ? [...later.reverse(), all[at]] : [all[at]];
  const skipped = [];
  let done = 0;
  try {
    for (const c of todo) {
      skipped.push(...undoOne(id, c));
      done++;
    }
  } catch (err) {
    throw new Error(done ? `Undid ${done} change${done === 1 ? "" : "s"}, then stopped. ${err.message.replace(" Nothing from this change was undone.", "")}` : err.message);
  } finally {
    save(id, all);
    send({ op: "changes", agentId: id });
    send({ op: "files", agentId: id });
  }
  return { done, skipped };
}
