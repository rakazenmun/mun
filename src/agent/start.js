import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { safe, LINES, events, full } from "./disk.js";
import { runners, persist, addEvent } from "./runners.js";
import { blank } from "./spend.js";
import { hold } from "./limits.js";

export const untold = () => ({ dirs: [], files: {}, skills: {} });

function did(e) {
  if (!e) return "";
  return e.type === "msg" ? `message to ${e.to === "user" ? "you" : e.to}` : `${e.name.replace("_", " ")} ${e.label || ""}`.trim();
}

export function make(data) {
  const dir = store.agentDir(data.id);
  for (const name of ["events.jsonl", "log.jsonl"]) safe(() => store.thin(path.join(dir, name), LINES));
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
  runners.set(data.id, r);
  const rest = store.read(path.join(dir, "rest.json"), null);
  if (rest) Object.assign(r, { status: rest.status, paused: rest.status === "paused", again: rest.again, until: rest.status === "limit" ? rest.until : 0, rest: JSON.stringify(rest), ...rest.reply });
  recover(r);
  return r;
}

function recover(r) {
  const cut = r.events.filter((e) => e.type === "tool" && ["running", "waiting"].includes(e.status));
  for (const e of cut) {
    Object.assign(e, { status: "failed", output: "mun closed before this finished." });
    persist(r, e);
  }
  const mark = path.join(r.dir, "working");
  if (!fs.existsSync(mark) && cut.every((e) => e.try || e.setup)) return;
  fs.rmSync(mark, { force: true });
  if (r.paused) return (r.again = true);
  Object.assign(r, { status: "error", last: "mun closed" });
  addEvent(r, { type: "error", text: `mun closed while ${r.data.name} was working. Press Retry to pick up where it stopped.` });
}

export function boot(quiet) {
  for (const a of store.listAgents()) {
    const r = make(a);
    const key = !quiet && r.until && store.getKey(a.keyId);
    if (key) hold(key, a.model, Math.max(r.until, Date.now() + 3000));
  }
}
