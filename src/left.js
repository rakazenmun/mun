import * as store from "./store.js";
import * as jobs from "./jobs.js";
import { send } from "./bus.js";
import { rate } from "./rates.js";
import { when } from "../web/left.js";

const GAP = Number(process.env.MUN_LEFT_MS) || 300000;
const NEAR = Number(process.env.MUN_LEFT_NEAR_MS) || GAP * 2;
const readers = new Map();
const tried = new Map();
const timers = new Map();
const reading = new Map();
const bases = new Map();
const rates = new Map();
let all = store.load("left.json", {});

export function reader(provider, fn) {
  readers.set(provider, fn);
}

const running = (id) => store.listAgents().filter((a) => a.keyId === id);

function usual(id) {
  const key = store.getKey(id);
  const models = new Set(running(id).map((a) => a.model));
  return Object.fromEntries([...models].map((m) => [m, [jobs.usual(key, m, false), jobs.usual(key, m, true)]]));
}

export function of(id) {
  const now = Date.now();
  const x = all[id];
  const rows = [...(x?.rows || []), ...(rates.has(id) ? [rates.get(id)] : [])].filter((r) => !r.until || r.until > now);
  return rows.length && store.getKey(id) ? { at: x?.at || now, rows, usual: usual(id) } : null;
}

export function view() {
  const ids = new Set([...Object.keys(all), ...rates.keys()]);
  return Object.fromEntries([...ids].map((id) => [id, of(id)]).filter(([, x]) => x));
}

const tell = () => send({ op: "left", left: view() });

function good(rows) {
  return rows.filter((r) => Number.isFinite(r.used)).map((r) => ({ ...r, used: Math.max(0, r.used), until: Number.isFinite(r.until) ? r.until : 0 }));
}

// the services only say how full the plan is so what a job took is its part of the change between two reads
function share(id, rows) {
  const now = Date.now();
  const old = bases.get(id) || {};
  const next = {};
  for (const r of rows) {
    const b = old[r.id];
    const sum = b ? [...b.use.values()].reduce((n, x) => n + x, 0) : 0;
    const more = b ? r.used - b.used : 0;
    if (!sum || more < 0 || Math.abs(b.until - r.until) > 6e5 || b.first - b.at > NEAR || now - b.last > NEAR) {
      next[r.id] = { at: now, used: r.used, until: r.until, use: new Map() };
      continue;
    }
    for (const [job, n] of b.use) if (job) jobs.share(job, id, r.id, (more * n) / sum);
    next[r.id] = more ? { at: now, used: r.used, until: r.until, use: new Map() } : b;
  }
  bases.set(id, next);
}

export function use(key, job, u) {
  if (!readers.has(key.provider)) return;
  const n = Math.max(0, u.input - (u.cached || 0)) + (u.cached || 0) / 10 + u.output * 5;
  for (const b of Object.values(bases.get(key.id) || {})) {
    if (!b.use.size) b.first = Date.now();
    b.last = Date.now();
    b.use.set(job || "", (b.use.get(job || "") || 0) + n);
  }
  soon(key);
}

export function read(id) {
  if (reading.has(id)) return reading.get(id);
  const key = store.getKey(id);
  const fn = readers.get(key?.provider);
  if (!fn) return Promise.resolve();
  tried.set(id, Date.now());
  const go = (async () => {
    try {
      const got = await fn(key);
      if (!store.getKey(id)) return;
      if (got?.length) {
        const rows = good(got);
        share(id, rows);
        all[id] = { at: Date.now(), rows };
      } else delete all[id];
      store.save("left.json", all);
      tell();
    } catch {}
  })().finally(() => reading.delete(id));
  reading.set(id, go);
  return go;
}

const due = (id) => (tried.get(id) || 0) + GAP - Date.now();

function soon(key) {
  if (timers.has(key.id)) return;
  timers.set(key.id, setTimeout(() => {
    timers.delete(key.id);
    read(key.id);
  }, Math.max(Math.min(GAP, 2000), due(key.id))).unref());
}

export function fresh(key) {
  if (readers.has(key.provider) && due(key.id) <= 0) read(key.id);
}

export const now = (key) => (readers.has(key.provider) && due(key.id) <= 0 ? read(key.id) : reading.get(key.id));

export function look() {
  for (const id of new Set(store.listAgents().map((a) => a.keyId))) {
    const key = store.getKey(id);
    if (key) fresh(key);
  }
}

export async function ends(key) {
  await read(key.id);
  const r = of(key.id)?.rows.find((r) => r.stops && r.until && r.used >= 100);
  return r ? `Your ${r.name.toLowerCase()} resets ${when(r.until)}.` : "";
}

export function patch(id, rows) {
  const now = good(rows);
  if (!now.length) return;
  const x = (all[id] ||= { at: Date.now(), rows: [] });
  x.rows = [...x.rows.map((r) => now.find((n) => n.id === r.id) || r), ...now.filter((n) => !x.rows.some((r) => r.id === n.id))];
  tell();
}

export function forget(id) {
  rates.delete(id);
  bases.delete(id);
  if (!all[id]) return;
  delete all[id];
  store.save("left.json", all);
}

// rate limits
export function heard(id, provider, headers) {
  const r = rate(provider, headers);
  const show = r && r.used >= 50 && r.until > Date.now();
  if (!show && !rates.delete(id)) return;
  if (show) rates.set(id, r);
  tell();
}
