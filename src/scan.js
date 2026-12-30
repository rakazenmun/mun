import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { agentDir, mine, move, newId, read, home } from "./store.js";
import { gitty } from "./copies.js";
import { inside } from "./into.js";
import { lay, paced } from "./files.js";

export const MANY = 20000;
export const BIG = 10e6;
export const ROOM = 250e6;
const OLD = 7 * 864e5;
const SLICE = 12;
const PIECE = 4e6;

const packs = new Set(["node_modules", ".venv", "site-packages", "Pods"]);
const caches = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".cache", ".next", ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache", ".gradle", "DerivedData"]);
const later = new Set(["dist", "build", "out", "coverage", "target", "vendor", "bin", "obj", "tmp", "logs"]);

function shut(name, dir) {
  if (packs.has(name)) return "packages";
  if (caches.has(name)) return "a cache";
  const has = (f) => fs.lstatSync(path.join(dir, name, f), { throwIfNoEntry: false })?.isFile();
  if (name === "venv" && has("pyvenv.cfg")) return "packages";
  return name === "target" && has("CACHEDIR.TAG") ? "a cache" : "";
}

const rest = () => new Promise((done) => setImmediate(done));
const nap = (ms) => new Promise((done) => setTimeout(done, ms));

function pacer() {
  let from = performance.now();
  return async () => {
    if (performance.now() - from < SLICE) return;
    await rest();
    from = performance.now();
  };
}

// full disk
let full = 0;

export async function tries(fn) {
  for (const ms of [0, ...(Date.now() - full < 30000 ? [] : [100, 300, 900, 2000])]) {
    if (ms) await nap(ms);
    try {
      fn();
      return true;
    } catch (err) {
      if (!err.code) throw err;
    }
  }
  full = Date.now();
  return false;
}

export function solid(file, data) {
  let flushed = false;
  paced((flush) => lay(`${file}.tmp`, data, 0o600, (flushed = flush)));
  move(`${file}.tmp`, file);
  return flushed;
}

export async function flush(files) {
  const todo = [...files];
  const one = async () => {
    while (todo.length) {
      const f = await fs.promises.open(todo.pop(), "r+").catch(() => null);
      await f?.sync().catch(() => {});
      await f?.close().catch(() => {});
    }
  };
  const all = Promise.all(Array.from({ length: 16 }, one));
  await paced((wait) => wait && Promise.race([all, nap(1000)]));
}

// index
const known = new Map();
const spot = (id) => path.join(agentDir(id), "undo");

function base(id) {
  if (known.has(id)) return known.get(id);
  fs.mkdirSync(spot(id), { recursive: true });
  const got = read(path.join(spot(id), "base.json"), null);
  const b = { bin: "", files: new Map(), spots: new Map(), size: 0, left: [], more: [], mark: "", dirty: false, wet: false, fresh: true };
  if (got?.bin && fs.existsSync(path.join(spot(id), got.bin))) {
    Object.assign(b, { bin: got.bin, left: got.left, more: got.more || [], mark: got.mark, fresh: false, size: fs.statSync(path.join(spot(id), got.bin)).size });
    for (const [full, sha, at, sig] of got.files) b.files.set(full, { sha, at, sig });
    for (const [sha, from, size] of got.spots) b.spots.set(sha, [from, size]);
  }
  for (const f of fs.readdirSync(spot(id))) if (/^base-.*\.bin$/.test(f) && f !== b.bin) fs.rmSync(path.join(spot(id), f), { force: true });
  known.set(id, b);
  return b;
}

async function keep(id, b) {
  if (!b.dirty) return;
  if (b.wet) await flush([path.join(spot(id), b.bin)]);
  Object.assign(b, { wet: false, dirty: false, mark: newId() });
  try {
    solid(path.join(spot(id), "base.json"), JSON.stringify({ bin: b.bin, mark: b.mark, left: b.left, more: b.more, files: [...b.files].map(([full, f]) => [full, f.sha, f.at, f.sig]), spots: [...b.spots].map(([sha, s]) => [sha, ...s]) }));
  } catch {
    b.dirty = true;
  }
}

export function drop(id) {
  known.delete(id);
  for (const f of fs.existsSync(spot(id)) ? fs.readdirSync(spot(id)) : []) if (f.startsWith("base")) fs.rmSync(path.join(spot(id), f), { force: true });
}

export const unload = (id) => known.delete(id);

export const leftOf = (id) => base(id).left;

