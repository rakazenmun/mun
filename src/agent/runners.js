import path from "node:path";
import * as store from "../store.js";
import { send } from "../bus.js";
import * as box from "../box.js";
import { append, keep, slim } from "./disk.js";
import { roots } from "../roots.js";
import { ended } from "../ends.js";

export const MAX_HOP = 10;

// a running agent took every message, so over-hop chatter kept it going forever
export const due = (r) => r.inbox.some((m) => m.from === "user" || m.hop <= MAX_HOP);
export const runners = new Map();

export function get(id) {
  return runners.get(id);
}

export const pid = (r) => r.data.project || "main";

// a racer spends from the agent it stands in for
export const payer = (r) => (r.data.as && runners.get(r.data.as)) || r;

export function members(p) {
  return [...runners.values()].filter((x) => pid(x) === p);
}

export const spenders = (p) => [...runners.values()].filter((x) => pid(payer(x)) === p);

export const crew = (r) => members(pid(r));

export function lead(p) {
  const all = members(p);
  return all.find((x) => x.data.lead) || all[0];
}

export const isLocal = (r) => ["ollama", "lmstudio"].includes(store.getKey(r.data.keyId)?.provider);
export const gone = (r) => runners.get(r.data.id) !== r;

// saves
export function persist(r, ev) {
  const keep = { ...ev };
  if (keep.output && keep.output.length > 4000) keep.output = keep.output.slice(0, 4000) + "…";
  append(r, "events.jsonl", keep);
  if (ev.type === "msg" && ev.from === "user") store.firm(path.join(r.dir, "events.jsonl"), 0);
}

export function saveHistory(r) {
  // until it's safe, a message it took in is only safe in the inbox
  const turn = store.behind(path.join(r.dir, "inbox.json")) ? 0 : 1;
  const lost = [keep(r, "history.json", r.history, { sure: true, turn }), keep(r, "marks.json", slim(r.marks)), keep(r, "told.json", r.told)].find(Boolean);
  if (lost) throw lost;
  saveInbox(r);
}

// what comes in is flushed before the rest, and what went after it
export function saveInbox(r, came) {
  if (r.inbox.length) keep(r, "inbox.json", r.inbox, { sure: true, turn: came ? 0 : 2 });
  else store.drop(path.join(r.dir, "inbox.json"));
}

// a job that was paused or waiting for a limit was dropped when mun closed
const reply = ["owe", "back", "asker", "ask", "room", "hop", "worked", "debating"];

function saveRest(r) {
  const how = ["paused", "limit", "budget"].includes(r.status) ? r.status : r.cut && "cut";
  const rest = how ? JSON.stringify({ status: how, until: r.until || 0, again: !!(r.again || r.running), reply: Object.fromEntries(reply.map((k) => [k, r[k]])) }) : "";
  if (rest === (r.rest || "")) return;
  r.rest = rest;
  const file = path.join(r.dir, "rest.json");
  if (rest) store.put(file, rest);
  else store.drop(file);
}

// news
export function summary(r) {
  const key = store.getKey(r.data.keyId);
  return { ...r.data, words: undefined, ...(r.data.more?.length && { repos: roots(r.data) }), lead: lead(pid(r)) === r, paused: !!r.paused, provider: key?.provider, keyLabel: key?.label, free: !!key?.free, status: r.status, line: !!r.line, cut: !!r.cut, held: box.holding(r.data.id), last: r.last, since: r.since || 0, ended: ended(r), now: r.now || null, fail: r.fail || null, queued: r.inbox.length, until: r.until || 0, spent: r.spend.total };
}

export function sendAll() {
  for (const r of runners.values()) send({ op: "agent", agent: summary(r) });
}

export function all() {
  return [...runners.values()].filter((r) => !r.data.race && !r.data.boss).map(summary);
}

export function setStatus(r, status) {
  if (r.status !== status) r.since = Date.now();
  // the time you took to answer isn't time the command took
  if (r.now && r.status === "waiting" && status === "working") r.now = { ...r.now, at: Date.now() };
  r.status = status;
  if (gone(r)) return;
  saveRest(r);
  send({ op: "agent", agent: summary(r) });
}

export const goOn = (r) => setStatus(r, r.paused ? "paused" : "working");
export function setNow(r, kind, more) {
  r.now = kind ? { kind, at: Date.now(), ...more } : null;
  if (!gone(r)) send({ op: "now", agentId: r.data.id, now: r.now, fail: r.fail || null });
}

export function addEvent(r, ev, open = false) {
  ev.n = ++r.seq;
  ev.at = Date.now();
  ev.agentId = r.data.id;
  r.events.push(ev);
  if (r.events.length > 600) r.events.splice(0, r.events.length - 600);
  // hundreds of whole files in memory made the agent's page tens of MB
  const old = r.events.at(-40);
  if (old?.output?.length > 4000 && !["running", "waiting"].includes(old.status)) old.output = old.output.slice(0, 4000) + "…";
  if (!open) persist(r, ev);
  send({ op: "event", event: ev });
  if (ev.type === "goal") send({ op: "ended", agentId: ev.agentId, ended: ended(r) });
  return ev;
}

export function updateEvent(r, ev, done = true) {
  if (!r.events.includes(ev)) return;
  send({ op: "event", event: ev });
  if (done) persist(r, ev);
}

export function log(r, entry) {
  const line = { at: Date.now(), ...entry };
  if (line.text?.length > 2000) line.text = line.text.slice(0, 2000) + "…";
  if (line.output?.length > 600) line.output = line.output.slice(0, 600) + "…";
  append(r, "log.jsonl", line);
  send({ op: "log", agentId: r.data.id, entry: line });
}

// later
let start;
export const onWake = (fn) => (start = fn);
export const wake = (r) => start(r);
let changed = async () => "";
export const onChanged = (fn) => (changed = fn);
export const afterChange = (r, signal, edits) => changed(r, signal, edits);
