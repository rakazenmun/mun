import fs from "node:fs";
import path from "node:path";
import { after, agentDir, ahead, behind, drop, firm, folder, home, newId, put, read, move, within } from "./store.js";
import { send } from "./bus.js";
import { oops } from "./log.js";
import { disk } from "./errors.js";
import { diff } from "./diff.js";
import { kindOf } from "./docs.js";
import { into, inside, Moved } from "./into.js";
import { undone } from "./seen.js";
import { roots, showOf } from "./roots.js";
import { sides } from "./paint.js";
import { shoot, settle, copyTo, kept, tries, flush, solid, hash, unload, BIG } from "./scan.js";

export { BIG };
export const KEEP = 1000;
export const SPACE = 500e6;

function where(id) {
  const dir = path.join(agentDir(id), "undo");
  folder(path.join(dir, "blobs"));
  return dir;
}

const lists = new Map();

// only looking never makes the folder, or a deleted agent's comes back
export function list(id) {
  const file = path.join(home, "agents", id, "undo", "changes.json");
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  const old = lists.get(id);
  if (old?.late) return old.all;
  if (stat && old && same(old.stat, stat)) return old.all;
  const all = read(file, []);
  if (stat) lists.set(id, { stat, all });
  return all;
}

function save(id, changes) {
  const file = path.join(where(id), "changes.json");
  const waits = put(file, JSON.stringify(changes), { sure: "step" });
  lists.set(id, waits ? { all: changes, late: true } : { stat: fs.statSync(file, { throwIfNoEntry: false }), all: changes });
}

// copies
const blobOf = (id, sha) => path.join(where(id), "blobs", sha);
const sound = new Set();

function load(id, sha) {
  try {
    const data = fs.readFileSync(blobOf(id, sha));
    if (hash(data) === sha) return data;
    sound.delete(blobOf(id, sha));
    fs.rmSync(blobOf(id, sha), { force: true });
  } catch {}
  return null;
}

function has(id, sha) {
  const file = blobOf(id, sha);
  if (sound.has(file) && fs.existsSync(file)) return true;
  if (!load(id, sha)) return false;
  sound.add(file);
  return true;
}

const seen = new Map();
const same = (a, b) => ["size", "mtimeMs", "ctimeMs", "ino"].every((k) => a[k] === b[k]);

function grab(full, stat) {
  const dir = path.dirname(full);
  if (fs.realpathSync(dir) !== dir) return null;
  return inside(dir, (near) => {
    const fd = fs.openSync(near(path.basename(full)), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      return fs.fstatSync(fd).ino === stat.ino ? fs.readFileSync(fd) : null;
    } finally {
      fs.closeSync(fd);
    }
  });
}

