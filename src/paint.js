import crypto from "node:crypto";
import { Worker } from "node:worker_threads";
import { newId } from "./store.js";
import { langOf } from "./paint/langs.js";

const LIMIT = Number(process.env.MUN_PAINT_LIMIT) || 6000;
const REST = 60000;
const LONG = 2.5e6;
const WIDE = 5000;
const ROOM = 60e6;
const DONE = 20;
const MOST = 1000;

export const sides = Symbol("sides");

const held = new Map();
let size = 0;

export function hold(file, out) {
  const both = out[sides];
  const lang = langOf(file);
  if (!both || !out.lines?.length || !lang || both.some((b) => b.length > LONG)) return out;
  const id = newId();
  const bytes = both[0].length + both[1].length + 1000;
  held.set(id, { lang, both, rows: out.lines, bytes });
  size += bytes;
  for (const [k, x] of held) {
    if (size <= ROOM || k === id) break;
    held.delete(k);
    size -= x.bytes;
  }
  return { ...out, paint: id };
}

export function whole(file, { text, ...more }) {
  if (!text) return { text, ...more };
  const lines = text.split("\n").map((text, i) => ({ t: " ", text, a: i + 1, b: i + 1 }));
  return { text, ...more, paint: hold(file, { lines, [sides]: [Buffer.alloc(0), Buffer.from(text)] }).paint };
}

// worker
const jobs = new Map();
const bad = new Set();
const done = new Map();
let worker = null;
let rest = null;
let count = 0;

function end() {
  worker?.terminate();
  worker = null;
  const all = [...jobs.values()];
  jobs.clear();
  for (const go of all) go(null);
}

function open() {
  if (worker) return worker;
  const mine = (worker = new Worker(new URL("./paint/worker.js", import.meta.url), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 512 } }));
  mine.on("message", ({ id, rows }) => jobs.get(id)?.(rows));
  mine.on("error", () => mine === worker && end());
  mine.unref();
  return mine;
}

const line = [];
let busy = false;

function next() {
  if (busy || !line.length) return;
  busy = true;
  line.sort((a, b) => a.text.length - b.text.length);
  const { key, lang, text, go } = line.shift();
  clearTimeout(rest);
  const id = ++count;
  const late = setTimeout(end, LIMIT);
  jobs.set(id, (rows) => {
    clearTimeout(late);
    jobs.delete(id);
    if (!rows) bad.add(key);
    go(rows);
    busy = false;
    rest = setTimeout(end, REST).unref();
    next();
  });
  open().postMessage({ id, lang, text });
}

function ask(key, lang, text) {
  if (bad.has(key)) return null;
  return new Promise((go) => {
    line.push({ key, lang, text, go });
    next();
  });
}

function colors(lang, data) {
  const text = data.toString("utf8").replace(/^\ufeff/, "");
  if (!text) return [];
  const key = `${lang} ${crypto.createHash("sha256").update(text).digest("base64")}`;
  const old = done.get(key);
  done.delete(key);
  const now = old || ask(key, lang, text);
  done.set(key, now);
  if (done.size > DONE) done.delete(done.keys().next().value);
  return now;
}

export async function rows(id, from, to) {
  const x = held.get(id);
  if (!x) return { rows: null };
  held.delete(id);
  held.set(id, x);
  const part = x.rows.slice(from, Math.min(to, from + MOST));
  const uses = (t) => part.some((l) => (t ? l.t === "-" : ["+", " "].includes(l.t)));
  const [a, b] = await Promise.all([uses(true) ? colors(x.lang, x.both[0]) : [], uses(false) ? colors(x.lang, x.both[1]) : []]);
  if (!a || !b) return { rows: null };
  return { rows: part.map((l) => (l.t === "gap" || l.text.length > WIDE ? 0 : (l.t === "-" ? a[l.a - 1] : b[l.b - 1]) || 0)) };
}