export function kept(id) {
  const { files, left, more, fresh, mark } = base(id);
  return { files: new Map([...more.map((full) => [full, "big"]), ...[...files].map(([full, f]) => [full, f.sha])]), over: left.some((l) => l.why === "many"), fresh, mark };
}

async function put(id, b, parts) {
  if (!parts.length) return true;
  b.bin ||= `base-${newId()}.bin`;
  const file = path.join(spot(id), b.bin);
  const from = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
  b.wet = true;
  return tries(() => {
    if (fs.existsSync(file)) fs.truncateSync(file, from);
    fs.appendFileSync(file, Buffer.concat(parts), { mode: 0o600 });
  });
}

function lose(b, bad) {
  for (const [sha, s] of b.spots) if (bad(sha, s)) b.spots.delete(sha);
  for (const [full, f] of b.files) if (!b.spots.has(f.sha)) b.files.delete(full);
  b.dirty = true;
}

function cut(id, bin, [from, size]) {
  const fd = fs.openSync(path.join(spot(id), bin), "r");
  try {
    const data = Buffer.alloc(size);
    let n = 0;
    while (n < size) {
      const got = fs.readSync(fd, data, n, size - n, from + n);
      if (!got) break;
      n += got;
    }
    return data.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

export const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function copyTo(id, sha, file) {
  const b = base(id);
  const at = b.spots.get(sha);
  if (!at) return false;
  const data = cut(id, b.bin, at);
  if (hash(data) !== sha) {
    lose(b, (x) => x === sha);
    return false;
  }
  fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
  move(`${file}.tmp`, file);
  return true;
}

async function pack(id, b) {
  const live = new Set([...b.files.values()].map((f) => f.sha));
  const size = [...b.spots].reduce((n, [sha, s]) => n + (live.has(sha) ? s[1] : 0), 0);
  if (b.size < size * 2 + 20e6) return;
  const was = b.bin;
  const pace = pacer();
  const spots = new Map();
  let parts = [];
  let held = 0;
  let at = 0;
  let ok = true;
  b.bin = "";
  for (const [sha, s] of b.spots) {
    if (!live.has(sha)) continue;
    parts.push(cut(id, was, s));
    spots.set(sha, [at, s[1]]);
    at += s[1];
    held += s[1];
    if (held > PIECE) {
      ok = await put(id, b, parts);
      if (!ok) break;
      parts = [];
      held = 0;
    }
    await pace();
  }
  if (!ok || !(await put(id, b, parts))) {
    fs.rmSync(path.join(spot(id), b.bin), { force: true });
    b.bin = was;
    return;
  }
  Object.assign(b, { spots, size: at, dirty: true });
  await keep(id, b);
  if (!b.dirty) fs.rmSync(path.join(spot(id), was), { force: true });
}

// walk
const sigOf = (s) => [s.size, s.mtimeMs, s.ctimeMs, s.ino];
const same = (a, b) => a.every((x, i) => x === b[i]);

function pointed(at) {
  try {
    return fs.readlinkSync(at);
  } catch {
    return null;
  }
}

async function walk(root, room, pace) {
  const top = fs.realpathSync(root.folder);
  const ours = mine(root.folder);
  const all = new Map();
  const seen = new Set();
  const left = [];
  const first = [["", false]];
  const last = [];
  while (first.length || last.length) {
    const [rel, deep] = first.shift() || last.shift();
    if (all.size >= room) {
      left.push({ dir: rel || ".", why: "many" });
      continue;
    }
    await pace();
    try {
      inside(path.join(top, rel), (near) => {
        for (const it of fs.readdirSync(near("."), { withFileTypes: true })) {
          const at = path.join(rel, it.name);
          const full = path.join(root.folder, at);
          if (gitty(it.name) || ours(full)) continue;
          if (all.size >= room) throw full;
          const why = it.isDirectory() && shut(it.name, near("."));
          if (why) {
            left.push({ dir: at, why });
            continue;
          }
          const stat = fs.lstatSync(near(it.name), { throwIfNoEntry: false });
          if (!stat) continue;
          all.set(full, { stat, rel: at, link: stat.isSymbolicLink() ? pointed(near(it.name)) : null });
          if (stat.isDirectory()) (deep || later.has(it.name) ? last : first).push([at, deep || later.has(it.name)]);
        }
      });
      seen.add(rel);
    } catch {
      if (all.size >= room) left.push({ dir: rel || ".", why: "many" });
    }
  }
  return { root, top, all, seen, left };
}

const gone = /^(ENOENT|ENOTDIR|ELOOP)$/;

function open(name, stat) {
  let fd;
  try {
    fd = fs.openSync(name, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const now = fs.fstatSync(fd);
    if (!now.isFile() || now.ino !== stat.ino || now.size > BIG) return "big";
    return { data: fs.readFileSync(fd), stat: now };
  } catch (err) {
    if (gone.test(err.code)) return null;
    if (/^(EACCES|EPERM|EBUSY)$/.test(err.code)) return "big";
    throw err;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export async function shoot(agent, roots) {
  const { id } = agent;
  const b = base(id);
  const pace = pacer();
  const spots = [];
  let room = MANY;
  for (const r of roots) {
    const w = await walk(r, room, pace);
    room = Math.max(0, room - w.all.size);
    spots.push(w);
  }
  const files = spots.flatMap((w) => [...w.all].filter(([, x]) => x.stat.isFile()).map(([full, x]) => ({ full, ...x, top: w.top, root: w.root })));
  const sizes = files.filter((f) => f.stat.size <= BIG).map((f) => f.stat.size).sort((x, y) => x - y);
  let sum = 0;
  let most = BIG;
  for (const s of sizes) if ((sum += s) > ROOM) {
    most = s - 1;
    break;
  }
  const at = new Map();
  for (const w of spots) for (const [full, x] of w.all) if (!x.stat.isFile()) at.set(full, x.stat.isDirectory() ? "dir" : x.link !== null ? `link:${x.link}` : "big");
  const dirs = new Map();
  const left = spots.flatMap((w) => w.left.map((l) => ({ ...l, root: w.root.name })));
  for (const f of files) {
    if (f.stat.size > most) {
      at.set(f.full, "big");
      left.push({ file: f.rel, size: f.stat.size, why: f.stat.size > BIG ? "big" : "room", root: f.root.name });
      continue;
    }
    const old = b.files.get(f.full);
    if (old && same(old.sig, sigOf(f.stat)) && f.stat.mtimeMs < old.at - 2500 && b.spots.has(old.sha)) {
      at.set(f.full, old.sha);
      continue;
    }
    const dir = path.join(f.top, path.dirname(f.rel));
    dirs.set(dir, [...(dirs.get(dir) || []), f]);
  }
  let parts = [];
  let held = 0;
  let from = b.size;
  const store = async () => {
    if (!(await put(id, b, parts))) {
      lose(b, (_, [at]) => at >= from);
      b.size = fs.statSync(path.join(spot(id), b.bin), { throwIfNoEntry: false })?.size || 0;
    }
    from = b.size;
    parts = [];
    held = 0;
  };
  for (const [dir, list] of dirs) {
    const take = (near) => {
      for (const f of list.splice(0, 64)) {
        const got = open(near(path.basename(f.full)), f.stat);
        if (!got?.data) {
          at.set(f.full, got);
          continue;
        }
        const sha = hash(got.data);
        at.set(f.full, sha);
        b.files.set(f.full, { sha, at: Date.now(), sig: sigOf(got.stat) });
        b.dirty = true;
        if (b.spots.has(sha)) continue;
        b.spots.set(sha, [b.size, got.data.length]);
        b.size += got.data.length;
        parts.push(got.data);
        held += got.data.length;
      }
    };
    while (list.length) {
      try {
        inside(dir, take);
      } catch {
        for (const f of list.splice(0)) at.set(f.full, null);
      }
      if (held > PIECE) await store();
      await pace();
    }
  }
  await store();
  for (const full of b.files.keys()) if (at.get(full)?.length !== 64) b.files.delete(full), (b.dirty = true);
  const more = [...at].filter(([full, x]) => x && x !== "dir" && !b.files.has(full)).map(([full]) => full);
  if (JSON.stringify([left, more]) !== JSON.stringify([b.left, b.more])) Object.assign(b, { left, more, dirty: true });
  const stats = new Map(spots.flatMap((w) => [...w.all].map(([full, x]) => [full, x.stat])));
  return { at, stats, spots, over: left.some((l) => l.why === "many") };
}

export async function settle(id) {
  const b = base(id);
  await pack(id, b);
  await keep(id, b);
}

export function sweep() {
  const top = path.join(home, "agents");
  for (const id of fs.existsSync(top) ? fs.readdirSync(top) : []) {
    const file = path.join(top, id, "undo", "base.json");
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > OLD) drop(id);
  }
}