// a file mun can't read or that vanished mid look made every command fail
export function look(full, id) {
  let data;
  let sha;
  try {
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isDirectory()) return "dir";
    if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(full)}`;
    if (!stat.isFile() || stat.size > BIG) return "big";
    const old = seen.get(full);
    // a file changed in the same moment it was read can keep its time and size
    if (old && same(old.stat, stat) && stat.mtimeMs < old.at - 2500 && (!id || has(id, old.sha))) return old.sha;
    data = grab(full, stat);
    if (!data) return "big";
    sha = hash(data);
    seen.delete(full);
    seen.set(full, { stat, sha, at: Date.now() });
    if (seen.size > 30000) seen.delete(seen.keys().next().value);
  } catch (err) {
    if (/^(ENOENT|ENOTDIR|ELOOP)$/.test(err.code)) return null;
    if (/^(EACCES|EPERM|EBUSY|EINVAL)$/.test(err.code) || err instanceof Moved) return "big";
    throw err;
  }
  if (id && !has(id, sha)) {
    solid(blobOf(id, sha), data);
    sound.add(blobOf(id, sha));
  }
  return sha;
}

export function mark(full) {
  const sha = look(full);
  const stat = peek(full);
  return [sha, stat?.mode & 0o111, sha === "big" && [stat?.size, stat?.mtimeMs, stat?.ctimeMs]];
}

function stamp(all, files) {
  for (const { path: p } of files.filter((f) => f.after === "big")) {
    // with no time the file passed for unchanged, and Undo took what you did to it since
    const time = peek(p)?.mtimeMs ?? -1;
    for (const f of all.flatMap((c) => c.files)) if (f.path === p && f.after === "big") f.time = time;
  }
}

function note(file, data) {
  try {
    if (!solid(file, JSON.stringify(data))) firm(file);
  } catch (err) {
    if (!err.code) throw err;
  }
}

const lost = (id) => path.join(where(id), "lost.json");
export const lostAt = (id) => read(lost(id), { at: 0 }).at;

function add(id, change) {
  if (!change.files.length && !change.big && change.tool !== "back") return;
  const one = { id: newId(), at: Date.now(), ...change };
  const all = [...list(id), one];
  stamp(all, change.files);
  const cut = [...all.splice(0, Math.max(0, all.length - KEEP)), ...clean(id, all)];
  if (cut.length) note(lost(id), { at: cut.at(-1).at });
  save(id, all);
  if (behind(path.join(where(id), "changes.json"))) {
    risky.set(id, [...(risky.get(id) || []), one]);
    after(`row ${one.id}`, () => risky.set(id, (risky.get(id) || []).filter((c) => c !== one)));
  }
  send({ op: "changes", agentId: id });
  return one.id;
}

// a log that every command adds to was kept whole 200 times over
function clean(id, all) {
  const dir = path.join(where(id), "blobs");
  const sizes = new Map(fs.readdirSync(dir).map((b) => [b, fs.statSync(path.join(dir, b)).size]));
  let left = [...sizes.values()].reduce((a, b) => a + b, 0);
  const uses = new Map();
  const count = (c, by) => c.files.forEach((f) => [f.before, f.after].forEach((b) => uses.set(b, (uses.get(b) || 0) + by)));
  const drop = (b) => {
    if (uses.get(b) || !sizes.has(b)) return;
    fs.rmSync(path.join(dir, b), { force: true });
    sound.delete(path.join(dir, b));
    left -= sizes.get(b);
    sizes.delete(b);
  };
  for (const c of all) count(c, 1);
  for (const b of [...sizes.keys()]) drop(b);
  const cut = [];
  while (left > SPACE && all.length > 1) {
    const c = all.shift();
    cut.push(c);
    count(c, -1);
    for (const f of c.files) [f.before, f.after].forEach(drop);
  }
  return cut;
}

const half = (id) => path.join(where(id), "open.json");
const risky = new Map();

// on a slow disk the next edit's note took the place of this one while the row was still on its way
function begin(id, data) {
  try {
    put(half(id), JSON.stringify({ ...data, rows: risky.get(id) }), { sure: "step" });
  } catch (err) {
    if (!err.code) throw err;
  }
}

// waits for the row to be safe
const done = (id) => drop(half(id));

const modeOf = (stat, after) => ((stat?.isFile() && after?.length !== 64) || (stat?.isDirectory() && after !== "dir") ? { mode: stat.mode } : {});
const turned = (a, b) => !!a && !!b && ((a.isFile() && b.isFile()) || (a.isDirectory() && b.isDirectory())) && ((a.mode ^ b.mode) & 0o777) !== 0;

export function peek(full) {
  try {
    return fs.lstatSync(full, { throwIfNoEntry: false });
  } catch {}
}

export const track = (agent, tool, label, full, show) => trackAll(agent, tool, label, [{ full, show }]);

export function trackAll(agent, tool, label, spots) {
  late(agent);
  const was = spots.map(({ full, show }) => ({ full, show, before: first(agent.id, full, show), stat: peek(full) }));
  begin(agent.id, { at: Date.now(), tool, label, files: was.map(({ full, show, before, stat }) => ({ path: full, show, before, mode: stat?.mode })) });
  return () => {
    const files = was.map(({ full, show, before, stat }) => {
      const after = saved(agent.id, full);
      return { path: full, show, before, after, ...modeOf(stat, after) };
    });
    const id = add(agent.id, { tool, label, files: files.filter((f) => f.before !== f.after) });
    done(agent.id);
    return id;
  };
}

function first(id, full, show) {
  try {
    return look(full, id);
  } catch (err) {
    throw new Error(`mun couldn't save a copy of ${show} first, so it left that file alone. ${disk(err) || err.message}`);
  }
}

