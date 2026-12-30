import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const home = path.resolve(process.env.MUN_HOME || path.join(os.homedir(), ".mun"));
const boxes = path.join(home, "sandboxes");
const good = path.join(home, "good");
const win = process.platform === "win32";

export const short = (p) => (p.startsWith(os.homedir() + path.sep) ? path.join("~", path.relative(os.homedir(), p)) : p);
const place = short(home);
const words = {
  full: ["Your disk is full, so mun couldn't save. Free up some space, then try again.", "Your disk is full, so free up some space."],
  shut: [`mun couldn't save in ${place}, because that disk can only be read right now.`, `The disk with ${place} can only be read right now.`],
  no: [`mun couldn't save in ${place}, because it isn't allowed to write there.`, `mun isn't allowed to write in ${place}.`],
  gone: [`mun couldn't save, because ${place} is gone.`, `${place} is gone. If it's on a drive, plug that in again.`],
  lost: [`Another mun has ${place} open now, so this one doesn't save anymore. Close this one.`, `Another mun has ${place} open now. Close this one, or what you do here is lost.`],
  bad: [`mun couldn't save in ${place}, because that disk has an error.`, `The disk with ${place} has an error.`],
};
const kinds = { ENOSPC: "full", EDQUOT: "full", EROFS: "shut", EACCES: "no", EPERM: "no", EBUSY: "no", ENOENT: "gone", ENXIO: "gone", ENODEV: "gone", ESTALE: "gone", EIO: "bad", TAKEN: "lost" };
const kindOf = (err) => {
  const kind = kinds[err?.code] || "";
  if (kind === "full" || err?.saving) return kind;
  return kind === "gone" && String(err.path || "").startsWith(home) && away() ? kind : "";
};

// a folder that can't be made on a full disk is no reason not to open
export function folder(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return dir;
}

export const stuck = (err) => words[kindOf(err)]?.[0] || "";

const node = () => {
  const s = fs.statSync(home, { throwIfNoEntry: false });
  return s && `${s.dev} ${s.ino}`;
};
let first;
// a drive that was pulled out can leave an empty folder where it was
const away = () => node() !== first && !fs.existsSync(boxes);

try {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.mkdirSync(boxes, { recursive: true });
  fs.chmodSync(home, 0o700);
} catch {}
first = node();

let taken = false;

export function lose() {
  taken = true;
  tell("lost");
}

const locks = ["EPERM", "EACCES", "EBUSY"];

export function move(from, to) {
  for (let n = 1; ; n++) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (process.platform !== "win32" || n > 10 || !locks.includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n * 10);
    }
  }
}

function saving(file, fn) {
  try {
    if (taken) throw Object.assign(new Error("Another mun took over."), { code: "TAKEN" });
    if (away()) throw Object.assign(new Error(`ENOENT: ${home} is gone`), { code: "ENOENT" });
    return fn();
  } catch (err) {
    if (err.code !== "ENOENT" || away()) err.saving = file;
    throw err;
  }
}

// without flush a power cut can leave the new name on an empty file
export function lay(file, text, mode, sure) {
  try {
    fs.writeFileSync(file, text, { mode, flush: sure });
  } catch (err) {
    if (!sure || !["EINVAL", "ENOSYS", "ENOTSUP"].includes(err.code)) throw err;
    fs.writeFileSync(file, text, { mode });
  }
}

// an agent saves at every step, and on a slow disk the wait for each flush held up all the others
const loose = new Map();
let owed = 0;
let seen = performance.now();

function room() {
  const now = performance.now();
  owed = Math.max(0, owed - (now - seen) / 20);
  seen = now;
  return owed < 200;
}

// what the last flush took says what the next one would cost
let cost = 0;
const quick = () => room() && cost < 200;

function spent(from) {
  cost = performance.now() - from;
  owed += cost;
}

export function paced(fn) {
  const flush = quick();
  const from = performance.now();
  const done = () => flush && spent(from);
  let out;
  try {
    out = fn(flush);
  } finally {
    if (!out?.then) done();
  }
  return out?.then ? out.finally(done) : out;
}

