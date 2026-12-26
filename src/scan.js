import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { agentDir, mine, move, newId, read, write, home } from "./store.js";
import { gitty } from "./copies.js";
import { inside } from "./into.js";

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

function pacer() {
  let from = performance.now();
  return async () => {
    if (performance.now() - from < SLICE) return;
    await rest();
    from = performance.now();
  };
}

// index
const known = new Map();
const spot = (id) => path.join(agentDir(id), "undo");

function base(id) {
  if (known.has(id)) return known.get(id);
  fs.mkdirSync(spot(id), { recursive: true });
  const got = read(path.join(spot(id), "base.json"), null);
  const b = { bin: "", files: new Map(), spots: new Map(), size: 0, left: [], dirty: false };
  if (got?.bin && fs.existsSync(path.join(spot(id), got.bin))) {
    Object.assign(b, { bin: got.bin, left: got.left, size: fs.statSync(path.join(spot(id), got.bin)).size });
    for (const [full, sha, at, sig] of got.files) b.files.set(full, { sha, at, sig });
    for (const [sha, from, size] of got.spots) b.spots.set(sha, [from, size]);
  }
  known.set(id, b);
  return b;
}

function keep(id, b) {
  if (!b.dirty) return;
  b.dirty = false;
  write(path.join(spot(id), "base.json"), JSON.stringify({ bin: b.bin, left: b.left, files: [...b.files].map(([full, f]) => [full, f.sha, f.at, f.sig]), spots: [...b.spots].map(([sha, s]) => [sha, ...s]) }));
}

export function drop(id) {
  known.delete(id);
  for (const f of fs.existsSync(spot(id)) ? fs.readdirSync(spot(id)) : []) if (f.startsWith("base")) fs.rmSync(path.join(spot(id), f), { force: true });
}

export const leftOf = (id) => base(id).left;

export function kept(id) {
  const { files, left } = base(id);
  return { files: new Map([...files].map(([full, f]) => [full, f.sha])), over: left.some((l) => l.why === "many") };
}

function put(id, b, parts) {
  if (!parts.length) return;
  b.bin ||= `base-${newId()}.bin`;
  fs.appendFileSync(path.join(spot(id), b.bin), Buffer.concat(parts), { mode: 0o600 });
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

const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function copyTo(id, sha, file) {
  const b = base(id);
  const at = b.spots.get(sha);
  if (!at) return false;
  const data = cut(id, b.bin, at);
  if (hash(data) !== sha) return false;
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
  b.bin = "";
  for (const [sha, s] of b.spots) {
    if (!live.has(sha)) continue;
    parts.push(cut(id, was, s));
    spots.set(sha, [at, s[1]]);
    at += s[1];
    held += s[1];
    if (held > PIECE) {
      put(id, b, parts);
      parts = [];
      held = 0;
    }
    await pace();
  }
  put(id, b, parts);
  Object.assign(b, { spots, size: at, dirty: true });
  keep(id, b);
  fs.rmSync(path.join(spot(id), was), { force: true });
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
      if (held > PIECE) {
        put(id, b, parts);
        parts = [];
        held = 0;
      }
      await pace();
    }
  }
  put(id, b, parts);
  for (const full of b.files.keys()) if (at.get(full)?.length !== 64) b.files.delete(full), (b.dirty = true);
  if (JSON.stringify(left) !== JSON.stringify(b.left)) Object.assign(b, { left, dirty: true });
  const stats = new Map(spots.flatMap((w) => [...w.all].map(([full, x]) => [full, x.stat])));
  return { at, stats, spots, over: left.some((l) => l.why === "many") };
}

export async function settle(id) {
  const b = base(id);
  await pack(id, b);
  keep(id, b);
}

export function sweep() {
  const top = path.join(home, "agents");
  for (const id of fs.existsSync(top) ? fs.readdirSync(top) : []) {
    const file = path.join(top, id, "undo", "base.json");
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > OLD) drop(id);
  }
}
