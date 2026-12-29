import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { drop as forget } from "./copy.js";

const dir = path.join(store.home, "old");
const at = (name) => path.join(dir, name);
const index = at("index.json");
const words = at("words.txt");
const rowsAt = (id) => at(`${id}.jsonl`);

let chats = null;
let stale = false;
let reading = 0;
let turn = 0;
let dirty = null;

// index
export function all() {
  if (chats) return chats;
  chats = store.read(index, []).filter((c) => /^\w+$/.test(c.id) && fs.existsSync(rowsAt(c.id)));
  const known = new Set(chats.map((c) => `${c.id}.jsonl`));
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (/^\w+\.jsonl$/.test(f) && !known.has(f)) back(f.slice(0, -6));
  return chats;
}

function back(id) {
  const [info] = part(id, -1, 1);
  if (!info?.key) return fs.rmSync(rowsAt(id), { force: true });
  const twin = chats.find((c) => c.key === info.key);
  if (twin?.added >= info.added) return fs.rmSync(rowsAt(id), { force: true });
  if (twin) drop(twin);
  chats.push({ id, ...info, from: 0, size: 0 });
  stale = true;
  later();
}

export const get = (id) => all().find((c) => c.id === id);

export function flush() {
  if (!dirty) return;
  clearTimeout(dirty);
  dirty = null;
  store.put(index, JSON.stringify(chats));
}

const later = () => (dirty ||= setTimeout(flush, 1000));
process.on("exit", () => {
  forget();
  flush();
});

// words
const flat = (text) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
const wordsOf = (rows) => Buffer.from(rows.map((r) => `${flat(r.k ? `${r.k} ${r.t}` : r.t)}\n`).join(""));
const size = () => fs.statSync(words, { throwIfNoEntry: false })?.size || 0;
const end = () => all().reduce((n, c) => Math.max(n, c.from + c.size), 0);

function add(c, rows) {
  const data = wordsOf(rows);
  c.from = end();
  c.size = data.length;
  const fd = fs.openSync(words, fs.existsSync(words) ? "r+" : "w", 0o600);
  try {
    fs.writeSync(fd, data, 0, data.length, c.from);
  } finally {
    fs.closeSync(fd);
  }
}

function blank(c) {
  if (!fs.existsSync(words)) return;
  const fd = fs.openSync(words, "r+");
  try {
    fs.writeSync(fd, Buffer.alloc(c.size), 0, c.size, c.from);
  } finally {
    fs.closeSync(fd);
  }
}

const breathe = () => new Promise((r) => setImmediate(r));

export async function tidy(force) {
  const live = all().reduce((n, c) => n + c.size, 0);
  if (reading || (!force && size() <= live * 2 + 1e6)) return;
  const mine = ++turn;
  const tmp = `${words}.${mine}.tmp`;
  const fd = fs.openSync(tmp, "w", 0o600);
  const spots = [];
  let from = 0;
  try {
    for (const c of [...chats]) {
      if (mine !== turn) break;
      const data = wordsOf(part(c.id, 0, c.n));
      fs.writeSync(fd, data);
      spots.push([c, from, data.length]);
      from += data.length;
      await breathe();
    }
  } finally {
    fs.closeSync(fd);
  }
  if (mine !== turn || reading) return fs.rmSync(tmp, { force: true });
  store.move(tmp, words);
  for (const [c, a, b] of spots) Object.assign(c, { from: a, size: b });
  stale = false;
  later();
  flush();
}

// chats
const linesOf = (id) => fs.readFileSync(rowsAt(id), "utf8").split("\n");
export const part = (id, from, count) => linesOf(id).slice(from + 1, from + 1 + count).flatMap((l) => store.rows(l));

export function some(id, ns) {
  const list = linesOf(id);
  return ns.map((n) => store.rows(list[n + 1] || "")[0]);
}

export function put(info, list) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const old = all().find((c) => c.key === info.key);
  const about = { ...info, n: list.length, added: Date.now() };
  const c = { id: store.newId(), ...about };
  store.write(rowsAt(c.id), [about, ...list].map((r) => JSON.stringify(r)).join("\n"));
  turn++;
  add(c, list);
  if (old) drop(old);
  chats.push(c);
  later();
  return c;
}

function drop(c) {
  turn++;
  blank(c);
  chats = chats.filter((x) => x !== c);
  fs.rmSync(rowsAt(c.id), { force: true });
}

export function remove(id) {
  const c = get(id);
  if (!c) throw new Error("That chat is gone.");
  drop(c);
  later();
  flush();
  tidy().catch(() => {});
}

export function clear() {
  turn++;
  chats = [];
  clearTimeout(dirty);
  dirty = null;
  fs.rmSync(dir, { recursive: true, force: true });
}

// search
export function matcher(text) {
  const list = [...new Set(flat(String(text)).trim().split(" ").filter(Boolean))].slice(0, 12).sort((a, b) => b.length - a.length);
  return { list, hit: (t) => list.length > 0 && list.every((w) => t.includes(w)), flat };
}

function look(data, need, m, most) {
  const out = [];
  let n = 0;
  let from = 0;
  for (let i = data.indexOf(need); i >= 0; i = data.indexOf(need, from)) {
    const a = data.lastIndexOf(10, i) + 1;
    const b = data.indexOf(10, i);
    if (b < 0) break;
    for (let k = data.indexOf(10, from); k >= 0 && k < a; k = data.indexOf(10, k + 1)) n++;
    if (m.list.length === 1 || m.hit(data.toString("utf8", a, b))) out.push(n);
    if (out.length > most) out.shift();
    n++;
    from = b + 1;
  }
  return out;
}

export async function find(m, most) {
  const list = [...all()].sort((a, b) => b.end - a.end);
  if (!list.length || !m.list.length) return [];
  if (stale || size() < end()) await tidy(true);
  const need = Buffer.from(m.list[0]);
  const out = [];
  const fd = fs.openSync(words, "r");
  reading++;
  try {
    let data = Buffer.alloc(1 << 20);
    let since = performance.now();
    for (const c of list) {
      if (data.length < c.size) data = Buffer.alloc(c.size);
      const got = fs.readSync(fd, data, 0, c.size, c.from);
      const hits = look(data.subarray(0, got), need, m, 5);
      const named = m.hit(flat(`${c.title} ${c.folder}`));
      if (hits.length || named) out.push({ c, hits });
      if (out.length >= most) break;
      if (performance.now() - since < 12) continue;
      await breathe();
      since = performance.now();
    }
  } finally {
    reading--;
    fs.closeSync(fd);
  }
  return out;
}
