#!/usr/bin/env node
// one real agent fixes each bug in bench/bugs.js, or bench/real.js with --set real, bench/past.js with --set past, bench/edits.js with --set edits and bench/breaks.js with --set breaks, and every request it sends is counted
// node bench/fixes.js --model qwen3:4b-instruct --out fixes-out [--url http://localhost:11434] [--bugs a,b] [--runs 1] [--app ../other-mun]
// --tries 5 lets mun run the test after each turn and send failures back
// --own talks to ollama the way mun does for local models, without it the model stands in for a paid one
// --allow has mun run the test without asking, so the agent sees how it fails at the start
// --part tried or --part kept takes one half of a set that has two
// --most 2000 caps one answer, since a small model can talk to itself for half an hour
// --first 2 starts at run 2, and each run has its own seed
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { bill } from "./bill.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
const url = args.url || "http://localhost:11434";
const out = path.resolve(args.out || "fixes-out");
const app = path.resolve(args.app || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const limit = (Number(args.minutes) || 20) * 60e3;
const only = args.bugs ? new Set(args.bugs.split(",")) : null;
fs.mkdirSync(out, { recursive: true });
const set = await import(`./${args.set || "bugs"}.js`);
const bugs = args.part ? set[args.part] : set.bugs;

let sent = [];
let seed = 1;
let script = [];

function play(res, [name, input]) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type, more) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
  send("message_start", { message: { id: `m${script.length}`, type: "message", role: "assistant", model: "script", content: [], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } } });
  send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${script.length}`, name, input: {} } });
  send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 1 } });
  send("message_stop", {});
  res.end();
}

const proxy = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw && JSON.parse(raw);
  if (body?.stream && script.length) return play(res, script.shift());
  const call = body?.stream && { body: structuredClone(body), at: Date.now() };
  if (call) {
    sent.push(call);
    Object.assign(args.own ? body.options : body, { ...((!args.own || args.temperature) && { temperature: Number(args.temperature) || 0 }), seed });
    if (args.most) args.own ? (body.options.num_predict = Number(args.most)) : (body.max_tokens = Number(args.most));
  }
  let text = "";
  // fetch gives up after 5 quiet minutes and a slow computer can write a whole file for longer
  const ping = call && !args.own && setInterval(() => res.headersSent && res.write('event: ping\ndata: {"type":"ping"}\n\n'), 20000);
  const code = await new Promise((done) => {
    const up = http.request(url + req.url, { method: req.method, headers: { "content-type": "application/json" } }, (r) => {
      res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] || "text/plain" });
      r.on("data", (c) => {
        text += c;
        res.write(c);
      });
      r.on("close", () => done(r.statusCode));
    });
    up.on("error", () => done(502));
    res.on("close", () => up.destroy());
    up.end(raw ? JSON.stringify(body) : undefined);
  });
  clearInterval(ping);
  res.end();
  if (!call) return;
  const events = text.split("\n").filter((l) => /^(data: )?\{/.test(l)).flatMap((l) => {
    try {
      return [JSON.parse(l.replace(/^data: /, ""))];
    } catch {
      return [];
    }
  });
  const u = Object.assign({}, events.find((e) => e.type === "message_start")?.message?.usage, events.findLast((e) => e.usage)?.usage);
  const own = events.findLast((e) => e.done);
  Object.assign(call, { input: own?.prompt_eval_count || (u.input_tokens || 0) + (u.cache_read_input_tokens || 0), output: own?.eval_count || u.output_tokens || 0, ms: Date.now() - call.at, status: code });
});
await new Promise((go) => proxy.listen(0, "127.0.0.1", go));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-fixes-"));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: `http://127.0.0.1:${proxy.address().port}` });
const { start } = await import(pathToFileURL(path.join(app, "src", "server.js")));
const server = await start({ port: 0 });

async function api(method, p, data) {
  const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (body?.error) throw new Error(`${method} ${p}: ${body.error}`);
  return body;
}

