import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as broker from "./broker.js";
import { send, clean } from "./bus.js";
import { tools, runTool } from "./tools.js";
import { provider } from "./providers/index.js";

const MAX_HOP = 6;
const MAX_STEPS = 40;
const runners = new Map();

// runner
function load(file, fallback) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

function make(data) {
  const dir = store.agentDir(data.id);
  const events = load(path.join(dir, "events.jsonl"), "")
    .split("\n")
    .filter(Boolean)
    .slice(-400)
    .map((l) => JSON.parse(l));
  const r = {
    data,
    dir,
    events,
    history: JSON.parse(load(path.join(dir, "history.json"), "[]")),
    inbox: [],
    status: "idle",
    last: events.findLast((e) => e.type === "tool" || e.type === "msg")?.label || "",
    hop: 0,
    running: false,
    abort: null,
    seq: events.at(-1)?.n || 0,
  };
  runners.set(data.id, r);
  return r;
}

export function boot() {
  for (const a of store.listAgents()) make(a);
}

export function get(id) {
  return runners.get(id);
}

export function summary(r) {
  const key = store.getKey(r.data.keyId);
  return { ...r.data, provider: key?.provider, keyLabel: key?.label, status: r.status, last: r.last, queued: r.inbox.length };
}

export function all() {
  return [...runners.values()].map(summary);
}

function setStatus(r, status) {
  r.status = status;
  send({ op: "agent", agent: summary(r) });
}

function persist(r, ev) {
  const keep = { ...ev };
  if (keep.output && keep.output.length > 4000) keep.output = keep.output.slice(0, 4000) + "…";
  fs.appendFileSync(path.join(r.dir, "events.jsonl"), JSON.stringify(keep) + "\n");
}

function addEvent(r, ev, open = false) {
  ev.n = ++r.seq;
  ev.at = Date.now();
  ev.agentId = r.data.id;
  r.events.push(ev);
  if (r.events.length > 600) r.events.splice(0, r.events.length - 600);
  if (!open) persist(r, ev);
  send({ op: "event", event: ev });
  return ev;
}

function updateEvent(r, ev, done = true) {
  send({ op: "event", event: ev });
  if (done) persist(r, ev);
}

function log(r, entry) {
  const line = { at: Date.now(), ...entry };
  if (line.text?.length > 2000) line.text = line.text.slice(0, 2000) + "…";
  if (line.output?.length > 600) line.output = line.output.slice(0, 600) + "…";
  fs.appendFileSync(path.join(r.dir, "log.jsonl"), JSON.stringify(line) + "\n");
  send({ op: "log", agentId: r.data.id, entry: line });
}

export function readLog(id) {
  const r = runners.get(id);
  const file = path.join(r.dir, "log.jsonl");
  const lines = load(file, "").split("\n").filter(Boolean).slice(-1000);
  return { file, log: lines.map((l) => JSON.parse(l)) };
}

function saveHistory(r) {
  fs.writeFileSync(path.join(r.dir, "history.json"), JSON.stringify(r.history));
}

// chat
function who(name) {
  const n = String(name || "").trim().toLowerCase();
  if (["user", "you", "human"].includes(n)) return "user";
  if (["everyone", "all", "@everyone"].includes(n)) return "everyone";
  const hit = [...runners.values()].find((x) => x.data.name.toLowerCase() === n);
  return hit ? hit.data.name : null;
}

export function post({ from, to, text, hop = 0 }) {
  const target = who(to);
  if (!target) return null;
  const msg = { id: store.newId(), from, to: target, text: String(text), hop, at: Date.now() };
  store.pushChat(msg);
  send({ op: "chat", msg });
  for (const r of runners.values()) {
    const mine = r.data.name === target || (target === "everyone" && r.data.name !== from);
    if (!mine) continue;
    r.inbox.push(msg);
    addEvent(r, { type: "msg", dir: "in", from, to: target, text: msg.text });
    log(r, { kind: "msg", dir: "in", from, to: target, text: msg.text });
    if (hop <= MAX_HOP) wake(r);
    else {
      addEvent(r, { type: "note", text: "Agents have passed messages back and forth a lot, so this one waits until you post." });
      setStatus(r, r.status);
    }
  }
  return msg;
}

