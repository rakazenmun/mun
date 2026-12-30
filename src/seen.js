import crypto from "node:crypto";
import path from "node:path";
import * as store from "./store.js";
import { list } from "./undo.js";
import { roots } from "./roots.js";

const MOST = 1000;
const STALE = "-";
const loose = process.platform !== "linux";
const seen = new Map();
const dirty = new Set();
const jobs = new Set();

const keyOf = (p) => (loose ? p.normalize().toLowerCase() : p);
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");
const file = (id) => path.join(store.agentDir(id), "seen.json");

function of(id) {
  if (!seen.has(id)) seen.set(id, new Map(store.read(file(id), [])));
  return seen.get(id);
}

function save(id) {
  if (!store.getAgentData(id) || dirty.has(id)) return;
  dirty.add(id);
  setImmediate(() => {
    dirty.delete(id);
    if (store.getAgentData(id)) store.put(file(id), JSON.stringify([...of(id)]));
  });
}

function set(id, key, sha) {
  const all = of(id);
  all.delete(key);
  all.set(key, sha);
  if (all.size > MOST) all.delete(all.keys().next().value);
  save(id);
}

export const saw = (agent, full, data) => set(agent.id, keyOf(full), hash(data));

export function forget(id) {
  of(id).clear();
  save(id);
}

// who changed each file last, from what mun keeps for undo
function lasts(me) {
  const out = new Map();
  for (const a of store.listAgents()) for (const c of list(a.id)) {
    if (c.undone || c.tool === "part" || (a.id === me?.id && c.at >= me.from)) continue;
    for (const f of c.files) {
      const key = keyOf(f.path);
      if (!(out.get(key)?.at > c.at)) out.set(key, { id: a.id, name: a.name, at: c.at, sha: f.after });
    }
  }
  return out;
}

// an edit or a command can change a file whose newest text the agent never saw
function own(id, key, before, after, last) {
  const was = of(id).get(key);
  if (was === before && was) set(id, key, after || STALE);
  else if (was === undefined && before && ![undefined, id].includes(last().get(key)?.id)) set(id, key, STALE);
}

// an undo of the agent's own change puts back what it already knew
export function undone(id, files) {
  for (const f of files) {
    const key = keyOf(f.path);
    if (of(id).get(key) !== f.after) continue;
    if (f.before) set(id, key, f.before);
    else of(id).delete(key), save(id);
  }
}

const once = (fn) => {
  let got;
  return () => (got ||= fn());
};

export const edited = (agent, full, before, after) => own(agent.id, keyOf(full), hash(before), hash(after), lasts);

export function job(agent, from = Date.now()) {
  const me = { id: agent.id, folders: roots(agent).map((r) => r.folder), from, to: Infinity };
  jobs.add(me);
  return (files = []) => {
    me.to = Date.now();
    const others = [...jobs].some((x) => x.id !== me.id && x.to >= me.from && x.folders.some((a) => me.folders.some((b) => store.under(a, b) || store.under(b, a))));
    const start = Math.min(...[...jobs].filter((x) => x.to === Infinity).map((x) => x.from));
    for (const x of jobs) if (x.to < start) jobs.delete(x);
    if (others) return;
    const last = once(() => lasts(me));
    for (const f of files) {
      const key = keyOf(f.path);
      const l = of(me.id).has(key) && last().get(key);
      if (l && l.id !== me.id && l.at >= me.from) continue;
      own(me.id, key, f.before, f.after, last);
    }
  };
}

export function clash(agent, full, show, data) {
  const was = of(agent.id).get(keyOf(full));
  const sha = hash(data);
  if (was === sha) return "";
  const last = lasts().get(keyOf(full));
  const other = last && last.id !== agent.id && last;
  if (was === undefined && !other) return "";
  const who = other?.sha === sha ? other.name : "";
  if (was === undefined || was === STALE) return `${who ? `${who} wrote ${show}` : `Someone else changed ${show}`} and you haven't read that version, so nothing was written. Read it with read_file, then write it with their work kept.`;
  return `${who ? `${who} changed ${show}` : `${show} changed`} after you last read it, so nothing was written. Read it again with read_file, then write it with those changes kept.`;
}
