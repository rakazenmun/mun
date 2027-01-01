import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { stat } from "../look.js";

const dir = path.join(store.home, "looking");
const SPARE = 5e8;
const BIG = 2e7;
const TRIES = 3;
const { COPYFILE_FICLONE_FORCE } = fs.constants;
const open = new Set();
let turn = 0;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const gone = (at) => fs.rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

export const sizeText = (n) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);

// copy
function stamp(file) {
  const s = stat(file);
  return s ? `${s.ino} ${s.size} ${s.mtimeMs}` : "";
}

function head(file) {
  try {
    const fd = fs.openSync(file, "r");
    const data = Buffer.alloc(32);
    try {
      return data.toString("hex", 0, fs.readSync(fd, data, 0, 32, 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

async function dup(from, to) {
  try {
    await fs.promises.copyFile(from, to, COPYFILE_FICLONE_FORCE);
  } catch {
    const { size } = await fs.promises.stat(from);
    const { bavail, bsize } = await fs.promises.statfs(dir);
    if (size + SPARE > bavail * bsize) throw Object.assign(new Error(`It's ${sizeText(size)}, and this disk is too full for the copy mun reads.`), { say: true });
    await fs.promises.copyFile(from, to);
  }
  await fs.promises.chmod(to, 0o600);
}

// the other app can be writing while this copies
async function take(file, to) {
  for (let n = 1; ; n++) {
    const was = [stamp(file), head(`${file}-wal`)].join();
    for (const end of ["", "-wal", "-journal"]) {
      fs.rmSync(to + end, { force: true });
      if (!end || fs.existsSync(file + end)) await dup(file + end, to + end);
    }
    if (was === [stamp(file), head(`${file}-wal`)].join()) return true;
    if (n === TRIES) return false;
    await wait(300);
  }
}

// open
const text = (v) => (typeof v === "string" ? v : v ? Buffer.from(v).toString("utf8") : "");

export async function borrow(file) {
  if (!fs.statSync(file).isFile()) throw new Error("not a file");
  const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
  if (!DatabaseSync) throw Object.assign(new Error("This copy of Node is too old to open them. Use the mun app, or Node 22.13 or newer."), { say: true });
  if (!open.size) gone(dir);
  const mine = path.join(dir, `${process.pid}-${++turn}`);
  fs.mkdirSync(mine, { recursive: true, mode: 0o700 });
  let db;
  const close = () => {
    open.delete(close);
    try {
      db?.close();
    } catch {}
    gone(mine);
  };
  open.add(close);
  try {
    const to = path.join(mine, "copy.db");
    const steady = await take(file, to);
    db = new DatabaseSync(to);
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON");
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    const asks = new Map();
    const ask = (sql) => asks.get(sql) || asks.set(sql, db.prepare(sql)).get(sql);
    return {
      steady,
      close,
      has: (table) => tables.has(table),
      get(table, key) {
        if (!tables.has(table)) return undefined;
        const r = ask(`SELECT octet_length(value) AS n, CASE WHEN octet_length(value) <= ${BIG} THEN value END AS v FROM ${table} WHERE key = ?`).get(key);
        return r && (r.n > BIG ? null : text(r.v));
      },
      keys: (table, start) => (tables.has(table) ? ask(`SELECT key FROM ${table} WHERE key >= ? AND key < ? ORDER BY key`).all(`${start}:`, `${start};`).map((r) => text(r.key)) : []),
    };
  } catch (err) {
    close();
    throw err;
  }
}

export const drop = () => [...open].forEach((close) => close());

export function sweep() {
  drop();
  gone(dir);
}
