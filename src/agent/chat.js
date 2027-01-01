import * as store from "../store.js";
import { send } from "../bus.js";
import { members, runners, pid, saveInbox, wake, lead } from "./runners.js";
import * as skills from "../skills.js";
import { deliver } from "./inbox.js";
import { talk, named, caught, claim, hear, route, MAX_TALK } from "./router.js";

// two names can look the same and be written in other letters, and a message went to the wrong one
export const plain = (name) => String(name || "").normalize("NFC").replace(/[^\P{Cf}\u200c\u200d]/gu, "").replace(/\s+/g, " ").trim();
const key = (name) => plain(name).replace(/[\u200c\u200d]/g, "").toLowerCase();

export function who(name, p) {
  const n = key(name);
  if (["user", "you", "human"].includes(n)) return "user";
  if (["everyone", "all", "@everyone"].includes(n)) return "everyone";
  // one on its way to the archive kept a message nobody answered, also not after it came back
  const hit = members(p).find((x) => !x.shelving && key(x.data.name) === n);
  return hit ? hit.data.name : null;
}

// mun's own notices show as from mun
export const taken = (name, p) => who(name, p) || String(name).trim().toLowerCase() === "mun";
const hooks = [];

export function onPost(fn) {
  hooks.push(fn);
}

export function tell(id, text, extra = {}) {
  const r = runners.get(id);
  const at = r.seq + 1;
  deliver(r, { id: store.newId(), from: "user", to: r.data.name, text, hop: 0, at: Date.now(), room: false, project: pid(r), ...extra });
  return at;
}

// a failed test comes back as mun's line, so nobody mistakes what it printed for the user's words
export function nudge(id, text, by = "test") {
  const r = runners.get(id);
  r.waits = 0;
  r.inbox.push({ id: store.newId(), from: "mun", to: r.data.name, text, hop: 0, at: Date.now(), room: false, project: pid(r), answer: ["user"], by });
  saveInbox(r, true);
  wake(r);
}

export function unsaid(id, names, project) {
  const all = store.chatLog().filter((m) => (m.project || "main") === project);
  const from = all.findIndex((m) => m.id === id);
  if (from < 0) return;
  const ids = all.slice(from).filter((m) => m.id === id || m.re === id || names.includes(m.from) || (m.from === "user" && names.includes(m.to))).map((m) => m.id);
  store.cutChat(ids);
  send({ op: "unsaid", ids });
}

// an hourly run on an agent that was paused for a weekend came 48 times at once
export function timed(r, said) {
  const text = `(Scheduled) ${said}`;
  if (!r.inbox.some((m) => m.from === "user" && m.text === text)) post({ from: "user", to: r.data.name, text, project: pid(r) });
}

// a command with no name in it needs no router
function runs(text, p) {
  const ask = skills.typed(text);
  const head = lead(p);
  const has = (r) => ask && skills.find(r.data, r.told, ask.name);
  return [head, ...members(p).filter((r) => r !== head)].filter(has).slice(0, 1);
}

export function post({ from, to, text, hop = 0, room = false, files = [], project = "main", task, all: each = false, re, trail, typed, marks, test, once, via }) {
  const target = who(to, project);
  if (!target) return null;
  if (target === from && !["user", "everyone"].includes(target)) return null;
  each = each && from === "user" && target === "everyone";
  if (from === "user") talk[project] = 0;
  for (const hook of hooks) {
    const took = hook({ from, to: target, text: String(text), files, project, all: each, typed, task, marks });
    if (took) return took;
  }
  const msg = { id: store.newId(), from, to: target, text: String(text), hop, at: Date.now(), room: room || target === "everyone", project };
  if (each) Object.assign(msg, { all: true, ask: members(project).map((r) => r.data.name) });
  if (re) msg.re = re;
  if (typed) msg.typed = true;
  if (once) msg.once = once;
  if (via) msg.via = via;
  if (marks) msg.marks = marks;
  if (test) msg.test = test;
  if (files.length) msg.files = files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, image: f.image }));
  if (task) msg.task = task;
  if (trail) Object.assign(msg, trail);
  store.pushChat(msg);
  send({ op: "chat", msg });
  if (target === "everyone" && from === "user") {
    const all = members(project).filter((r) => !r.shelving);
    const called = all.length === 1 || each ? all : named(msg.text, all);
    if (!called.length && typed) called.push(...runs(msg.text, project));
    for (const r of called) {
      for (const m of caught(r)) deliver(r, m, true);
      deliver(r, msg);
    }
    if (called.length === 1) claim(msg, called[0]);
    const others = all.filter((r) => !called.includes(r));
    for (const r of others) hear(r, msg);
    if (!called.length) route(msg, others);
    return msg;
  }
  const r = members(project).find((x) => x.data.name === target);
  if (r) deliver(r, msg);
  // answers to an ask-all stay apart so no agent copies another
  if (msg.room && from !== "user" && !re) {
    talk[project] = (talk[project] || 0) + 1;
    const rest = members(project).filter((x) => x.data.name !== from && x !== r);
    // a message to the user waits for the user even when it names another agent
    // naming an agent skipped the talk limit so agents could keep waking each other
    const called = r || target === "user" || talk[project] > MAX_TALK ? [] : named(msg.text, rest);
    for (const x of called) {
      for (const m of caught(x)) deliver(x, m, true);
      deliver(x, msg);
    }
    if (called.length === 1) claim(msg, called[0]);
    const others = rest.filter((x) => !called.includes(x));
    for (const x of others) hear(x, msg);
    if (!r && target !== "user" && !called.length) route(msg, others);
  }
  return msg;
}