// a full disk after the edit must not lose the row of it
function saved(id, full) {
  try {
    return look(full, id);
  } catch {
    return look(full);
  }
}

// commands
async function hold(id, sha) {
  let ok = false;
  await tries(() => (ok = has(id, sha) || copyTo(id, sha, blobOf(id, sha))));
  return ok;
}

async function copies(id, files) {
  const had = new Set(fs.readdirSync(path.join(where(id), "blobs")));
  for (const f of files) {
    if (f.before?.length === 64 && !(await hold(id, f.before))) Object.assign(f, { before: "big", lost: true });
    if (f.after?.length === 64 && !(await hold(id, f.after))) f.after = saved(id, f.path);
  }
  await flush(new Set(files.flatMap((f) => [f.before, f.after]).filter((sha) => sha?.length === 64 && !had.has(sha)).map((sha) => blobOf(id, sha))));
}

const dirOf = (p) => (path.dirname(p) === "." ? "" : path.dirname(p));

function born(was, rel) {
  const up = dirOf(rel);
  if (was.seen.has(up)) return true;
  if (!up) return false;
  return !was.all.get(path.join(was.root.folder, up))?.stat.isDirectory() && born(was, up);
}

export async function watch(agent) {
  const { id } = agent;
  await late(agent);
  const all = roots(agent);
  const from = Date.now();
  const old = await shoot(agent, all);
  await settle(id);
  begin(id, { base: kept(id).mark, from });
  // the command can be done before a slow disk has the note of it
  if (behind(half(id))) await ahead(half(id), 5000);
  return async (label) => {
    const now = await shoot(agent, all);
    const files = [];
    const grown = [];
    all.forEach((r, i) => {
      for (const f of new Set([...old.spots[i].all.keys(), ...now.spots[i].all.keys()])) {
        const rel = path.relative(r.folder, f);
        const had = old.stats.get(f);
        const stat = now.stats.get(f) || peek(f);
        if (!had && !born(old.spots[i], rel)) continue;
        const was = old.at.get(f) ?? null;
        let is = now.at.get(f) ?? look(f, id);
        if (was === "big" && same(had, stat || {})) continue;
        if (is === "big" && stat?.isFile() && stat.size <= BIG) is = same(had || {}, stat) ? was : look(f, id);
        if (was === "big" && is === "big") grown.push({ path: f, show: showOf(r, rel), after: is });
        const mode = turned(had, stat) ? { mode: had.mode, now: stat.mode } : modeOf(had, is);
        const shut = is === "big" && was && was !== "big" && (!stat || (stat.isFile() && stat.size <= BIG));
        if (was !== is || turned(had, stat)) files.push({ path: f, show: showOf(r, rel), before: was, after: shut ? "shut" : is, ...mode });
      }
    });
    await copies(id, files.filter((f) => f.before !== f.after));
    if (grown.length) {
      const all = list(id);
      stamp(all, grown);
      save(id, all);
    }
    add(id, { tool: "run_command", label, from, files, over: old.over || now.over, ...(grown.length && { big: grown.map((f) => f.show) }) });
    await settle(id);
    done(id);
    return Object.assign(files, { wide: old.over || now.over });
  };
}

// crash
const early = new Map();

// every race left its lists of all files in memory until mun closed
export function gone(id) {
  const dir = agentDir(id);
  for (const f of sound) if (within(dir, f)) sound.delete(f);
  lists.delete(id);
  early.delete(id);
  risky.delete(id);
  unload(id);
}

