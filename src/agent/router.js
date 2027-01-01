import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { send, clean } from "../bus.js";
import { provider } from "../providers/index.js";
import { explain } from "../errors.js";
import { called, small, old } from "../picks.js";
import * as good from "../good.js";
import { calls as talksTo } from "../../web/md.js";
import { oopsModel } from "../log.js";
import { words } from "../hide.js";
import { indent } from "../output.js";
import { keep } from "./disk.js";
import { lead, log, addEvent, wake, members } from "./runners.js";
import { over, turn, count } from "./spend.js";
import { AGAIN, held, hold } from "./limits.js";
import { deliver } from "./inbox.js";
import { leaving } from "./cut.js";
import { pulling } from "../pull.js";

export const MAX_TALK = 12;
export const talk = {};
let routing = Promise.resolve();

export function warn(project, text, extra = {}) {
  const msg = { id: store.newId(), from: "mun", to: "user", text, hop: 0, at: Date.now(), room: false, project, ...extra };
  store.pushChat(msg);
  send({ op: "chat", msg });
}

export function hear(r, msg) {
  r.heard.push(msg);
  if (r.heard.length > 30) r.heard.splice(0, r.heard.length - 30);
  keep(r, "heard.json", r.heard);
}

export function unhear(r, id) {
  if (!r.heard.some((m) => m.id === id)) return;
  r.heard = r.heard.filter((m) => m.id !== id);
  keep(r, "heard.json", r.heard);
}

export function caught(r) {
  if (r.heard.length) store.drop(path.join(r.dir, "heard.json"));
  return r.heard.splice(0);
}

const told = new Set();
const moving = new Map();
export const waiting = () => [...moving.values()];

function show(p) {
  if (p.on) moving.set(p.id, p);
  else moving.delete(p.id);
  send(p);
}

export function route(msg, list) {
  if (!list.length) return;
  const { keyId, model } = store.settings().router?.keyId ? store.settings().router : lead(msg.project).data;
  const local = store.getKey(keyId)?.provider === "ollama";
  const tell = (gets) => show({ op: "routing", project: msg.project, id: msg.id, on: true, at: Date.now(), near: local, gets });
  const got = local && pulling(keyId, model);
  if (msg.from === "user") note((all) => [...new Set([...all, msg.id])]);
  if (got) {
    tell(called(model));
    // the line moves on meanwhile, so another project isn't stuck behind a download
    return got.catch(() => {}).then(() => next(msg, list.filter((r) => members(msg.project).includes(r)), tell));
  }
  next(msg, list, tell);
}

// a message nobody was picked for yet was lost when mun closed
const file = path.join(store.home, "waits.json");
const waits = () => store.read(file, []);
const note = (change) => store.put(file, JSON.stringify(change(waits())));

export function boot() {
  const all = waits();
  if (!all.length) return;
  note(() => []);
  for (const msg of store.chatLog().filter((m) => all.includes(m.id))) warn(msg.project || "main", `mun closed before anyone got "${msg.text.length > 60 ? `${msg.text.slice(0, 60)}…` : msg.text}". Send it again.`);
}

function next(msg, list, tell) {
  tell();
  routing = routing.then(async () => {
    if (leaving()) return;
    if (list.length) await decide(msg, list);
    if (waits().includes(msg.id)) note((all) => all.filter((id) => id !== msg.id));
  }).catch(() => {}).then(() => show({ op: "routing", project: msg.project, id: msg.id, on: false }));
}

async function routerFor(p) {
  const set = store.settings().router;
  const key = set?.keyId && store.getKey(set.keyId);
  if (key) return { key, model: set.model };
  // Granite did this until 0.3.0, so a computer that has only that keeps its free router
  for (const k of store.listKeys().filter((k) => k.provider === "ollama")) {
    const key = store.getKey(k.id);
    const have = await provider(key).models().catch(() => []);
    const model = [small(), old].find((t) => have.includes(t) && (good.free() || good.can(t, "router")));
    if (model) return { key, model };
  }
  const head = lead(p);
  return { key: store.getKey(head.data.keyId), model: head.data.model };
}

export function named(text, list) {
  return list.filter((r) => talksTo(text, r.data.name));
}

function parse(text) {
  const s = String(text).replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(json)?/g, "");
  for (const m of [s.match(/\{[\s\S]*\}/), s.match(/\[[\s\S]*\]/)]) {
    try {
      const d = JSON.parse(m[0]);
      const list = Array.isArray(d) ? d : d.agents;
      if (Array.isArray(list)) return list;
      const keyed = Object.entries(d.agents || d).filter(([, v]) => v && typeof v === "object" && "step_in" in v);
      if (keyed.length) return keyed.map(([name, v]) => ({ name, ...v }));
    } catch {}
  }
  return null;
}

export function claim(msg, r) {
  if (!msg.task || !store.listTasks().some((t) => t.id === msg.task && t.to === "everyone")) return;
  send({ op: "task", task: store.updateTask(msg.task, { to: r.data.name }) });
}

function join(r, reason) {
  log(r, { kind: "join", text: `Router: steps in. ${reason}` });
  addEvent(r, { type: "note", text: `Stepped in: ${reason}` });
  for (const m of caught(r)) deliver(r, m, true);
  wake(r);
}

