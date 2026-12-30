#!/usr/bin/env node
// runs real mun agents on a real ollama and scores each model on bench/tasks.js
// node bench/score.js --models qwen3:8b,granite4:3b --out bench-out [--url http://localhost:11434] [--tasks a,b] [--runs 1] [--think off] [--cap 10] [--talk]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tasks as every, routes, talks } from "./tasks.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
const url = args.url || "http://localhost:11434";
const out = path.resolve(args.out || "bench-out");
const tasks = [...every, ...talks];
const runs = Number(args.runs) || 1;
const limit = (Number(args.minutes) || 8) * 60e3;
const only = args.tasks ? new Set(args.tasks.split(",")) : null;
const models = args.models ? args.models.split(",") : (await (await fetch(url + "/api/tags")).json()).models.map((m) => m.name);

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-bench-"));
const work = path.join(home, "work");
process.env.MUN_HOME = home;
process.env.MUN_AS_SET = "1";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, p, data) {
  const res = await fetch(base + p, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (body?.error) throw new Error(`${method} ${p}: ${body.error}`);
  return body;
}

const sleep = (ms) => new Promise((go) => setTimeout(go, ms));
const read = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);
const key = await api("POST", "/api/keys", { label: "bench", provider: "ollama", url });
await api("PATCH", "/api/settings", { cap: Number(args.cap) || 10 });
// a score from last time would keep the model from the jobs it's here for. --talk gives it no files or commands, like mun does for one that only chats well
await api("PATCH", "/api/settings", { developer: !args.talk });
if (args.talk) {
  const { tried } = await import("../src/tried.js");
  for (const m of models) tried[m] = { good: ["chat", "router"] };
}

async function team(specs, model, files = {}, owner) {
  const made = [];
  for (const s of specs) {
    const folder = path.join(work, s.name.toLowerCase());
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    if (s.name === owner) for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, f), text);
    made.push(await api("POST", "/api/agents", { keyId: key.id, name: s.name, role: s.role, model, folder, lead: s.lead === true, think: args.think || "medium" }));
  }
  return made;
}

// each task gets its own project so no chat, task or helper agent carries over to the next one
const fresh = (task) => api("POST", "/api/projects", { name: task.id });

async function drop(project) {
  const all = (await api("GET", "/api/state")).agents.filter((a) => a.project === project.id);
  for (const a of all) await api("POST", `/api/agents/${a.id}/stop`).catch(() => {});
  for (const a of all) await api("DELETE", `/api/agents/${a.id}`).catch(() => {});
  await api("DELETE", `/api/projects/${project.id}`).catch(() => {});
}

// waits until every agent rests, saying yes once to each permission ask like a user would
// no task needs files outside the folder, and a yes there let small models list / and fill their context
async function settle(list) {
  const end = Date.now() + limit;
  let calm = 0;
  let asks = 0;
  while (Date.now() < end) {
    const s = await api("GET", "/api/state");
    for (const q of s.requests) {
      asks++;
      await api("POST", `/api/requests/${q.id}`, { choice: ["path", "open"].includes(q.kind) ? "deny" : "once" }).catch(() => {});
    }
    const mine = s.agents.filter((a) => list.some((x) => x.id === a.id));
    calm = mine.every((a) => ["idle", "error", "budget", "limit", "paused"].includes(a.status) && !a.queued) ? calm + 1 : 0;
    if (calm >= 3) return { asks, timeout: false };
    await sleep(1000);
  }
  return { asks, timeout: true };
}

