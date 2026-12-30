#!/usr/bin/env node
// one agent on a free local model does each job in bench/jobs.js and a script checks the folder after
// node bench/small.js --models granite4:3b --out small-out [--url http://localhost:11434] [--jobs a,b] [--set spare] [--runs 1] [--first 1] [--minutes 15] [--think off] [--cap 10] [--app ../other-mun]
// --first 2 starts at run 2, each run has its own seed
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { pathToFileURL, fileURLToPath } from "node:url";
import * as all from "./jobs.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
const url = args.url || "http://localhost:11434";
const out = path.resolve(args.out || "small-out");
const app = path.resolve(args.app || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const limit = (Number(args.minutes) || 15) * 60e3;
const only = args.jobs ? new Set(args.jobs.split(",")) : null;
const jobs = (args.set === "spare" ? all.spare : args.set === "all" ? [...all.jobs, ...all.spare] : all.jobs).filter((j) => !only || only.has(j.id));
fs.mkdirSync(out, { recursive: true });

let sent = [];
let seed = 1;
const proxy = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw && JSON.parse(raw);
  const call = req.url === "/api/chat" && { at: Date.now(), body: structuredClone(body), text: "" };
  if (call) {
    sent.push(call);
    body.options = { ...body.options, seed };
  }
  const up = http.request(url + req.url, { method: req.method, headers: { "content-type": "application/json" } }, (r) => {
    res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] || "text/plain" });
    r.on("data", (c) => {
      if (call) call.text += c;
      res.write(c);
    });
    r.on("close", () => {
      if (call) call.ms = Date.now() - call.at;
      res.end();
    });
  });
  up.on("error", () => (res.headersSent ? res.end() : res.writeHead(502).end()));
  res.on("close", () => up.destroy());
  up.end(raw ? JSON.stringify(body) : undefined);
});
await new Promise((go) => proxy.listen(0, "127.0.0.1", go));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-small-"));
Object.assign(process.env, { MUN_HOME: home, MUN_AS_SET: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { start } = await import(pathToFileURL(path.join(app, "src", "server.js")));
const server = await start({ port: 0 });

async function api(method, p, data) {
  const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  const body = await res.json();
  if (body?.error) throw new Error(`${method} ${p}: ${body.error}`);
  return body;
}

await api("PATCH", "/api/settings", { cap: Number(args.cap) || 10 });
await api("PATCH", "/api/settings", { developer: true });
const key = await api("POST", "/api/keys", { label: "bench", provider: "ollama", url: `http://127.0.0.1:${proxy.address().port}` });

// says yes to commands like a user would and no to files outside the folder, since no job needs them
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
    calm = ["idle", "error", "budget", "limit", "paused"].includes(a.status) && !a.queued ? calm + 1 : 0;
    if (calm >= 3) return { asks, status: a.status };
    await new Promise((go) => setTimeout(go, 300));
  }
  await api("POST", `/api/agents/${id}/stop`);
  return { asks, status: "timeout" };
}

function tally(call) {
  const ends = call.text.split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  const d = ends.findLast((e) => e.done) || {};
  const msg = { thinking: "", content: "", tool_calls: [] };
  for (const { message: m } of ends) {
    msg.thinking += m?.thinking || "";
    msg.content += m?.content || "";
    msg.tool_calls.push(...(m?.tool_calls || []));
  }
  return { ctx: call.body.options?.num_ctx, input: d.prompt_eval_count || 0, output: d.eval_count || 0, stop: d.done_reason, ms: call.ms, said: msg };
}

const file = path.join(out, "results.jsonl");
const had = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const from = Number(args.first) || 1;
for (const model of args.models.split(",")) for (let n = from; n < from + (Number(args.runs) || 1); n++) for (const job of jobs) {
  if (had.some((r) => r.job === job.id && r.model === model && r.run === n)) continue;
  const project = await api("POST", "/api/projects", { name: job.id });
  // the same folder name each time keeps the start of the chat the same so ollama reads it once
  const folder = path.join(home, "work", "helper");
  all.setup(job, folder);
  sent = [];
  seed = n;
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Helper", role: "Help the user with files, commands and questions.", model, folder, think: args.think || "medium" });
  const at = Date.now();
  await api("POST", "/api/chat", { to: "Helper", text: job.ask });
  const { asks, status } = await settle(agent.id);
  const ms = Date.now() - at;
  const { events } = await api("GET", `/api/agents/${agent.id}`);
  const said = (await api("GET", "/api/state")).chat.filter((m) => m.at >= at && m.from === "Helper").map((m) => m.text);
  const left = fs.readdirSync(folder, { recursive: true }).filter((f) => fs.statSync(path.join(folder, f)).isFile());
  const files = Object.fromEntries(left.slice(0, 40).map((f) => [f, fs.readFileSync(path.join(folder, f), "utf8").slice(0, 30000)]).filter(([f, t]) => job.files[f] !== t));
  const checks = all.grade(job, folder, said.join("\n"));
  await api("DELETE", `/api/agents/${agent.id}`);
  await api("DELETE", `/api/projects/${project.id}`).catch(() => {});
  const steps = sent.map(tally);
  const sum = (k) => steps.reduce((t, s) => t + s[k], 0);
  // a job that ran out of time isn't done even when the files are right
  const pass = status === "idle" && checks.every((c) => c.ok);
  const row = { job: job.id, model, run: n, pass, status, secs: Math.round(ms / 1000), steps: steps.length, input: sum("input"), output: sum("output"), asks, missed: checks.filter((c) => !c.ok).map((c) => c.name) };
  fs.appendFileSync(file, JSON.stringify(row) + "\n");
  fs.writeFileSync(path.join(out, `${model.replace(/\W/g, "_")}-${job.id}-${n}.json`), JSON.stringify({ row, said, files, events, steps, last: sent.at(-1)?.body }));
  console.log(`${model} ${n} ${job.id} ${pass ? "pass" : `FAIL ${status} ${row.missed.join(", ")}`} ${row.secs}s ${row.steps} steps in ${row.input} out ${row.output}`);
}
server.close();
proxy.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