// the last flushed one stays until the new one is flushed too, and an empty copy means there was none
function hold(file) {
  if (loose.get(file)) return true;
  const to = spareOf(file);
  try {
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.rmSync(to, { force: true });
    if (fs.existsSync(file)) fs.linkSync(file, to);
    else fs.writeFileSync(to, "", { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

function solid(file) {
  if (loose.get(file) !== false) unspare(file);
  loose.set(file, false);
}

function set(file, text, mode, sure) {
  const tmp = file + ".tmp";
  let behind = false;
  saving(file, () => {
    behind = !!sure && !closing && !(sure === "step" && quick()) && hold(file);
    const flush = !!sure && !behind;
    const from = performance.now();
    try {
      lay(tmp, text, mode, flush);
      move(tmp, file);
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {}
      throw err;
    }
    if (flush) spent(from);
    going.delete(file);
    if (behind) loose.set(file, true);
    else if (sure) solid(file);
  });
  late.delete(file);
  if (behind) return true;
  line.delete(file);
  for (const job of round) if (job.key === file) job.old = true;
  return false;
}

// flushes behind the app. A message only leaves the inbox once the chat it went into is safe,
// so each round takes everything as it is now: what came in (0), the rest (1), what went (2)
const line = new Map();
let round = [];
let count = 0;
let running = null;
let doing = false;
let closing = false;
let waits = [];

const calm = () => closing || doing || (!round.length && !line.size);
const nap = (ms) => new Promise((done) => setTimeout(done, ms).unref());

function queue(key, job) {
  count++;
  job.turn = Math.max(job.turn ?? 1, line.get(key)?.turn === 2 ? 2 : 0);
  line.delete(key);
  line.set(key, job);
  running ||= run();
}

async function run() {
  await null;
  while (line.size && !taken) {
    if (late.size) {
      await nap(200);
      continue;
    }
    const to = count;
    round = [...line].map(([key, job]) => ({ key, ...job }));
    line.clear();
    for (const job of round) if (!job.go) job.next = shot(job.key);
    for (const turn of [0, 1, 2]) {
      const mine = round.filter((job) => job.turn === turn);
      const some = async (first) => {
        while (mine.length && !late.size) await land((first && fresh()) || mine.shift());
      };
      // more at once left no room for anything else that reads or writes
      await Promise.all([some(true), some(true), some()]);
    }
    // what a failed one left waits for it
    for (const job of round) if (!line.has(job.key)) line.set(job.key, job);
    round = [];
    if (late.size) continue;
    const told = waits.filter((w) => w.to <= to || !line.size);
    waits = waits.filter((w) => !told.includes(w));
    for (const w of told) w.done();
  }
  running = null;
}

// a message that came in during a long round doesn't wait for the next one
function fresh() {
  const [key, job] = [...line].find(([key, job]) => !job.turn && !round.some((x) => x.key === key)) || [];
  if (!job) return;
  line.delete(key);
  const one = { key, ...job, next: shot(key) };
  round.push(one);
  return one;
}

// Windows can't replace a file that's open, so only a second name of it gets opened
function shot(file) {
  const next = `${spareOf(file)}.next`;
  if (!fs.existsSync(file)) return "";
  try {
    fs.mkdirSync(path.dirname(next), { recursive: true, mode: 0o700 });
    fs.rmSync(next, { force: true });
    fs.linkSync(file, next);
    return next;
  } catch {
    return "";
  }
}

function act(job) {
  doing = true;
  try {
    job.go();
  } finally {
    doing = false;
  }
}

function press(file) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

async function firmed(file) {
  const fd = await fs.promises.open(file, "r+").catch(() => null);
  if (!fd) return;
  const from = performance.now();
  try {
    await fd.sync();
    cost = performance.now() - from;
  } catch (err) {
    if (!["EINVAL", "ENOSYS", "ENOTSUP"].includes(err.code)) throw err;
  } finally {
    await fd.close();
  }
}

// for one that can't wait its turn
export async function ahead(file, ms) {
  const at = () => line.get(file) || round.find((job) => job.key === file);
  const was = at()?.text;
  const ok = await Promise.race([firmed(file).then(() => true, () => false), nap(ms)]);
  const job = at();
  if (!ok || !job || job.text !== was) return;
  job.old = true;
  solid(file);
}

async function land(job) {
  const { key } = job;
  let { next } = job;
  // a virus scanner on windows holds a new file for a moment
  for (let n = 1; win && !next && !job.go && n < 6 && fs.existsSync(key); n++) {
    await nap(n * 20);
    next = shot(key);
  }
  if (closing) return;
  try {
    if (!job.go) await (next || !win ? firmed(next || key) : press(key));
    else if (!closing) act(job);
  } catch (err) {
    return failed(job, err);
  }
  if (closing) return;
  round = round.filter((x) => x !== job);
  if (job.go) return;
  // it was saved again meanwhile, and this one is safer to go back to than the one before it
  const newer = line.has(key);
  // on a full disk the older copy stays, and the newest text is next in line anyway
  try {
    if (newer && job.whole && !job.old && next && fs.existsSync(next)) move(next, spareOf(key));
    else if (next) fs.rmSync(next, { force: true });
  } catch {}
  if (newer) return;
  if (!job.old) safe(job);
}

function safe({ key, whole, keep, text }) {
  if (!whole && !loose.has(key)) return;
  if (!fs.existsSync(key)) return;
  if (keep) {
    loose.set(key, false);
    spare(key, text);
  } else solid(key);
}

function failed(job, err) {
  round = round.filter((x) => x !== job);
  if (!job.whole || line.has(job.key) || late.has(job.key)) return;
  try {
    err.saving = job.key;
    wait(job.key, { text: job.text, mode: job.mode, sure: true, keep: job.keep, turn: job.turn }, err);
  } catch {}
}

// runs once what was saved before it is safe
export function after(key, go) {
  if (calm()) return go();
  queue(key, { go, turn: 2 });
}

export const saved = () => count;
export const behind = (file) => line.has(file) || round.some((job) => job.key === file);

export function landed(ms = 10000, since = 0) {
  if (count === since || late.size || (!round.length && !line.size)) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    waits.push({ to: count, done: () => (clearTimeout(timer), done()) });
  });
}

// no time left to do it behind
function finish() {
  const all = [...round, ...[...line].map(([key, job]) => ({ key, ...job }))].sort((a, b) => a.turn - b.turn);
  round = [];
  line.clear();
  if (taken) return;
  for (const job of all) {
    if (job.go) {
      job.go();
      continue;
    }
    try {
      press(job.key);
      safe(job);
    } catch {}
  }
}

// saves that wait
const late = new Map();
const ears = [];
let kind = "";
let since = 0;
let timer = null;

export const onNews = (fn) => ears.push(fn);
export const trouble = () => (kind ? { text: words[kind][1], since, over: taken } : null);

function tell(next) {
  if (next === kind) return;
  kind = next;
  since = next ? Date.now() : 0;
  for (const fn of ears) fn();
}

function wait(file, job, err) {
  const how = kindOf(err);
  if (!how) throw err;
  // a virus scanner on windows holds a file for a second and then lets go
  const brief = process.platform === "win32" && how === "no" && !kind && !late.has(file);
  late.set(file, job);
  if (!brief) tell(how);
  timer ||= setInterval(again, Number(process.env.MUN_SAVE_MS) || 3000).unref();
  return brief ? null : err;
}

function again() {
  let how = "";
  // each stays in the list until it's saved, or a look in between finds nothing left to save
  for (const [file, job] of [...late]) {
    try {
      if (job.gone) saving(file, () => fs.rmSync(file, { force: true }));
      else if (job.text !== undefined) store(file, job.text, job);
      else append(file, job.more);
      late.delete(file);
    } catch (err) {
      how = kindOf(err) || how;
      if (!kindOf(err)) late.delete(file);
    }
  }
  if (!late.size) {
    clearInterval(timer);
    timer = null;
  }
  tell(taken ? "lost" : late.size ? how || kind : "");
}

// false when something still can't be saved
export function settle() {
  if (late.size) again();
  return !late.size || taken;
}

process.on("exit", () => {
  closing = true;
  finish();
  settle() || console.error(`mun closed before it could save everything. ${words[kind][1]}`);
});

export const write = (file, text, mode = 0o600, sure = false) => store(file, text, { mode, sure });

function store(file, text, { mode, sure, keep, turn }) {
  if (set(file, text, mode, sure)) queue(file, { whole: true, text, mode, keep, turn });
  else if (keep) spare(file, text);
}

export function put(file, text, { mode = 0o600, sure = false, keep = false, turn = 1 } = {}) {
  try {
    store(file, text, { mode, sure, keep, turn });
  } catch (err) {
    return wait(file, { text, mode, sure, keep, turn }, err);
  }
  return null;
}

const going = new Set();

export function drop(file) {
  late.delete(file);
  if (calm()) return cut(file);
  going.add(file);
  line.delete(file);
  after(file, () => going.delete(file) && cut(file));
}

function cut(file) {
  if (loose.has(file)) unspare(file);
  try {
    saving(file, () => fs.rmSync(file, { force: true }));
  } catch (err) {
    wait(file, { gone: true }, err);
  }
}

const ends = new Set();

function ended(file) {
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
  if (!size) return true;
  const fd = fs.openSync(file, "r");
  try {
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] === 10;
  } finally {
    fs.closeSync(fd);
  }
}

// half a line at the end took the next one with it
function append(file, text) {
  saving(file, () => {
    if (!ends.has(file) && !ended(file)) text = `\n${text}`;
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
    try {
      fs.appendFileSync(file, text, { mode: 0o600 });
    } catch (err) {
      try {
        fs.truncateSync(file, size);
      } catch {}
      throw err;
    }
    ends.add(file);
  });
}

export function add(file, text) {
  const job = late.get(file);
  if (going.delete(file)) {
    line.delete(file);
    cut(file);
  }
  if (job?.gone) late.delete(file);
  else if (job?.text !== undefined) return void (job.text += text);
  else if (job) return void (job.more += text);
  try {
    append(file, text);
  } catch (err) {
    wait(file, { more: text }, err);
  }
}

// added lines sat in memory for up to half a minute, and a power cut took them
export function firm(file, turn) {
  if (loose.get(file) === false || line.get(file)?.whole || (!line.has(file) && round.some((job) => job.key === file && job.whole))) return;
  if (!closing) return queue(file, { turn });
  try {
    press(file);
    if (loose.has(file)) solid(file);
  } catch {}
}

// spare copies
const spareOf = (file) => path.join(good, path.relative(home, file));

function spare(file, text) {
  try {
    const to = spareOf(file);
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    write(to, text);
  } catch {}
}

export function unspare(file) {
  loose.delete(file);
  try {
    fs.rmSync(spareOf(file), { recursive: true, force: true });
  } catch {}
}

const hurt = [];
export const damaged = () => hurt;
export const heal = () => hurt.splice(0);
export const wasHurt = (file) => hurt.some((h) => h.full === file && !h.copy);

function open(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw Object.assign(new Error(`mun can't open ${file}. Nothing in it changed. Make sure your account can read that file, then open mun again.`), { code: "unread", cause: err });
  }
}

