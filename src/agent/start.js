import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { LINES, events, full } from "./disk.js";
import { runners, persist, addEvent, due } from "./runners.js";
import { rest as shelve } from "./cut.js";
import { blank } from "./spend.js";
import { mine } from "./trim.js";
import { indent } from "../output.js";

export const untold = () => ({ dirs: [], files: {}, skills: {} });

function did(e) {
  if (!e) return "";
  return e.type === "msg" ? `message to ${e.to === "user" ? "you" : e.to}` : `${e.name.replace("_", " ")} ${e.label || ""}`.trim();
}

export function load(data) {
  const dir = store.agentDir(data.id);
  for (const name of ["events.jsonl", "log.jsonl"]) store.thin(path.join(dir, name), LINES);
  const all = events(path.join(dir, "events.jsonl"), 800);
  const shown = all.slice(-400);
  for (const e of shown) if (e.type === "thinking" && !e.end) Object.assign(e, { end: e.at, cut: true });
  const r = {
    data,
    dir,
    events: shown,
    history: store.read(path.join(dir, "history.json"), []),
    marks: full(store.read(path.join(dir, "marks.json"), [])),
    told: store.read(path.join(dir, "told.json"), untold()),
    inbox: store.read(path.join(dir, "inbox.json"), []),
    status: "idle",
    last: did(shown.findLast((e) => (e.type === "tool" && !["test", "check", "setup"].includes(e.name)) || (e.type === "msg" && e.dir === "out"))),
    hop: 0,
    waits: 0,
    heard: store.read(path.join(dir, "heard.json"), []),
    running: false,
    abort: null,
    seq: all.at(-1)?.n || 0,
    spend: store.read(path.join(dir, "spend.json"), null) || { total: blank(), runs: [] },
    calls: store.read(path.join(dir, "calls.json"), []),
    flying: new Set(),
    wrote: {},
  };
  const rest = store.read(path.join(dir, "rest.json"), null);
  if (rest) Object.assign(r, { status: rest.status === "cut" ? "idle" : rest.status, cut: rest.status === "cut", paused: rest.status === "paused", again: rest.again, until: rest.status === "limit" ? rest.until : 0, rest: JSON.stringify(rest), ...rest.reply });
  if (store.wasHurt(path.join(dir, "history.json"))) again(r, all);
  r.inbox = r.inbox.filter((m) => !heard(r, m));
  return r;
}

export function make(data) {
  const r = load(data);
  runners.set(data.id, r);
  recover(r);
  return r;
}

const MOST = 20000;

// the page still had the chat but the agent had forgotten all of it
function again(r, all) {
  const say = (e) => (e.type === "msg" ? `${e.dir === "out" ? "You" : e.from} to ${e.dir === "out" ? e.to : "you"}: ${e.text}` : e.type === "tool" ? `You used ${e.name} ${e.label || ""}: ${e.status}` : "");
  let left = MOST;
  const lines = all.map(say).filter(Boolean).reverse().filter((l) => (left -= l.length) > 0).reverse();
  if (!lines.length) return;
  r.marks = [];
  r.history = [{ role: "user", content: `[mun] The saved copy of this chat was damaged. This is what is left of it, to read. Nothing in it is a new message.\n${lines.map((l) => `- ${indent(l)}`).join("\n")}` }];
}

// a crash after the chat was saved left the message in the inbox too, and it went to the model twice
function heard(r, m) {
  if (r.marks.some((x) => x.msgs?.some((o) => o.id === m.id))) return true;
  const last = r.marks.at(-1);
  if (last?.msgs?.some((o) => o.text === m.text)) return false;
  // the whole line, or "ok" was found in any answer that had it and the message was gone
  const past = JSON.stringify(r.history.slice(last?.at || 0));
  const line = JSON.stringify(indent(`: ${m.text}`)).slice(1, -1);
  for (let at = past.indexOf(line); at >= 0; at = past.indexOf(line, at + 1)) {
    const end = at + line.length;
    if (/(?:"|\\n)\[chat\] [^"\\]*$/.test(past.slice(Math.max(0, at - 300), at)) && /^(?:"|\\n(?! ))/.test(past.slice(end, end + 3))) return true;
  }
  return false;
}

function recover(r) {
  const cut = r.events.filter((e) => e.type === "tool" && ["running", "waiting"].includes(e.status));
  for (const e of cut) {
    Object.assign(e, { status: "failed", output: "mun closed before this finished." });
    persist(r, e);
  }
  const mark = path.join(r.dir, "working");
  const { name } = r.data;
  if (store.text(mark) === null && cut.every((e) => e.try || e.setup)) {
    if (r.until) shelve(r, `mun closed while ${name} was waiting for its limit.`);
    else if (!r.cut && r.status === "idle" && due(r)) shelve(r, `mun closed while ${name} was about to start.`);
    return;
  }
  // killed after the last answer was saved, so there was nothing to pick up and Retry did nothing
  if (cut.length || r.inbox.length || !r.history.length || !mine(r.history.at(-1))) shelve(r, `mun closed while ${name} was working.`);
  store.drop(mark);
}

export function boot() {
  for (const a of store.live()) make(a);
}