export function late(agent) {
  if (!early.has(agent.id)) early.set(agent.id, catchUp(agent).catch((err) => oops("Catch up", err)));
  return early.get(agent.id);
}

export async function catchUp(agent) {
  const { id } = agent;
  if (!fs.existsSync(half(id))) return;
  const all = roots(agent);
  const from = fs.statSync(half(id)).mtimeMs;
  const one = read(half(id), {});
  const rows = (one.rows || []).filter((r) => !list(id).some((c) => c.id === r.id));
  if (rows.length) save(id, [...list(id), ...rows]);
  // a power cut can bring back the note of an edit that already has its row
  if (one.files && list(id).some((c) => c.at >= one.at && c.files.some((f) => one.files.some((x) => x.path === f.path)))) return done(id);
  if (one.from && list(id).some((c) => c.from === one.from)) return done(id);
  if (one.files) {
    const files = one.files.map(({ mode, ...f }) => ({ ...f, after: saved(id, f.path), ...(mode && { mode }) }));
    add(id, { tool: one.tool, label: one.label, loose: true, files: files.filter((f) => f.before !== f.after) });
    return done(id);
  }
  const had = kept(id);
  const old = one.base === had.mark ? had : { files: new Map(), fresh: true };
  const now = await shoot(agent, all);
  const files = [];
  for (const [i, r] of all.entries()) {
    const mine = [...old.files.keys()].filter((f) => within(r.folder, f));
    for (const f of new Set([...mine, ...(old.over ? [] : now.spots[i].all.keys())])) {
      const was = old.files.get(f) ?? (old.fresh ? "big" : null);
      const is = now.at.get(f) ?? saved(id, f);
      const stat = now.stats.get(f);
      if (was === is || is === "dir" || ((!was || was === "big") && stat?.ctimeMs < from - 1000)) continue;
      files.push({ path: f, show: showOf(r, path.relative(r.folder, f)), before: was, after: is, ...(was === "big" && { lost: true }) });
    }
  }
  await copies(id, files);
  add(id, { tool: "run_command", label: "a command mun closed on", loose: true, from, files });
  await settle(id);
  done(id);
}

function blob(id, sha, full) {
  if (!sha || sha === "dir") return "";
  return load(id, sha) || (look(full) === sha ? fs.readFileSync(full) : null);
}

export const held = blob;
export const keeps = has;

export function lines(id, changeId, n) {
  const c = list(id).find((c) => c.id === changeId);
  if (!c) throw new Error("That change is gone.");
  const f = c.files[n];
  if (!f) throw new Error("That file isn't in this change.");
  if (f.before === f.after || f.after === "shut") return { note: "Only its permissions changed." };
  if (f.before === "dir" || f.after === "dir") return { note: "This is a folder." };
  if (isLink(f.before) || isLink(f.after)) return { note: "This is a link." };
  if (f.lost) return { note: "mun couldn't save a copy of how this file was." };
  if (f.before === "big" || f.after === "big") return { note: "This file is too big for mun to keep a copy." };
  const a = blob(id, f.before, f.path);
  const b = blob(id, f.after, f.path);
  if (a === null || b === null) return { note: "mun didn't keep a copy of this version. Changes made from now on show their lines." };
  if (kindOf(f.path)) return { note: "This isn't a text file.", both: [f.before && a, f.after && b], path: f.path };
  const out = text(a, b);
  const cuts = out.lines && !c.undone && f.before && f.after ? runs(out.lines) : [];
  return { ...out, path: f.path, ...(cuts.length > 1 && !partsOf(id, changeId, n).includes(null) && { cuts, cut: partsOf(id, changeId, n), of: [changeId, n] }) };
}