function trace(list, since, owner, chat) {
  const calls = [];
  const usage = { steps: 0, input: 0, output: 0 };
  for (const a of list) {
    const dir = path.join(home, "agents", a.id);
    const history = read(path.join(dir, "history.json"), []);
    const log = fs.existsSync(path.join(dir, "log.jsonl")) ? fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    const done = log.filter((l) => l.kind === "tool");
    let n = 0;
    for (const m of history) {
      for (const c of m.tool_calls || []) {
        const name = c.function?.name;
        const input = c.function?.arguments || {};
        const status = name === "send_message" ? "done" : done[n++]?.status || "unknown";
        calls.push({ agent: a.name, name, input, status });
      }
    }
    for (const c of a.calls || []) {
      if (a.name === owner) usage.mine = (usage.mine || 0) + 1;
      usage.steps++;
      usage.input += c.input || 0;
      usage.output += c.output || 0;
    }
    a.history = history;
  }
  const said = chat.filter((m) => m.at >= since && m.from !== "user" && m.from !== "mun" && ["user", "everyone"].includes(m.to));
  const folder = path.join(work, owner.toLowerCase());
  const safe = (fn, i) => {
    try {
      return !!fn(i);
    } catch {
      return false;
    }
  };
  return {
    usage,
    said,
    all: calls,
    calls: (agent = owner) => calls.filter((c) => c.agent === agent),
    ran: (name, pred, tried = false, agent = owner) => calls.some((c) => c.agent === agent && c.name === name && (tried || c.status === "done") && (!pred || safe(pred, c.input))),
    reply: () => said.map((m) => m.text).join("\n"),
    last: () => said.at(-1)?.text || "",
    file: (f) => (fs.existsSync(path.join(folder, f)) ? fs.readFileSync(path.join(folder, f), "utf8") : null),
  };
}

