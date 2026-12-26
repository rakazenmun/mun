import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { agentDir, newId, read, mine, move, within } from "./store.js";
import { send } from "./bus.js";
import { diff } from "./diff.js";
import { into } from "./into.js";
import { undone } from "./seen.js";
import { roots, showOf } from "./roots.js";

export const KEEP = 200;
export const BIG = 10e6;
export const MANY = 2000;
export const SPACE = 500e6;

function where(id) {
  const dir = path.join(agentDir(id), "undo");
  fs.mkdirSync(path.join(dir, "blobs"), { recursive: true });
  return dir;
}

export function list(id) {
  return read(path.join(where(id), "changes.json"), []);
}

function save(id, changes) {
  const file = path.join(where(id), "changes.json");
  fs.writeFileSync(file + ".tmp", JSON.stringify(changes), { mode: 0o600 });
  move(file + ".tmp", file);
}

const seen = new Map();
const same = (a, b) => ["size", "mtimeMs", "ctimeMs", "ino"].every((k) => a[k] === b[k]);

// a file mun can't read or that vanished mid look made every command fail
function look(full, id) {
  try {
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isDirectory()) return "dir";
    if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(full)}`;
    if (!stat.isFile() || stat.size > BIG) return "big";
    const old = seen.get(full);
    // a file changed in the same moment it was read can keep its time and size
    if (old && same(old.stat, stat) && stat.mtimeMs < old.at - 2500 && (!id || fs.existsSync(path.join(where(id), "blobs", old.sha)))) return old.sha;
    const data = fs.readFileSync(full);
    const sha = crypto.createHash("sha256").update(data).digest("hex");
    seen.delete(full);
    seen.set(full, { stat, sha, at: Date.now() });
    if (seen.size > 30000) seen.delete(seen.keys().next().value);
    if (id) {
      const blob = path.join(where(id), "blobs", sha);
      if (!fs.existsSync(blob)) {
        fs.writeFileSync(blob + ".tmp", data, { mode: 0o600 });
        move(blob + ".tmp", blob);
      }
    }
    return sha;
  } catch (err) {
    if (/^(ENOENT|ENOTDIR)$/.test(err.code)) return null;
    if (/^(EACCES|EPERM|EBUSY)$/.test(err.code)) return "big";
    throw err;
  }
}

export function mark(full) {
  const sha = look(full);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  return [sha, stat?.mode & 0o111, sha === "big" && [stat?.size, stat?.mtimeMs, stat?.ctimeMs]];
}

const current = new Map();

function stamp(all, files) {
  for (const { path: p } of files.filter((f) => f.after === "big")) {
    const time = fs.lstatSync(p, { throwIfNoEntry: false })?.mtimeMs;
    for (const f of all.flatMap((c) => c.files)) if (f.path === p && f.after === "big") f.time = time;
  }
}

function add(id, change, now) {
  if (now) current.set(id, new Set(now));
  if (!change.files.length) return;
  const one = { id: newId(), at: Date.now(), ...change };
  const all = [...list(id), one];
  stamp(all, change.files);
  all.splice(0, Math.max(0, all.length - KEEP));
  clean(id, all, current.get(id) || new Set());
  save(id, all);
  send({ op: "changes", agentId: id });
  return one.id;
}

// a log that every command adds to was kept whole 200 times over
function clean(id, all, now) {
  const dir = path.join(where(id), "blobs");
  const sizes = new Map(fs.readdirSync(dir).map((b) => [b, fs.statSync(path.join(dir, b)).size]));
  let left = [...sizes.values()].reduce((a, b) => a + b, 0);
  const uses = new Map();
  const count = (c, by) => c.files.forEach((f) => [f.before, f.after].forEach((b) => uses.set(b, (uses.get(b) || 0) + by)));
  const drop = (b) => {
    if (uses.get(b) || !sizes.has(b)) return;
    fs.rmSync(path.join(dir, b), { force: true });
    left -= sizes.get(b);
    sizes.delete(b);
  };
  for (const c of all) count(c, 1);
  for (const b of [...sizes.keys()]) if (!now.has(b)) drop(b);
  while (left > SPACE && all.length > 1) {
    const c = all.shift();
    count(c, -1);
    for (const f of c.files) [f.before, f.after].forEach(drop);
  }
}

const modeOf = (stat, after) => ((stat?.isFile() && after?.length !== 64) || (stat?.isDirectory() && after !== "dir") ? { mode: stat.mode } : {});
const turned = (a, b) => !!a && !!b && ((a.isFile() && b.isFile()) || (a.isDirectory() && b.isDirectory())) && ((a.mode ^ b.mode) & 0o777) !== 0;

function peek(full) {
  try {
    return fs.lstatSync(full, { throwIfNoEntry: false });
  } catch {}
}

export const track = (agent, tool, label, full, show) => trackAll(agent, tool, label, [{ full, show }]);

export function trackAll(agent, tool, label, spots) {
  const was = spots.map(({ full, show }) => ({ full, show, before: look(full, agent.id), stat: fs.lstatSync(full, { throwIfNoEntry: false }) }));
  return () => {
    const files = was.map(({ full, show, before, stat }) => {
      const after = look(full, agent.id);
      return { path: full, show, before, after, ...modeOf(stat, after) };
    });
    return add(agent.id, { tool, label, files: files.filter((f) => f.before !== f.after) });
  };
}

function scan(folder) {
  const out = [];
  const ours = mine(folder);
  const walk = (dir) => {
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const it of items) {
      if (it.name === "node_modules" || it.name === ".git") continue;
      if (out.length >= MANY) return;
      const full = path.join(dir, it.name);
      if (ours(full)) continue;
      out.push(full);
      if (it.isDirectory()) walk(full);
    }
  };
  walk(folder);
  return out;
}

export function watch(agent) {
  const all = roots(agent);
  const lists = () => all.map((r) => scan(r.folder));
  const over = (l) => l.some((x) => x.length >= MANY);
  const old = lists();
  const first = old.flat();
  const stats = new Map(first.map((f) => [f, peek(f)]));
  const before = new Map();
  let size = 0;
  for (const f of first.toSorted((a, b) => (stats.get(a)?.size || 0) - (stats.get(b)?.size || 0))) {
    const s = stats.get(f);
    if (s?.isFile() && s.size <= BIG) size += s.size;
    before.set(f, size > SPACE / 2 && s?.isFile() ? "big" : look(f, agent.id));
  }
  return (label) => {
    const files = [];
    const grown = [];
    const now = lists();
    for (const [f, r] of new Map(all.flatMap((r, i) => [...old[i], ...now[i]].map((f) => [f, r])))) {
      const was = before.get(f) ?? null;
      const had = stats.get(f);
      const stat = peek(f);
      if (was === "big" && same(had || {}, stat || {})) continue;
      let is = look(f);
      if (was !== is && is && is.length === 64) is = look(f, agent.id);
      if (was === "big" && is === "big") grown.push({ path: f, after: is });
      const mode = turned(had, stat) ? { mode: had.mode, now: stat.mode } : modeOf(had, is);
      const shut = is === "big" && was && was !== "big" && (!stat || (stat.isFile() && stat.size <= BIG));
      if (was !== is || turned(had, stat)) files.push({ path: f, show: showOf(r, path.relative(r.folder, f)), before: was, after: shut ? "shut" : is, ...mode });
    }
    if (grown.length) {
      const saved = list(agent.id);
      stamp(saved, grown);
      save(agent.id, saved);
    }
    add(agent.id, { tool: "run_command", label, files, over: over(old) || over(now) }, before.values());
    return files;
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
  if (f.before === f.after || f.after === "shut") return { note: "Only its permissions changed." };
  if (f.before === "dir" || f.after === "dir") return { note: "This is a folder." };
  if (isLink(f.before) || isLink(f.after)) return { note: "This is a link." };
  if (f.before === "big" || f.after === "big") return { note: "This file is too big for mun to keep a copy." };
  const a = blob(id, f.before, f.path);
  const b = blob(id, f.after, f.path);
  if (a === null || b === null) return { note: "mun didn't keep a copy of this version. Changes made from now on show their lines." };
  return { ...text(a, b), path: f.path };
}

function joined(id, at, end = Infinity) {
  const found = new Map();
  for (const f of list(id).filter((c) => c.at >= at && c.at <= end && !c.undone).flatMap((c) => c.files)) {
    const old = found.get(f.path);
    if (old) Object.assign(old, { after: f.after, mode: old.mode ?? f.mode, now: f.now ?? old.now });
    else found.set(f.path, { ...f });
  }
  return [...found.values()].filter((f) => (f.before !== f.after || (f.now && (f.mode ^ f.now) & 0o777)) && f.before !== "dir" && f.after !== "dir");
}

export function rows(id, at, near, end) {
  return joined(id, at, end).map((f) => {
    const both = [f.before, f.after].some((x) => x === "big" || x === "shut" || isLink(x)) ? [null] : [blob(id, f.before, f.path), blob(id, f.after, f.path)];
    const lines = both.includes(null) || both.some((b) => b.includes(0)) ? null : diff(...both.map(String), near);
    return { path: f.show, how: !f.before ? "add" : !f.after ? "gone" : "edit", lines, same: f.before === f.after };
  });
}

export function since(id, at, end) {
  return rows(id, at, 0, end).map(({ lines, same, ...f }) => {
    const count = (t) => lines.filter((l) => l.t === t).length;
    return { ...f, ...(lines && !same && { plus: count("+"), minus: count("-") }) };
  });
}

export function text(a, b) {
  if (a.includes(0) || b.includes(0)) return { note: "This isn't a text file." };
  const out = diff(a.toString("utf8"), b.toString("utf8"));
  if (!out) return { note: "This file is too big to compare line by line." };
  return { lines: out };
}

const isLink = (sha) => !!sha?.startsWith("link:");

export function straight(p, link) {
  let dir = path.dirname(p);
  if (!link && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() && fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return fs.realpathSync(dir) === dir;
}

const short = (a, b) => a.path.length - b.path.length;
const spotOf = (f, full = f.path) => ({ full, show: f.show });
const cut = (f, full) => fs.existsSync(path.dirname(full)) && into(spotOf(f, full), (p) => fs.rmSync(p, { force: true }));

const no = (f, why) => new Error(`${f.show} ${why}, so mun left it alone. Nothing from this change was undone.`);

function sure(f, was) {
  if (!straight(f.path, isLink(was))) throw no(f, "is behind a link now");
  if (look(f.path) !== was || (was === "big" && f.time && peek(f.path).mtimeMs !== f.time)) throw no(f, "changed since then");
}

function unlock(files) {
  const back = [];
  const set = (f, mode) => into(spotOf(f), (p) => fs.chmodSync(p, mode));
  try {
    for (const f of files.filter((f) => f.mode && (f.now || f.after === "shut")).sort(short)) {
      const stat = peek(f.path);
      if (!stat || (f.now && (stat.mode ^ f.now) & 0o777)) throw no(f, "changed since then");
      if (!straight(f.path)) throw no(f, "is behind a link now");
      back.unshift([f, stat.mode]);
      set(f, f.mode);
    }
    for (const f of files) sure(f, f.after === "shut" ? f.before : f.after);
  } catch (err) {
    for (const x of back) set(...x);
    throw err;
  }
}

function undoOne(id, c) {
  unlock(c.files);
  const rest = c.files.filter((f) => f.before !== f.after && f.after !== "shut");
  const skipped = rest.filter((f) => f.before === "big").map((f) => f.show);
  const stuck = new Set();
  const order = rest.filter((f) => f.before !== "big").sort(short);
  const gone = order.filter((f) => f.after && (!f.before || (f.after === "dir") !== (f.before === "dir")));
  for (const f of gone.reverse()) {
    if (f.after !== "dir") cut(f, f.path);
    else try {
      fs.rmdirSync(f.path);
    } catch {
      skipped.push(f.show);
      stuck.add(f);
    }
  }
  for (const f of order.filter((f) => f.before === "dir")) fs.mkdirSync(f.path, { recursive: true });
  for (const f of order.filter((f) => f.before && f.before !== "dir" && !stuck.has(f))) {
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    if (isLink(f.before)) {
      into(spotOf(f), (p) => {
        fs.rmSync(p, { force: true });
        fs.symlinkSync(f.before.slice(5), p);
      });
      continue;
    }
    if (!straight(f.path, isLink(f.after))) throw new Error(`${f.show} is behind a link now, so mun stopped.`);
    // the kept copy is private to you so putting it back as is made scripts stop running
    const kept = path.join(where(id), "blobs", f.before);
    into(spotOf(f), (p) => {
      const mode = f.mode ?? fs.lstatSync(p, { throwIfNoEntry: false })?.mode ?? 0o644;
      fs.rmSync(p, { force: true });
      fs.copyFileSync(kept, p, fs.constants.COPYFILE_EXCL);
      fs.utimesSync(p, new Date(), new Date());
      fs.chmodSync(p, mode);
    });
  }
  for (const f of order.filter((f) => f.before === "dir" && f.mode).reverse()) into(spotOf(f), (p) => fs.chmodSync(p, f.mode));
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
  try {
    for (const x of items) if (!x.dir && !x.from) cut(x, x.path);
    for (const x of items.filter((x) => x.dir && x.from).sort(short)) fs.mkdirSync(x.path, { recursive: true });
    for (const x of items.filter((x) => !x.dir && x.from)) {
      fs.mkdirSync(path.dirname(x.path), { recursive: true });
      into(spotOf(x), (p) => {
        fs.rmSync(half(p), { force: true });
        fs.copyFileSync(x.from, half(p), fs.constants.COPYFILE_EXCL);
        move(half(p), p);
      });
    }
    for (const x of items.filter((x) => x.dir && !x.from).sort(short).reverse()) if (!fs.readdirSync(x.path).length) fs.rmdirSync(x.path);
  } catch (err) {
    revert(id, change.id);
    throw err;
  }
  const all = list(id);
  const mine = all.find((c) => c.id === change.id);
  mine.files = mine.files.filter((f) => f.before !== "dir" || !fs.existsSync(f.path));
  stamp(all, mine.files);
  save(id, all);
  send({ op: "changes", agentId: id });
  return mine;
}

export function forget(id, folder) {
  const all = list(id).map((c) => ({ ...c, files: c.files.filter((f) => !within(folder, f.path)) }));
  save(id, all.filter((c) => c.files.length));
  send({ op: "changes", agentId: id });
}

export function revert(id, changeId) {
  const all = list(id);
  const c = all.find((c) => c.id === changeId);
  if (!c) return;
  for (const f of c.files) cut(f, half(f.path));
  undoOne(id, { files: c.files.filter((f) => look(f.path) === f.after) });
  save(id, all.filter((x) => x !== c));
  send({ op: "changes", agentId: id });
}

export const partly = (done, err) => (done ? new Error(`Undid ${done} change${done === 1 ? "" : "s"}, then stopped. ${err.message.replace(" Nothing from this change was undone.", "")}`) : err);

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
      undone(id, c.files);
      done++;
    }
  } catch (err) {
    throw partly(done, err);
  } finally {
    save(id, all);
    send({ op: "changes", agentId: id });
    send({ op: "files", agentId: id });
  }
  return { done, skipped };
}