export const text = (file) => {
  const job = late.get(file);
  if (job?.gone || going.has(file)) return null;
  if (job?.text !== undefined) return job.text;
  const own = open(file);
  return job ? (own || "") + job.more : own;
};

function parse(data, fallback) {
  const x = JSON.parse(data);
  if (fallback !== null && (x === null || typeof x !== typeof fallback || Array.isArray(x) !== Array.isArray(fallback))) throw new Error("not what mun wrote");
  return Array.isArray(x) ? x.filter((v) => v !== null) : x;
}

function second(file, fallback) {
  try {
    const at = spareOf(file);
    const data = fs.readFileSync(at, "utf8");
    return { x: parse(data, fallback), data, at: fs.statSync(at).mtimeMs };
  } catch {
    return null;
  }
}

// a crash mid write left half a file and the next save wiped what was in it
export function read(file, fallback) {
  const data = text(file);
  if (data === null) return fallback;
  try {
    return parse(data, fallback);
  } catch {
    // never flushed, so the power went before anyone was told it was saved
    if (!data.replace(/\0/g, "").trim() && bare(spareOf(file), null) === "") {
      drop(file);
      return fallback;
    }
    const old = second(file, fallback);
    const aside = data.replace(/\0/g, "").trim() ? `${file}.broken-${Date.now()}` : "";
    try {
      if (aside) move(file, aside);
      else fs.rmSync(file, { force: true });
    } catch {}
    hurt.push({ full: file, file: path.relative(home, file).replaceAll("\\", "/"), aside, copy: old?.at || 0 });
    for (const fn of ears) fn();
    if (!old) return fallback;
    put(file, old.data);
    return old.x;
  }
}

const bare = (file, none = "") => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return none;
  }
};

const met = new Set();

// a key taken out by an older mun must leave the copy too
export function kept(file, fallback) {
  const x = read(file, fallback);
  if (met.has(file)) return x;
  met.add(file);
  const now = text(file);
  if (now === null) unspare(file);
  else if (bare(spareOf(file)) !== now) spare(file, now);
  return x;
}