function roster(r) {
  const others = [...runners.values()].filter((x) => x !== r).map((x) => `${x.data.name}${x.data.role ? ` (${x.data.role})` : ""}`);
  return others.length ? `[agents] Other agents you can message: ${others.join(", ")}.` : "[agents] There are no other agents right now.";
}

function inboxText(r) {
  const now = roster(r);
  const lines = r.inbox.map((m) => `[chat] ${m.from === "user" ? "user" : m.from} to ${m.to === r.data.name ? "you" : m.to}: ${m.text}`);
  r.hop = Math.max(...r.inbox.map((m) => m.hop), 0);
  r.inbox = [];
  setStatus(r, r.status);
  if (now !== r.roster) {
    r.roster = now;
    lines.unshift(now);
  }
  return lines.join("\n");
}

function systemPrompt(r) {
  const a = r.data;
  return [
    `You are ${a.name}, an AI agent running inside mun on the user's computer.`,
    a.role ? `Your role: ${a.role}` : "",
    a.full
      ? `Your folder is ${a.folder}. Paths you give are relative to it. The user gave you full access, so commands, websites and files outside your folder run without asking. Be careful with anything you can't undo.`
      : `Your folder is ${a.folder}. Work inside it. Paths you give are relative to it. Anything outside it (other files, websites, every shell command) needs the user's permission and may be denied, so give a short honest reason and work around a no.`,
    `An [agents] line tells you which other agents are around. It comes again whenever that changes.`,
    `Messages reach you as [chat] lines. The person using mun is always 'user'. Use send_message with to 'user' to answer them, an agent's name to reach that agent, or 'everyone'. Your plain text is only shown in your live view, so anything meant for someone must go through send_message.`,
    `The user watches you live. Before each action, say in a sentence what you are about to do and why. Keep messages short. When the work is done, report back with send_message and stop.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// run
export async function wake(r) {
  if (r.running) return;
  const key = store.getKey(r.data.keyId);
  if (!key) {
    addEvent(r, { type: "error", text: "This agent's API key was removed. Pick another key for it." });
    return setStatus(r, "error");
  }
  const api = provider(key);
  r.running = true;
  r.abort = new AbortController();
  const signal = r.abort.signal;
  let open = null;
  let waiting = [];

  const on = (kind, text) => {
    if (kind === "break" || (open && open.type !== kind)) {
      if (open) {
        open.end = Date.now();
        updateEvent(r, open);
      }
      open = null;
      if (kind === "break") return;
    }
    if (!text) return;
    if (!open) open = addEvent(r, { type: kind, text: "" }, true);
    open.text += text;
    send({ op: "delta", agentId: r.data.id, n: open.n, text });
  };

  const ctx = {
    signal,
    ask: async (req) => {
      const entry = { kind: "ask", what: req.kind, target: req.target, reason: req.reason || "" };
      if (r.data.full) {
        log(r, { ...entry, answer: "allowed, full access" });
        return "allow";
      }
      if (broker.allowed(r.data, req.kind, req.target)) {
        log(r, { ...entry, answer: "allowed always" });
        return "allow";
      }
      const tool = ctx.tool;
      tool.status = "waiting";
      tool.ask = req.kind;
      updateEvent(r, tool, false);
      setStatus(r, "waiting");
      const choice = await broker.ask(r.data, req);
      const res = choice === "deny" ? "deny" : "allow";
      log(r, { ...entry, answer: { once: "allowed once", always: "allowed always", deny: "denied" }[choice] });
      tool.status = res === "allow" ? "running" : "denied";
      updateEvent(r, tool, false);
      setStatus(r, "working");
      return res;
    },
    message: (to, text) => {
      if (!String(text ?? "").trim()) throw new Error("send_message needs some text.");
      if (!who(to)) throw new Error(`No one is called '${to}'. Use 'user', 'everyone' or one of: ${[...runners.values()].map((x) => x.data.name).join(", ")}.`);
      post({ from: r.data.name, to, text, hop: r.hop + 1 });
      return "Sent.";
    },
  };

  setStatus(r, "working");
  try {
    while (r.inbox.length && !signal.aborted) {
      api.addUser(r.history, inboxText(r));
      for (let i = 0; i < MAX_STEPS && !signal.aborted; i++) {
        const res = await api.step({ model: r.data.model, system: systemPrompt(r), history: r.history, tools, signal, on });
        on("break");
        store.addUsage(key.id, res.usage.input, res.usage.output);
        if (!res.calls.length) break;
        waiting = res.calls;
        const results = [];
        for (const call of res.calls) {
          if (call.name === "send_message") {
            try {
              const output = ctx.message(call.input?.to, call.input?.text);
              addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(call.input.to), text: String(call.input.text ?? "") });
              log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(call.input.to), text: String(call.input.text ?? "") });
              results.push({ id: call.id, name: call.name, output });
              r.last = `message to ${who(call.input.to) === "user" ? "you" : who(call.input.to)}`;
            } catch (err) {
              addEvent(r, { type: "error", text: clean(err.message) });
              log(r, { kind: "error", text: clean(err.message) });
              results.push({ id: call.id, name: call.name, output: clean(err.message), isError: true });
            }
            continue;
          }
          const tool = addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "running" }, true);
          ctx.tool = tool;
          try {
            const out = await runTool(r.data, call.name, call.input, ctx);
            Object.assign(tool, { status: tool.status === "denied" ? "denied" : "done", label: out.label ?? tool.label, note: out.note || "", output: clean(out.output) });
            results.push({ id: call.id, name: call.name, output: out.output });
            if (out.files) send({ op: "files", agentId: r.data.id });
          } catch (err) {
            const text = signal.aborted ? "Stopped by the user." : clean(err.message);
            Object.assign(tool, { status: tool.status === "denied" ? "denied" : "failed", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
          }
          updateEvent(r, tool);
          log(r, { kind: "tool", tool: call.name, target: tool.label, status: tool.status, output: tool.output || "" });
          r.last = `${call.name.replace("_", " ")} ${tool.label}`.trim();
        }
        waiting = [];
        api.addResults(r.history, results);
        if (r.inbox.length) api.addUser(r.history, inboxText(r));
        saveHistory(r);
        if (i === MAX_STEPS - 1) addEvent(r, { type: "note", text: `Paused after ${MAX_STEPS} steps. Post a message to keep it going.` });
      }
      saveHistory(r);
    }
    setStatus(r, "idle");
  } catch (err) {
    if (open) updateEvent(r, open);
    if (waiting.length) api.addResults(r.history, waiting.map((c) => ({ id: c.id, name: c.name, output: "Stopped before this ran.", isError: true })));
    saveHistory(r);
    if (signal.aborted) {
      addEvent(r, { type: "note", text: "Stopped." });
      log(r, { kind: "note", text: "Stopped by the user." });
      setStatus(r, "idle");
    } else {
      addEvent(r, { type: "error", text: clean(err.message) });
      log(r, { kind: "error", text: clean(err.message) });
      setStatus(r, "error");
    }
  } finally {
    r.running = false;
    r.abort = null;
  }
}

export function stop(id) {
  const r = runners.get(id);
  if (!r) return;
  r.inbox = [];
  r.abort?.abort();
  broker.dropFor(id);
  if (!r.running) setStatus(r, "idle");
}

export function create(input) {
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Give the agent a name.");
  if (who(name)) throw new Error(`The name '${name}' is taken.`);
  if (!store.getKey(input.keyId)) throw new Error("Pick an API key.");
  if (!input.model) throw new Error("Pick a model.");
  const r = make(store.addAgent({ ...input, name }));
  send({ op: "agent", agent: summary(r) });
  return summary(r);
}

export function edit(id, patch) {
  const r = runners.get(id);
  const clean = {};
  if (patch.model) clean.model = String(patch.model);
  if (typeof patch.role === "string") clean.role = patch.role;
  if (patch.keyId && store.getKey(patch.keyId)) clean.keyId = patch.keyId;
  if (patch.folder?.trim()) clean.folder = store.place(patch.folder);
  if (typeof patch.full === "boolean") clean.full = patch.full;
  store.updateAgent(id, clean);
  send({ op: "agent", agent: summary(r) });
  return summary(r);
}

export function remove(id) {
  stop(id);
  runners.delete(id);
  store.removeAgent(id);
  send({ op: "removed", agentId: id });
}

export function clear(id) {
  const r = runners.get(id);
  stop(id);
  r.history = [];
  r.events = [];
  saveHistory(r);
  fs.writeFileSync(path.join(r.dir, "events.jsonl"), "");
  send({ op: "cleared", agentId: id });
}