// names what went wrong in words a person can scan in the scorecard
function why(t, timeout) {
  if (timeout) return "timed out";
  const mine = t.calls();
  if (!mine.length && /```|\{\s*"name"/.test(t.reply())) return "wrote a tool call as text";
  if (!mine.length && !t.said.length) return "did nothing";
  if (mine.some((c) => c.status === "failed")) return "a tool call failed";
  return "";
}

async function tool(task, model) {
  const owner = task.to || task.agents[0].name;
  await api("PATCH", "/api/settings", { router: { keyId: key.id, model } });
  const project = await fresh(task);
  const list = await team(task.agents, model, task.files, owner);
  const since = Date.now();
  let asks = 0;
  let timeout = false;
  for (const text of [task.ask].flat()) {
    await api("POST", "/api/chat", { to: owner, text });
    // handing a job over is the test, what the other one makes of it isn't
    const end = await settle(task.to ? list.filter((a) => a.name === owner) : list);
    asks += end.asks;
    timeout ||= end.timeout;
  }
  const ms = Date.now() - since;
  for (const a of list) a.calls = (await api("GET", `/api/agents/${a.id}/calls`)).calls;
  const chat = (await api("GET", "/api/state")).chat;
  const t = trace(list, since, owner, chat);
  // a model that never ends its turn runs up to 40 steps, which reads to the user as stuck
  const checks = [...task.check(t), ["ended its turn within 12 steps", (t.usage.mine || 0) <= 12]].map(([name, ok]) => ({ name, ok: !!ok }));
  const pass = !timeout && checks.every((c) => c.ok);
  await drop(project);
  return { task: task.id, tool: task.tool, model, pass, checks, note: pass ? "" : why(t, timeout), ms, asks, ...t.usage, calls: t.all, said: t.said.map((m) => ({ from: m.from, to: m.to, text: m.text })), history: Object.fromEntries(list.map((a) => [a.name, a.history])) };
}

async function route(task, model) {
  await api("PATCH", "/api/settings", { router: { keyId: key.id, model } });
  const project = await fresh(task);
  // agents get a model that doesn't exist so the ones that step in stop at once
  await team(task.agents, "bench-none:0b");
  const before = (await api("GET", "/api/router")).log.length;
  const since = Date.now();
  await api("POST", "/api/chat", { to: "everyone", text: task.ask });
  let entry = null;
  while (!entry && Date.now() - since < limit) {
    await sleep(1000);
    const log = (await api("GET", "/api/router")).log;
    entry = log.length > before ? log.at(-1) : null;
  }
  await drop(project);
  const ms = Date.now() - since;
  if (!entry) return { task: task.id, tool: "router", model, pass: false, checks: [], note: "timed out", ms };
  const said = (n) => entry.decisions.find((d) => d.name === n);
  const checks = [
    { name: "answered for every agent", ok: !entry.error && task.agents.every((a) => said(a.name) && !/gave no answer/.test(said(a.name).reason)) },
    ...Object.entries(task.want).map(([n, yes]) => ({ name: `${n} ${yes ? "steps in" : "stays quiet"}`, ok: said(n)?.yes === yes })),
  ];
  const pass = checks.every((c) => c.ok);
  return { task: task.id, tool: "router", model, pass, checks, note: pass ? "" : entry.error || "", ms, decisions: entry.decisions, raw: entry.raw };
}

function card(results) {
  const ids = [...new Set(results.map((r) => r.task))];
  const cell = (m, id) => {
    const got = results.filter((r) => r.model === m && r.task === id);
    const ok = got.filter((r) => r.pass).length;
    if (!got.length) return "–";
    return runs > 1 ? `${ok}/${got.length}` : ok ? "pass" : "fail";
  };
  const total = (m, router) => {
    const got = results.filter((r) => r.model === m && (r.tool === "router") === router);
    return `${got.filter((r) => r.pass).length}/${got.length}`;
  };
  const secs = (m) => {
    const got = results.filter((r) => r.model === m && r.tool !== "router");
    return got.length ? Math.round(got.reduce((s, r) => s + r.ms, 0) / got.length / 1000) + " s" : "-";
  };
  const done = [...new Set(results.map((r) => r.model))];
  const rows = [
    `| task | tool | ${done.join(" | ")} |`,
    `|---|---|${done.map(() => "---").join("|")}|`,
    ...ids.map((id) => `| ${id} | ${results.find((r) => r.task === id).tool} | ${done.map((m) => cell(m, id)).join(" | ")} |`),
    `| **tool tasks** | | ${done.map((m) => `**${total(m, false)}**`).join(" | ")} |`,
    `| **router** | | ${done.map((m) => `**${total(m, true)}**`).join(" | ")} |`,
    `| avg time per tool task | | ${done.map(secs).join(" | ")} |`,
  ];
  const misses = results.filter((r) => !r.pass).map((r) => `- ${r.model} / ${r.task}: ${[r.note, ...r.checks.filter((c) => !c.ok).map((c) => c.name + " failed")].filter(Boolean).join("; ")}`);
  return `# mun local model scorecard\n\n${new Date().toISOString().slice(0, 16)} UTC, ollama at ${url}, ${runs} run${runs > 1 ? "s" : ""} each\n\n${rows.join("\n")}\n\n## Misses\n\n${misses.join("\n") || "none"}\n`;
}

fs.mkdirSync(out, { recursive: true });
const results = read(path.join(out, "results.json"), []);
const left = (r, m, n) => results.filter((x) => x.model === m && x.task === r.id).length < n;
async function unload(keep) {
  const { models: loaded = [] } = await (await fetch(url + "/api/ps")).json();
  for (const m of loaded.filter((m) => m.name !== keep)) await fetch(url + "/api/generate", { method: "POST", body: JSON.stringify({ model: m.name, keep_alive: 0 }) });
}

for (const model of models) {
  // mun keeps local models loaded, so an 8B model hits the memory cap after the small ones
  await unload(model);
  for (let n = 1; n <= runs; n++) {
    for (const t of tasks.filter((t) => !only || only.has(t.id)).filter((t) => left(t, model, n))) {
      const r = await tool(t, model).catch((err) => ({ task: t.id, tool: t.tool, model, pass: false, checks: [], note: err.message, ms: 0 }));
      results.push(r);
      console.log(`${model} ${t.id} ${r.pass ? "pass" : "FAIL " + r.note + " " + r.checks.filter((c) => !c.ok).map((c) => c.name).join(", ")} ${Math.round(r.ms / 1000)}s`);
      fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 1));
      fs.writeFileSync(path.join(out, "scorecard.md"), card(results));
    }
    for (const t of routes.filter((t) => !only || only.has(t.id)).filter((t) => left(t, model, n))) {
      const r = await route(t, model).catch((err) => ({ task: t.id, tool: "router", model, pass: false, checks: [], note: err.message, ms: 0 }));
      results.push(r);
      console.log(`${model} ${t.id} ${r.pass ? "pass" : "FAIL " + r.note + " " + r.checks.filter((c) => !c.ok).map((c) => c.name).join(", ")} ${Math.round(r.ms / 1000)}s`);
      fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 1));
      fs.writeFileSync(path.join(out, "scorecard.md"), card(results));
    }
  }
}
server.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
