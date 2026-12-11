import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as broker from "./broker.js";
import { send, clean } from "./bus.js";
import { tools, runTool } from "./tools.js";
import { provider } from "./providers/index.js";
import { explain } from "./errors.js";

const MAX_HOP = 6;
const MAX_STEPS = 40;
const MAX_TALK = 12;
const runners = new Map();
const holds = new Map();
let talk = 0;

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
    heard: [],
    judged: 0,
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

function lead() {
  const all = [...runners.values()];
  return all.find((x) => x.data.lead) || all[0];
}

export function summary(r) {
  const key = store.getKey(r.data.keyId);
  return { ...r.data, lead: lead() === r, paused: !!r.paused, provider: key?.provider, keyLabel: key?.label, status: r.status, last: r.last, queued: r.inbox.length, until: r.until || 0 };
}

function sendAll() {
  for (const r of runners.values()) send({ op: "agent", agent: summary(r) });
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

// limits
function count(key, usage) {
  send({ op: "usage", keyId: key.id, usage: store.addUsage(key.id, usage.input, usage.output, key.provider !== "ollama") });
}

function held(key, model) {
  const at = holds.get(`${key.id}/${model}`) || 0;
  return at > Date.now() ? at : 0;
}

function hold(key, model, until) {
  const id = `${key.id}/${model}`;
  if (holds.get(id) >= until) return;
  holds.set(id, until);
  setTimeout(() => {
    if (holds.get(id) !== until) return;
    holds.delete(id);
    for (const r of runners.values()) {
      if (!r.until || r.data.keyId !== key.id || r.data.model !== model) continue;
      r.until = 0;
      addEvent(r, { type: "note", text: "The limit has reset, so it's trying again." });
      wake(r);
    }
  }, until - Date.now());
}

function judgeWith(r) {
  const j = store.settings().judge;
  const key = j?.keyId && store.getKey(j.keyId);
  return key ? { key, model: j.model } : { key: store.getKey(r.data.keyId), model: r.data.model };
}

// chat
function who(name) {
  const n = String(name || "").trim().toLowerCase();
  if (["user", "you", "human"].includes(n)) return "user";
  if (["everyone", "all", "@everyone"].includes(n)) return "everyone";
  const hit = [...runners.values()].find((x) => x.data.name.toLowerCase() === n);
  return hit ? hit.data.name : null;
}

export function post({ from, to, text, hop = 0, room = false }) {
  const target = who(to);
  if (!target) return null;
  const msg = { id: store.newId(), from, to: target, text: String(text), hop, at: Date.now(), room: room || target === "everyone" };
  store.pushChat(msg);
  send({ op: "chat", msg });
  if (target === "everyone" && from === "user") {
    talk = 0;
    const head = lead();
    if (head) deliver(head, msg);
    for (const r of runners.values()) if (r !== head) hear(r, msg, false);
    return msg;
  }
  const r = [...runners.values()].find((x) => x.data.name === target);
  if (r) deliver(r, msg);
  if (msg.room && from !== "user") {
    talk++;
    for (const x of runners.values()) if (x.data.name !== from && x !== r) hear(x, msg, true);
  }
  return msg;
}

function deliver(r, msg, quiet = false) {
  r.inbox.push(msg);
  addEvent(r, { type: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text });
  log(r, { kind: "msg", dir: "in", from: msg.from, to: msg.to, text: msg.text });
  if (quiet) return;
  if (msg.hop <= MAX_HOP) wake(r);
  else {
    addEvent(r, { type: "note", text: "Agents have passed messages back and forth a lot, so this one waits until you post." });
    setStatus(r, r.status);
  }
}

// step in
function hear(r, msg, now) {
  r.heard.push(msg);
  if (r.heard.length > 30) {
    r.judged = Math.max(0, r.judged - (r.heard.length - 30));
    r.heard.splice(0, r.heard.length - 30);
  }
  if (now) think(r);
}

function think(r) {
  if (r.running || r.busy || r.heard.length <= r.judged) return;
  if (talk > MAX_TALK) {
    r.judged = r.heard.length;
    return log(r, { kind: "skip", text: "The agents have talked a lot since your last message, so it waits for you." });
  }
  r.busy = true;
  setTimeout(async () => {
    await judge(r);
    r.busy = false;
    think(r);
  }, 150);
}

async function judge(r) {
  const { key, model } = judgeWith(r);
  if (!key) return;
  const fresh = r.heard.length - r.judged;
  r.judged = r.heard.length;
  if (held(key, model)) return log(r, { kind: "skip", text: `Didn't check whether to step in: ${key.label} is waiting for its limit to reset.` });
  const head = lead();
  const chat = r.heard.map((m) => `${m.from} to ${m.to}: ${m.text}`).join("\n");
  const system = `You are ${r.data.name}, one of several AI agents in mun.${r.data.role ? ` Your role: ${r.data.role}` : ""} ${head.data.name} is the lead and answers the user. You only step in when the conversation needs your part right now.`;
  const text = `The shared chat:\n${chat}\n\nDo you step in now? Say YES only if the latest message needs something your role does, no one has done it yet, and it is your turn. If another agent's part has to come first, or someone else is already on it, say NO. Answer with one word, YES or NO.`;
  try {
    const res = await provider(key).ask({ model, system, text });
    count(key, res.usage);
    if (!/^\W*yes/i.test(res.text)) return log(r, { kind: "skip", text: `Read ${fresh} new message${fresh === 1 ? "" : "s"} and stayed quiet.` });
    log(r, { kind: "join", text: "Read the chat and stepped in." });
    addEvent(r, { type: "note", text: "Read the chat and stepped in." });
    const all = r.heard;
    r.heard = [];
    r.judged = 0;
    for (const m of all) deliver(r, m, true);
    wake(r);
  } catch (err) {
    const why = explain(err, key, model);
    if (why.until) hold(key, model, why.until);
    log(r, { kind: "error", text: `Couldn't decide whether to step in. ${why.line}`, output: clean(why.raw) });
  }
}

function roster(r) {
  const head = lead();
  const others = [...runners.values()].filter((x) => x !== r).map((x) => `${x.data.name}${x === head ? " (lead)" : ""}${x.data.role ? ` (${x.data.role})` : ""}`);
  if (!others.length) return "[agents] There are no other agents right now.";
  return `[agents] ${head === r ? "You are the lead. " : ""}Other agents you can message: ${others.join(", ")}.`;
}

function inboxText(r) {
  const now = roster(r);
  r.room ||= r.inbox.some((m) => m.room);
  const lines = r.inbox.map((m) => `[chat] ${m.from === "user" ? "user" : m.from} to ${m.to === r.data.name ? "you" : m.to}: ${m.text}`);
  const end = r.inbox.at(-1);
  r.back = end.to === "everyone" ? "everyone" : end.from;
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
    `An [agents] line tells you which other agents are around and who the lead is. It comes again whenever that changes.`,
    `When the user writes to everyone, the lead answers first. The other agents read along and step in when their part is needed. If you are the lead, reply to 'everyone' so they see it.`,
    `Messages reach you as [chat] lines. The person using mun is always 'user'. Use send_message with to 'user' to answer them, an agent's name to reach that agent, or 'everyone'. Your plain text is only shown in your live view, so anything meant for someone must go through send_message. Never repeat a sent message in your plain text.`,
    `The user keeps a task board. A task for you arrives as a chat message with its id. Move it to doing with update_task when you start and to done when you finish. Use add_task to hand work to another agent and list_tasks to see the board.`,
    `Write messages people can skim: lead with the point, then short paragraphs or a markdown list. Give each assignment its own list item that starts with the agent's name in bold. Put paths, file names, commands and formulas in backticks. Put a rule or warning on its own line at the end.`,
    `The user watches you live. Before each action, say in a sentence what you are about to do and why. Keep messages short. When the work is done, report back with send_message and end your turn without restating it.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// tasks
export function addTask({ title, notes, to, by = "user", hop = 0 }) {
  title = String(title || "").trim();
  if (!title) throw new Error("Give the task a title.");
  const target = to ? who(to) : "";
  if (target === null) throw new Error(`No one is called '${to}'.`);
  const task = store.addTask({ title, notes: String(notes || "").trim(), to: target === "user" ? "" : target, by });
  send({ op: "task", task });
  if (task.to) post({ from: by, to: task.to, text: `New task #${task.id}: ${title}${task.notes ? `\n${task.notes}` : ""}`, hop });
  return task;
}

export function changeTask(id, patch, by = "user", hop = 0) {
  const old = store.listTasks().find((t) => t.id === String(id).replace(/^#/, ""));
  if (!old) throw new Error(`There is no task #${id}.`);
  const was = old.to;
  const clean = {};
  if (["todo", "doing", "done"].includes(patch.status)) clean.status = patch.status;
  if (patch.title?.trim()) clean.title = patch.title.trim();
  if (typeof patch.to === "string") {
    const target = patch.to ? who(patch.to) : "";
    if (target === null) throw new Error(`No one is called '${patch.to}'.`);
    clean.to = target === "user" ? "" : target;
  }
  const task = store.updateTask(old.id, clean);
  send({ op: "task", task });
  if (task.to && task.to !== was) post({ from: by, to: task.to, text: `Task #${task.id} is yours now: ${task.title}${task.notes ? `\n${task.notes}` : ""}`, hop });
  return task;
}

export function dropTask(id) {
  store.removeTask(id);
  send({ op: "task-removed", id });
}

function board() {
  const open = store.listTasks().filter((t) => t.status !== "done");
  return open.length ? open.map((t) => `#${t.id} [${t.status}] ${t.title} (for ${t.to || "no one yet"}, from ${t.by})`).join("\n") : "The board has no open tasks.";
}

function taskTool(r, name, input) {
  if (name === "list_tasks") return { output: board(), label: "board" };
  if (name === "add_task") {
    const t = addTask({ title: input.title, notes: input.notes, to: input.to, by: r.data.name, hop: r.hop + 1 });
    return { output: `Added task #${t.id}${t.to ? ` for ${t.to}` : ""}.`, label: `#${t.id} ${t.title}`, note: t.to ? `for ${t.to}` : "" };
  }
  const t = changeTask(input.id, { status: input.status }, r.data.name, r.hop + 1);
  return { output: `Task #${t.id} is now ${t.status}.`, label: `#${t.id} ${t.title}`, note: t.status };
}

// pause
function halt(r) {
  if (!r.paused) return;
  setStatus(r, "paused");
  return new Promise((done) => (r.release = done));
}

export function pause(id) {
  const r = runners.get(id);
  if (r.paused) return;
  r.paused = true;
  addEvent(r, { type: "note", text: r.running ? "Pausing. It stops at its next step." : "Paused." });
  log(r, { kind: "note", text: "Paused by the user." });
  setStatus(r, "paused");
}

export function resume(id) {
  const r = runners.get(id);
  if (!r.paused) return;
  r.paused = false;
  addEvent(r, { type: "note", text: "Resumed." });
  log(r, { kind: "note", text: "Resumed by the user." });
  const go = r.release;
  r.release = null;
  if (go) {
    setStatus(r, "working");
    go();
  } else if (r.running) setStatus(r, "working");
  else if (r.inbox.length) wake(r);
  else setStatus(r, "idle");
}

// run
export async function wake(r) {
  if (r.running) return;
  if (r.paused) return setStatus(r, "paused");
  const key = store.getKey(r.data.keyId);
  if (!key) {
    addEvent(r, { type: "error", text: "This agent's API key was removed. Pick another key for it." });
    return setStatus(r, "error");
  }
  const until = held(key, r.data.model);
  if (until) {
    r.until = until;
    return setStatus(r, "limit");
  }
  const api = provider(key);
  r.running = true;
  r.room = false;
  r.abort = new AbortController();
  const signal = r.abort.signal;
  const wait = async () => {
    await halt(r);
    if (signal.aborted) throw new Error("Stopped.");
  };
  let open = null;
  let waiting = [];
  let results = [];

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
      post({ from: r.data.name, to, text, hop: r.hop + 1, room: r.room && who(to) === "user" });
      return "Sent.";
    },
  };

  setStatus(r, "working");
  try {
    while ((r.again || r.inbox.length) && !signal.aborted) {
      if (r.inbox.length) api.addUser(r.history, inboxText(r));
      r.again = false;
      for (let i = 0; i < MAX_STEPS; i++) {
        await wait();
        const res = await api.step({ model: r.data.model, system: systemPrompt(r), history: r.history, tools, signal, on });
        on("break");
        count(key, res.usage);
        if (res.notools && r.warned !== r.data.model) {
          r.warned = r.data.model;
          addEvent(r, { type: "note", text: `${r.data.model} can't use tools, so it can only chat. Its replies go to whoever wrote to it. Pick a model with tool support to let it work with files and commands.` });
        }
        if (res.reply) {
          ctx.message(r.back, res.reply);
          addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(r.back), text: res.reply });
          log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(r.back), text: res.reply });
          r.last = `message to ${who(r.back) === "user" ? "you" : who(r.back)}`;
        }
        if (!res.calls.length) break;
        waiting = res.calls;
        results = [];
        for (const call of res.calls) {
          await wait();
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
            const out = call.name.endsWith("_tasks") || call.name.endsWith("_task") ? taskTool(r, call.name, call.input) : await runTool(r.data, call.name, call.input, ctx);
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
    const got = new Set(results.map((x) => x.id));
    if (waiting.length) api.addResults(r.history, [...results, ...waiting.filter((c) => !got.has(c.id)).map((c) => ({ id: c.id, name: c.name, output: "Stopped before this ran.", isError: true }))]);
    saveHistory(r);
    if (signal.aborted) {
      addEvent(r, { type: "note", text: "Stopped." });
      setStatus(r, "idle");
    } else {
      const why = explain(err, key, r.data.model);
      addEvent(r, { type: "error", text: clean(why.line), fix: clean(why.fix), until: why.until, raw: clean(why.raw) });
      log(r, { kind: "error", text: clean(why.line), output: clean(why.raw) });
      if (why.until) {
        hold(key, r.data.model, why.until);
        r.until = why.until;
        r.again = true;
      }
      setStatus(r, why.until ? "limit" : "error");
    }
  } finally {
    r.running = false;
    r.abort = null;
    think(r);
  }
}

export function stop(id) {
  const r = runners.get(id);
  if (!r) return;
  if (r.running || r.paused) log(r, { kind: "note", text: "Stopped by the user." });
  r.inbox = [];
  r.judged = r.heard.length;
  r.paused = false;
  r.again = false;
  r.until = 0;
  r.abort?.abort();
  r.release?.();
  r.release = null;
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
  if (input.lead === true) edit(r.data.id, { lead: true });
  sendAll();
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
  if (typeof patch.lead === "boolean") clean.lead = patch.lead;
  if (patch.lead === true) for (const x of runners.values()) if (x !== r && x.data.lead) store.updateAgent(x.data.id, { lead: false });
  store.updateAgent(id, clean);
  sendAll();
  return summary(r);
}

export function remove(id) {
  stop(id);
  runners.delete(id);
  store.removeAgent(id);
  send({ op: "removed", agentId: id });
  sendAll();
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