export function joined(id, at, end = Infinity) {
  const found = new Map();
  for (const f of list(id).filter((c) => c.at >= at && c.at <= end && !c.undone).flatMap((c) => c.files)) {
    const old = found.get(f.path);
    if (old) Object.assign(old, { after: f.after, mode: old.mode ?? f.mode, now: f.now ?? old.now });
    else found.set(f.path, { ...f });
  }
  return [...found.values()].filter((f) => (f.before !== f.after || (f.now && (f.mode ^ f.now) & 0o777)) && f.before !== "dir" && f.after !== "dir");
}

export const wrote = (id, at) => list(id).some((c) => c.at >= at && !["back", "part"].includes(c.tool));
export const touched = (id, at, end) => joined(id, at, end).map((f) => f.show);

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

export function text(a, b, near) {
  if (a.includes(0) || b.includes(0)) return { note: "This isn't a text file." };
  const out = diff(a.toString("utf8"), b.toString("utf8"), near);
  if (!out) return { note: "This file is too big to compare line by line." };
  return { lines: out, [sides]: [a, b] };
}

export const isLink = (sha) => !!sha?.startsWith("link:");

export function straight(p, link) {
  let dir = path.dirname(p);
  if (!link && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() && fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return fs.realpathSync(dir) === dir;
}

const short = (a, b) => a.path.length - b.path.length;
const spotOf = (f, full = f.path) => ({ full, show: f.show });
const cut = (f, full) => fs.existsSync(path.dirname(full)) && into(spotOf(f, full), (p) => fs.rmSync(p, { force: true }));

function room(dir, show) {
  if (peek(dir)?.isDirectory()) return;
  room(path.dirname(dir), show);
  into({ full: dir, show }, (p) => fs.mkdirSync(p));
}

const no = (f, why) => new Error(`${f.show} ${why}, so mun left it alone. Nothing from this change was undone.`);

function sure(f, was) {
  if (!straight(f.path, isLink(was))) throw no(f, "is behind a link now");
  if (look(f.path) !== was || (was === "big" && f.time && peek(f.path)?.mtimeMs !== f.time)) throw no(f, "changed since then");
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

const part = (p) => `${p}.mun-new`;

function place(f, make) {
  into(spotOf(f), (p) => {
    try {
      fs.rmSync(part(p), { force: true });
      make(part(p));
      try {
        move(part(p), p);
      } catch (err) {
        if (process.platform !== "win32" || !["EPERM", "EACCES"].includes(err.code)) throw err;
        fs.chmodSync(p, 0o666);
        move(part(p), p);
      }
    } catch (err) {
      fs.rmSync(part(p), { force: true });
      throw err;
    }
  });
}

const write = (data, mode) => (p) => {
  fs.writeFileSync(p, data, { flag: "wx", mode });
  fs.chmodSync(p, mode);
};

function undoOne(id, c) {
  unlock(c.files);
  const rest = c.files.filter((f) => f.before !== f.after && f.after !== "shut");
  const none = new Set(rest.filter((f) => f.before === "big" || (f.before?.length === 64 && !load(id, f.before))));
  const skipped = [...none].map((f) => f.show);
  const stuck = new Set();
  const order = rest.filter((f) => !none.has(f)).sort(short);
  const gone = order.filter((f) => f.after && (!f.before || (f.after === "dir") !== (f.before === "dir")));
  for (const f of gone.reverse()) {
    if (f.after !== "dir") cut(f, f.path);
    else try {
      into(spotOf(f), (p) => fs.rmdirSync(p));
    } catch {
      skipped.push(f.show);
      stuck.add(f);
    }
  }
  for (const f of order.filter((f) => f.before === "dir")) room(f.path, f.show);
  for (const f of order.filter((f) => f.before && f.before !== "dir" && !stuck.has(f))) {
    room(path.dirname(f.path), f.show);
    if (isLink(f.before)) {
      place(f, (p) => fs.symlinkSync(f.before.slice(5), p));
      continue;
    }
    if (!straight(f.path, isLink(f.after))) throw new Error(`${f.show} is behind a link now, so mun stopped.`);
    // the kept copy is private to you so putting it back as is made scripts stop running
    const data = load(id, f.before);
    if (!data) throw new Error(`mun's copy of ${f.show} is damaged, so mun stopped.`);
    place(f, write(data, f.mode ?? peek(f.path)?.mode ?? 0o644));
  }
  for (const f of order.filter((f) => f.before === "dir" && f.mode).reverse()) into(spotOf(f), (p) => fs.chmodSync(p, f.mode));
  c.undone = Date.now();
  return skipped;
}

// landing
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
        fs.rmSync(part(p), { force: true });
        fs.copyFileSync(x.from, part(p), fs.constants.COPYFILE_EXCL);
        move(part(p), p);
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
  for (const f of mine.files.filter((f) => f.mode && f.after?.length === 64)) {
    const { mode } = peek(f.path);
    if ((mode ^ f.mode) & 0o777) f.now = mode;
  }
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
  for (const f of c.files) cut(f, part(f.path));
  undoOne(id, { files: c.files.filter((f) => look(f.path) === f.after) });
  save(id, all.filter((x) => x !== c));
  send({ op: "changes", agentId: id });
}

// parts
const flip = ({ stat, ...f }) => ({ path: f.path, show: f.show, before: f.after === "shut" ? f.before : f.after, after: f.before, ...(stat && { mode: stat.mode }), ...(f.now && { now: f.mode }) });

const partsOf = (id, cid, n) => list(id).filter((c) => c.tool === "part" && !c.undone && c.of[0] === cid && c.of[1] === n).map((c) => c.of[2]);

export const runs = (rows) => rows.flatMap((l, i) => ("+-".includes(l.t) && !"+-".includes(rows[i - 1]?.t ?? "gap") ? [i] : []));

const split = (text) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

function without(rows, i, was, now, show) {
  const wide = !/(^|[^\r])\n/.test(now) && now.includes("\r\n") && !was.includes("\r\n");
  if (wide) return without(rows, i, was, now.replaceAll("\r\n", "\n"), show).replaceAll("\n", "\r\n");
  let end = i;
  while ("+-".includes(rows[end]?.t ?? "gap")) end++;
  const run = rows.slice(i, end);
  const put = run.filter((l) => l.t === "-").map((l) => l.text);
  const out = run.filter((l) => l.t === "+").map((l) => l.b);
  const map = diff(was, now, Infinity);
  if (!map) throw new Error(`${show} is too big for this. Undo the whole file.`);
  const to = new Map([[0, 0], [split(was).length + 1, split(now).length + 1], ...(map.length ? map.filter((l) => l.t === " ").map((l) => [l.a, l.b]) : split(was).map((_, k) => [k + 1, k + 1]))]);
  const from = out.length ? out[0] : rows[i - 1]?.t === " " ? rows[i - 1].b + 1 : rows[end]?.t === " " ? rows[end].b : 1;
  const spots = Array.from({ length: out.length + 2 }, (_, k) => to.get(from - 1 + k));
  if (spots.some((s, k) => s === undefined || s !== spots[0] + k)) throw new Error(`This part of ${show} changed since then, so mun left it alone.`);
  const lines = split(now);
  lines.splice(spots[0], out.length, ...put);
  return lines.length ? lines.join("\n") + (now.endsWith("\n") || !now ? "\n" : "") : "";
}

export function undoPart(id, changeId, n, i) {
  const c = list(id).find((c) => c.id === changeId);
  const f = c?.files[n];
  if (!f) throw new Error("That change is gone.");
  if (c.undone || partsOf(id, changeId, n).some((p) => p === null || p === i)) throw new Error("That's already undone.");
  if ([f.before, f.after].includes("dir")) throw new Error("Undo the whole change to put a folder back.");
  if (f.before === "big") throw new Error(`mun has no copy of how ${f.show} was${f.lost ? "" : ", because it was too big"}.`);
  const of = [changeId, n, i ?? null];
  if (i === undefined) return putBack(id, f, of).files;
  const [a, b] = [f.before, f.after].map((s) => blob(id, s, f.path)?.toString("utf8"));
  const rows = a === undefined || b === undefined ? null : diff(a, b);
  if (!rows || !runs(rows).includes(i)) throw new Error("That part is gone.");
  return takeOut(id, f, rows, i, b, of).files;
}

function noted(id, of, label, files) {
  const change = add(id, { tool: "part", of, label, files });
  send({ op: "files", agentId: id });
  return { id: change, files };
}

export function takeOut(id, f, rows, i, was, of) {
  if (!straight(f.path)) throw no(f, "is behind a link now");
  const before = look(f.path, id);
  if (before?.length !== 64) throw new Error(`${f.show} changed since then, so mun left it alone.`);
  const now = blob(id, before, f.path);
  const text = now.toString("utf8");
  if (!Buffer.from(text).equals(now)) throw new Error(`${f.show} isn't a text file. Undo the whole file.`);
  const next = without(rows, i, was, text, f.show);
  const { mode } = peek(f.path);
  place(f, write(next, mode));
  return noted(id, of, f.show, [{ path: f.path, show: f.show, before, after: saved(id, f.path), mode }]);
}

export function stash(id, data) {
  const sha = hash(data);
  if (!has(id, sha)) {
    solid(blobOf(id, sha), data);
    sound.add(blobOf(id, sha));
  }
  return sha;
}

export function putBack(id, f, of = ["branch", 0, null]) {
  const turn = flip({ ...f, stat: peek(f.path) });
  if (f.after?.length === 64) look(f.path, id);
  if (undoOne(id, { files: [f] }).length) throw new Error(`mun's copy of ${f.show} is damaged, so mun left the file alone.`);
  undone(id, [f]);
  return noted(id, of, f.show, [turn]);
}

// back
export function goBack(id, cid, at, label, files) {
  const turn = files.map(flip);
  for (const f of files) if (f.after?.length === 64) look(f.path, id);
  const c = { id: cid, at: Math.max(Date.now(), (list(id).at(-1)?.at || 0) + 1), tool: "back", label, open: true, files: turn };
  add(id, c);
  let skipped;
  try {
    skipped = undoOne(id, { files });
  } catch (err) {
    revert(id, c.id);
    throw err;
  }
  const all = list(id);
  const mine = all.find((x) => x.id === c.id);
  delete mine.open;
  mine.files = turn.filter((f) => !skipped.includes(f.show));
  stamp(all, mine.files);
  mine.was = {};
  const set = (x, undone, by) => {
    mine.was[x.id] = [x.undone || 0, x.by || ""];
    Object.assign(x, { undone, by });
  };
  const last = all.find((x) => x.tool === "back" && x.at === at);
  for (const x of all) if (x !== mine && x.at >= at && !x.undone) set(x, mine.at, mine.id);
  for (const x of all) if (last?.was?.[x.id]) set(x, last.was[x.id][0] || undefined, last.was[x.id][1] || undefined);
  save(id, all);
  undone(id, files);
  send({ op: "changes", agentId: id });
  send({ op: "files", agentId: id });
  return skipped;
}

export function finish(id) {
  for (const c of list(id).filter((c) => c.open)) revert(id, c.id);
}

export const partly = (done, err) => (done ? new Error(`Undid ${done} change${done === 1 ? "" : "s"}, then stopped. ${err.message.replace(" Nothing from this change was undone.", "")}`) : err);

export function undo(id, changeId, back) {
  const all = list(id);
  const at = all.findIndex((c) => c.id === changeId);
  if (at < 0) throw new Error("That change is gone.");
  if (all[at].undone) throw new Error("That change is already undone.");
  if (all[at].tool === "back") throw new Error("Undo this one from the chat.");
  const later = all.slice(at + 1).filter((c) => !c.undone && c.tool !== "back");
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