async function decide(msg, list) {
  const entry = { id: store.newId(), at: Date.now(), from: msg.from, to: msg.to, text: msg.text.slice(0, 1000), decisions: [] };
  const quiet = (why, fix = "") => {
    entry.error = why;
    for (const r of list) log(r, { kind: "skip", text: `Router: stays quiet. ${why}` });
    if (msg.from === "user") warn(msg.project, `No one answered. ${why}${fix ? ` ${fix}` : ""}`);
  };
  // with no one to ask who steps in, the lead does
  const straight = (why, only, none) => {
    const head = lead(msg.project);
    if (!list.includes(head) || msg.to !== "everyone") return quiet(none);
    entry.error = why;
    for (const r of list) entry.decisions.push({ name: r.data.name, yes: r === head, reason: r === head ? why : only });
    join(head, why);
    claim(msg, head);
  };
  try {
    if (talk[msg.project] > MAX_TALK) return quiet("The agents have talked a lot since your last message, so everyone waits for you.");
    const { key, model } = await routerFor(msg.project);
    Object.assign(entry, { model, provider: key.provider, key: key.label });
    if (held(key, model)) return quiet(`${key.label} is waiting for its limit to reset, so no one stepped in.`);
    const head = lead(msg.project);
    // a model that routes wrong too often sends your message to the wrong agent, so the lead takes it
    const no = good.why(key, model, "router");
    if (no) {
      if (!told.has(model)) warn(msg.project, `${no} ${head.data.name}, the lead, answers for now.`, { way: "developer" });
      told.add(model);
      return straight(`The lead steps in. ${no}`, no, no);
    }
    if (over(head)) return quiet("The budget is used up, so no one stepped in.");
    const chat = store.chatLog().filter((m) => m.room && m.id !== msg.id && store.inProject(m, msg.project)).slice(-20).map((m) => `${m.from} to ${m.to}: ${indent(m.text.length > 400 ? m.text.slice(0, 400) + "…" : m.text)}`).join("\n");
    const system = "You route messages in mun, where several AI agents share a group chat with the user. For each agent listed, decide whether the newest message needs that agent to act right now.";
    // the lead only steps in when no one else does, so a small model has to decide on the others first
    const order = [...list.filter((r) => r !== head), ...list.filter((r) => r === head)];
    const text = `Agents:\n${order.map((r) => `- ${r.data.name}${r === head ? " (lead)" : ""}: ${indent(r.data.role || "no role given")}`).join("\n")}\n\nThe chat so far:\n${chat || "(nothing yet)"}\n\nNewest message, from ${msg.from} to ${msg.to}:\n${indent(msg.text)}\n\nAn agent steps in only if the newest message needs something its role does, no one has done it yet, and it is its turn. If another agent's part has to come first, or someone else is already on it, it stays quiet. No one stepping in is a fine answer when nothing needs doing, like thanks, a greeting or a goodbye.${list.includes(head) ? ` If the message needs an answer but it's unclear whose part it is, ${head.data.name}, the lead, steps in. When another agent's role covers it, that agent steps in right away and doesn't wait for the lead. The lead stays quiet then and doesn't step in just to pass it on, even if its role says to send such work to others.` : ""}\n\nAnswer with JSON only, with an entry for every agent: {${order.map((r) => `${JSON.stringify(r.data.name)}:{"reason":"why, in a few words","step_in":true or false}`).join(",")}}`;
    const start = Date.now();
    // a list let small models answer for one agent and stop, so each agent gets its own key
    const names = order.map((r) => r.data.name);
    // reason comes first so a small model thinks before it decides
    const one = { type: "object", properties: { reason: { type: "string" }, step_in: { type: "boolean" } }, required: ["reason", "step_in"], additionalProperties: false };
    const schema = { type: "object", properties: Object.fromEntries(names.map((n) => [n, one])), required: names, additionalProperties: false };
    const sent = { system: system.length, chat: text.length };
    let res;
    for (let n = 0; !res; n++) {
      const end = await turn(head, key, [model], sent);
      if (!end) return quiet("The budget is used up, so no one stepped in.");
      try {
        res = await provider(key).ask({ model, system, text: text.toWellFormed(), max: 600, schema });
        entry.ms = Date.now() - start;
        count(key, model, res.usage, head, null, "router", sent, res.text.length);
        break;
      } catch (err) {
        // a moment without wifi lost a message to everyone, while one to a single agent waited it out
        if (!explain(err, key, model).lost || n >= AGAIN.length || leaving()) throw err;
      } finally {
        end();
      }
      await new Promise((go) => setTimeout(go, AGAIN[n] * 1000));
    }
    const got = parse(res.text);
    if (!got) {
      entry.raw = clean(res.text).slice(0, 2000);
      return straight("The router's answer wasn't readable, so the lead steps in.", "The router's answer wasn't readable.", "The router's answer wasn't readable, so no one stepped in.");
    }
    for (const r of list) {
      const d = got.find((x) => String(x.name).toLowerCase() === r.data.name.toLowerCase());
      const yes = d?.step_in === true;
      const reason = String(d?.reason || "The router gave no answer for this agent.").slice(0, 300);
      entry.decisions.push({ name: r.data.name, yes, reason });
      if (!yes) {
        log(r, { kind: "skip", text: `Router: stays quiet. ${reason}` });
        continue;
      }
      join(r, reason);
    }
    const picked = list.filter((r) => entry.decisions.find((d) => d.name === r.data.name)?.yes);
    if (picked.length === 1) claim(msg, picked[0]);
  } catch (err) {
    const { key, model } = await routerFor(msg.project).catch(() => ({ key: { provider: "?" }, model: "" }));
    const why = explain(err, key, model);
    if (why.until) hold(key, model, why.until);
    entry.raw = clean(why.raw).slice(0, 2000);
    oopsModel(err, key, model, words(store.chatLog(), members(msg.project).map((r) => [r.data.name, r.data.role])));
    quiet(clean(why.line), clean(why.fix));
  } finally {
    store.addRoute(entry);
    send({ op: "route", entry });
  }
}
