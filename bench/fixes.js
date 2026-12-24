#!/usr/bin/env node
// one real agent fixes each bug in bench/bugs.js and every request it sends is counted
// node bench/fixes.js --model qwen3:4b-instruct --out fixes-out [--url http://localhost:11434] [--bugs a,b] [--runs 1] [--app ../other-mun]
// --tries 5 lets mun run npm test after each turn and send failures back
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { bugs, setup } from "./bugs.js";
import { bill } from "./bill.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
const url = args.url || "http://localhost:11434";
const out = path.resolve(args.out || "fixes-out");
const app = path.resolve(args.app || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const limit = (Number(args.minutes) || 20) * 60e3;
const only = args.bugs ? new Set(args.bugs.split(",")) : null;
fs.mkdirSync(out, { recursive: true });

let sent = [];
const proxy = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw && JSON.parse(raw);
  const call = body?.stream && { body: structuredClone(body), at: Date.now() };
  if (call) {
    sent.push(call);
    body.temperature = Number(args.temperature) || 0;
    body.seed = 1;
  }
  let text = "";
  // fetch gives up after 5 quiet minutes and a slow computer can write a whole file for longer
  const ping = call && setInterval(() => res.headersSent && res.write('event: ping\ndata: {"type":"ping"}\n\n'), 20000);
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
  const events = text.split("\n").filter((l) => l.startsWith("data: ")).flatMap((l) => {
    try {
      return [JSON.parse(l.slice(6))];
    } catch {
      return [];
    }
  });
  const u = Object.assign({}, events.find((e) => e.type === "message_start")?.message?.usage, events.findLast((e) => e.usage)?.usage);
  Object.assign(call, { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0), output: u.output_tokens || 0, ms: Date.now() - call.at, status: code });
});
await new Promise((go) => proxy.listen(0, "127.0.0.1", go));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-fixes-"));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: `http://127.0.0.1:${proxy.address().port}` });
const { start } = await import(pathToFileURL(path.join(app, "src", "server.js")));
const server = await start({ port: 0 });

async function api(method, p, data) {
  const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (body?.error) throw new Error(`${method} ${p}: ${body.error}`);
  return body;
}

const key = await api("POST", "/api/keys", { label: "bench", provider: "anthropic", secret: "sk-ant-example-key" });

async function settle(id) {
  const end = Date.now() + limit;
  let asks = 0;
  for (let calm = 0; Date.now() < end; ) {
    const s = await api("GET", "/api/state");
    for (const q of s.requests) {
      asks++;
      await api("POST", `/api/requests/${q.id}`, { choice: ["path", "open"].includes(q.kind) ? "deny" : "once" }).catch(() => {});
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

for (let n = 1; n <= (Number(args.runs) || 1); n++) for (const bug of bugs.filter((b) => !only || only.has(b.id))) {
  const folder = path.join(home, "work", bug.id);
  setup(bug, folder);
  sent = [];
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Coder", role: "Write and change code in your folder, and say what you changed.", model: args.model, folder, think: args.think || "medium" });
  const at = Date.now();
  if (args.tries) await api("POST", `/api/agents/${agent.id}/goal`, { text: bug.ask.replace(", then run npm test to check", ""), command: "npm test", tries: args.tries });
  else await api("POST", "/api/chat", { to: "Coder", text: bug.ask });
  const { asks, status } = await settle(agent.id);
  fs.writeFileSync(path.join(folder, "test", "index.test.js"), bug.make(fs.mkdtempSync(path.join(os.tmpdir(), "mun-bug-"))));
  const fixed = spawnSync("npm", ["test"], { cwd: folder, shell: true }).status === 0;
  const said = (await api("GET", "/api/state")).chat.filter((m) => m.at >= at && m.from === "Coder").map((m) => m.text);
  const goal = args.tries && (await api("GET", "/api/state")).goals.find((g) => g.agentId === agent.id);
  await api("DELETE", `/api/agents/${agent.id}`);
  const calls = sent.filter((c) => c.input);
  const row = { bug: bug.id, model: args.model, run: n, fixed, status, asks, secs: Math.round((Date.now() - at) / 1000), steps: calls.length, ...bill(calls), said, ...(goal && { goal: { state: goal.state, why: goal.why, tries: goal.try, files: goal.files } }) };
  fs.appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(row) + "\n");
  fs.writeFileSync(path.join(out, `${bug.id}-${args.model.replace(/\W/g, "_")}-${Date.now()}.json`), JSON.stringify(sent));
  console.log(`${bug.id} ${fixed ? "fixed" : "NOT FIXED"} ${status} ${row.secs}s steps ${row.steps} in ${row.input} out ${row.output} $${row.cost.toFixed(4)} ${JSON.stringify(row.parts)}${goal ? ` ${goal.state} after ${goal.try} ${goal.why}` : ""}`);
}
server.close();
proxy.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