const key = await api("POST", "/api/keys", args.own ? { label: "bench", provider: "ollama", url: `http://127.0.0.1:${proxy.address().port}` } : { label: "bench", provider: "anthropic", secret: "sk-ant-example-key" });

async function settle(id) {
  const end = Date.now() + limit;
  let asks = 0;
  for (let calm = 0; Date.now() < end; ) {
    const s = await api("GET", "/api/state");
    for (const q of s.requests) {
      asks++;
      await api("POST", `/api/requests/${q.id}`, { choice: ["path", "open"].includes(q.kind) ? "deny" : args.allow ? "always" : "once" }).catch(() => {});
    }
    const a = s.agents.find((a) => a.id === id);
    const on = s.goals?.some((g) => g.agentId === id && !["pass", "stop", "hold"].includes(g.state));
    calm = ["idle", "error", "budget", "limit", "paused"].includes(a.status) && !a.queued && !on ? calm + 1 : 0;
    if (calm >= 3) return { asks, status: a.status };
    await new Promise((go) => setTimeout(go, 500));
  }
  await api("POST", `/api/agents/${id}/stop`);
  return { asks, status: "timeout" };
}

const from = Number(args.first) || 1;
const file = path.join(out, "results.jsonl");
const had = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
for (let n = from; n < from + (Number(args.runs) || 1); n++) for (const bug of bugs.filter((b) => !only || only.has(b.id))) {
  if (had.some((r) => r.bug === bug.id && r.model === args.model && r.run === n)) continue;
  const folder = path.join(home, "work", bug.id);
  bug.setup(folder);
  sent = [];
  seed = n;
  script = [...(bug.start || [])];
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Coder", role: "Write and change code in your folder, and say what you changed.", model: args.model, folder, think: args.think || "medium" });
  if (args.allow) (await import(pathToFileURL(path.join(app, "src", "store.js")))).addRule(agent.id, { kind: "command", target: bug.command });
  const at = Date.now();
  if (args.tries) await api("POST", `/api/agents/${agent.id}/goal`, { text: bug.ask, command: bug.command, tries: args.tries });
  else await api("POST", "/api/chat", { to: "Coder", text: bug.say || `${bug.ask} Find the bug and fix it, then run ${bug.command} to check.` });
  const { asks, status } = await settle(agent.id);
  const { events } = await api("GET", `/api/agents/${agent.id}`);
  const change = spawnSync("git", ["diff"], { cwd: folder }).stdout?.toString();
  bug.check(folder);
  const fixed = spawnSync(bug.command, { cwd: folder, shell: true, timeout: 120000, env: { ...process.env, HOME: folder } }).status === 0;
  const said = (await api("GET", "/api/state")).chat.filter((m) => m.at >= at && m.from === "Coder").map((m) => m.text);
  const goal = args.tries && (await api("GET", "/api/state")).goals.find((g) => g.agentId === agent.id);
  await api("DELETE", `/api/agents/${agent.id}`);
  const calls = sent.filter((c) => c.input);
  const row = { bug: bug.id, model: args.model, run: n, fixed, status, asks, secs: Math.round((Date.now() - at) / 1000), steps: calls.length, ...bill(calls), said, ...(goal && { goal: { state: goal.state, why: goal.why, tries: goal.try, files: goal.files } }) };
  fs.appendFileSync(file, JSON.stringify(row) + "\n");
  fs.writeFileSync(path.join(out, `${bug.id}-${args.model.replace(/\W/g, "_")}-${n}.json`), JSON.stringify({ row, events, change, sent }));
  console.log(`${bug.id} ${fixed ? "fixed" : "NOT FIXED"} ${status} ${row.secs}s steps ${row.steps} in ${row.input} out ${row.output} $${row.cost.toFixed(4)} ${JSON.stringify(row.parts)}${goal ? ` ${goal.state} after ${goal.try} ${goal.why}` : ""}`);
}
server.close();
proxy.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
