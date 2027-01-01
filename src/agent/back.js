import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import * as store from "../store.js";
import { send } from "../bus.js";
import { events, full, past, slim } from "./disk.js";
import { addEvent, log, saveHistory, saveInbox, setStatus } from "./runners.js";

const zip = promisify(zlib.gzip);
const unzip = promisify(zlib.gunzip);
const MOST = 30;
const SPACE = 100e6;

const top = (r) => path.join(r.dir, "old");
const all = (r) => store.read(path.join(top(r), "list.json"), []);

async function put(r, row, data) {
  fs.mkdirSync(top(r), { recursive: true });
  const packed = await zip(JSON.stringify(data), { level: 3 });
  fs.writeFileSync(path.join(top(r), `${row.id}.gz`), packed, { mode: 0o600 });
  const list = [...all(r), { ...row, at: Date.now(), size: packed.length }];
  let size = list.reduce((n, x) => n + x.size, 0);
  while (list.length > MOST || (size > SPACE && list.length > 1)) {
    const x = list.shift();
    size -= x.size;
    fs.rmSync(path.join(top(r), `${x.id}.gz`), { force: true });
  }
  store.write(path.join(top(r), "list.json"), JSON.stringify(list));
}

const take = async (r, id) => JSON.parse(await unzip(fs.readFileSync(path.join(top(r), `${id}.gz`))));

const state = (r) => ({ history: r.history, marks: slim(r.marks), told: r.told });

export async function keepOld(r, cut) {
  const ids = Object.fromEntries(r.marks.filter((m) => m.at <= cut).flatMap((m) => m.msgs.map((x) => [x.id, m.time || x.at])));
  if (Object.keys(ids).length) await put(r, { id: store.newId(), ids }, state(r)).catch(() => {});
}

export const forgetOld = (r) => fs.rmSync(top(r), { recursive: true, force: true });

export const saved = (r, id) => all(r).some((x) => x.id === id);

// spot
function markOf(r, msg) {
  const mark = r.marks.find((m) => m.msgs.some((x) => x.id === msg));
  if (mark) return { at: mark.time };
  const old = all(r).findLast((x) => x.ids?.[msg]);
  return old && { at: old.ids[msg], file: old.id };
}

export function find(r, n) {
  const list = past(r);
  const asked = list.find((e) => e.n === n && e.type === "msg");
  if (!asked) throw new Error("That message is gone.");
  const into = (e) => e.type === "msg" && e.dir === "in" && e.msg;
  const ev = into(asked) ? asked : list.find((e) => e.n > n && into(e));
  if (!ev) throw new Error("Nothing came after this message, so there's nothing to go back from.");
  if (r.inbox.some((m) => m.id === ev.msg)) throw new Error(`${r.data.name} hasn't read that message yet.`);
  const hit = markOf(r, ev.msg);
  if (!hit) throw new Error("That message is too old. mun doesn't have what it needs to go back there anymore.");
  const at = hit.at || ev.at;
  const same = new Set(r.marks.find((m) => m.msgs.some((x) => x.id === ev.msg))?.msgs.map((m) => m.id));
  const stays = (e) => e.n < ev.n || (e.at < at && !same.has(e.msg));
  return { ev, at, file: hit.file, stays, gone: list.filter((e) => !stays(e)) };
}

// new ones that came in while it stopped
const came = (r) => {
  const ids = new Set(r.inbox.map((m) => m.id));
  return { msgs: r.inbox, has: (e) => ids.has(e.msg) };
};

function trim(r, { history, marks, told, msg }) {
  const mark = marks.find((m) => m.msgs.some((x) => x.id === msg));
  history = history.slice(0, mark.at);
  if (mark.last) history[mark.at - 1] = mark.last;
  Object.assign(r, { history, marks: marks.slice(0, marks.indexOf(mark)), told: { ...r.told, dirs: told.dirs || r.told.dirs, files: mark.told || {}, skills: mark.skills || {}, used: mark.used } });
  r.inbox = mark.msgs.slice(0, mark.msgs.findIndex((x) => x.id === msg));
}

function settle(r, id, text, kept) {
  addEvent(r, { type: "note", text, back: id });
  if (kept.length) r.told.kept = kept;
  else delete r.told.kept;
  Object.assign(r, { roster: null, memo: null, help: null, sumAt: 0, again: false, cut: false, planned: false, owe: undefined, ask: null, room: false, fail: null, kept: undefined, waits: 0 });
  saveHistory(r);
  saveInbox(r);
  log(r, { kind: "note", text });
  setStatus(r, "idle");
  send({ op: "cleared", agentId: r.data.id });
}

export async function pack(r, id) {
  const file = path.join(r.dir, "events.jsonl");
  await put(r, { id }, { ...state(r), events: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "" });
}

export async function cut(r, n) {
  const at = find(r, n);
  const old = at.file && (await take(r, at.file));
  return (id, text, kept) => {
    const late = came(r);
    const left = past(r).filter((e) => at.stays(e) || late.has(e));
    trim(r, { ...(old ? { ...old, marks: full(old.marks) } : r), msg: at.ev.msg });
    r.inbox.push(...late.msgs);
    store.write(path.join(r.dir, "events.jsonl"), left.map((e) => JSON.stringify(e) + "\n").join(""));
    r.events = left.slice(-400);
    settle(r, id, text, kept);
    return late.msgs.length;
  };
}

export async function bring(r, from) {
  const was = await take(r, from);
  return (id, text, kept) => {
    const late = came(r);
    const fresh = past(r).filter(late.has);
    Object.assign(r, { history: was.history, marks: full(was.marks), told: was.told });
    store.write(path.join(r.dir, "events.jsonl"), was.events + fresh.map((e) => JSON.stringify(e) + "\n").join(""));
    r.events = events(path.join(r.dir, "events.jsonl"), 400);
    settle(r, id, text, kept);
    return late.msgs.length;
  };
}

export const newer = (r, id) => {
  const list = past(r);
  const note = list.findLast((e) => e.back === id);
  return note ? list.filter((e) => e.n > note.n) : [];
};
