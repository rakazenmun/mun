#!/usr/bin/env node
// a team from teams/ does each job in bench/chats.js on a real model and every request is counted
// node bench/teams.js --model ornith-1.5:9b --out teams-out [--url http://localhost:11434] [--jobs a,b] [--runs 1] [--app ../other-mun]
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { jobs, pages } from "./chats.js";
import { bill, split } from "./bill.js";
import { open, flags } from "./watch.js";

const args = flags(process.argv.slice(2));
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(args.out || "teams-out");
const only = args.jobs ? new Set(args.jobs.split(",")) : null;
fs.mkdirSync(out, { recursive: true });
const site = http.createServer((req, res) => res.writeHead(pages[req.url] ? 200 : 404, { "content-type": "text/html" }).end(pages[req.url] || ""));
await new Promise((go) => site.listen(Number(args.web) || 0, "127.0.0.1", go));
const web = `http://127.0.0.1:${site.address().port}`;

const who = (c) => (c.router ? "router" : /You are ([^,]+), an AI agent/.exec(split(c.body).find(([k]) => k === "system")[1])?.[1] || "other");
const acts = (c) => c.next?.map((b) => (b.type === "tool_use" ? `${b.name}(${[b.input.to, b.input.path, b.input.status, b.input.command, b.input.url].filter(Boolean).join(" ").slice(0, 60)})` : b.type)).join(" ");

const { sent, home, api, settle, close } = await open({ url: args.url || "http://localhost:11434", app: path.resolve(args.app || here), temperature: Number(args.temperature) || 0, seed: Number(args.seed) || 1 });
const key = await api("POST", "/api/keys", { label: "bench", provider: "anthropic", secret: "sk-ant-example-key" });

for (let n = 1; n <= (Number(args.runs) || 1); n++) for (const job of jobs.filter((j) => !only || only.has(j.id))) {
  sent.length = 0;
  const project = await api("POST", "/api/projects", { name: `${job.id} ${n}` });
  const team = JSON.parse(fs.readFileSync(path.join(here, "teams", `${job.team}.mun`), "utf8"));
  const agents = [];
  for (const { provider, cheap, ...a } of team.agents) agents.push(await api("POST", "/api/agents", { ...a, keyId: key.id, model: args.model, think: args.think || "off", folder: path.join(home, "work", job.id, String(n), a.name), project: project.id }));
  const at = Date.now();
  let asks = 0;
  let status = "";
  const cuts = [];
  for (const [i, text] of job.asks(web).entries()) {
    await api("POST", "/api/chat", { to: (!i && job.to) || "everyone", text, project: project.id });
    const s = await settle(agents.map((a) => a.id), Number(args.minutes) || 40);
    asks += s.asks;
    status ||= s.status === "idle" ? "" : s.status;
    cuts.push(sent.length);
  }
  const chat = (await api("GET", "/api/state")).chat.filter((m) => m.at >= at);
  const folders = Object.fromEntries(agents.map((a) => [a.name, a.folder]));
  const checks = job.check({ folders, web, chat: chat.filter((m) => !["user", "mun"].includes(m.from)) });
  for (const a of agents) {
    const file = path.join(home, "agents", a.id, "history.json");
    const history = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
    const mine = sent.filter((c) => who(c) === a.name && c.input);
    history.filter((m) => m.role === "assistant").forEach((m, i) => mine[i] && (mine[i].next = m.content));
  }
  const calls = sent.filter((c) => c.input);
  const by = Object.fromEntries([...new Set(calls.map(who))].map((name) => {
    const b = bill(calls.filter((c) => who(c) === name));
    return [name, { calls: calls.filter((c) => who(c) === name).length, input: b.input, output: b.output, cost: b.cost, parts: b.parts }];
  }));
  const { note, ...said } = checks;
  const row = { job: job.id, model: args.model, run: n, ok: !status && Object.values(said).every(Boolean), status, checks, asks, secs: Math.round((Date.now() - at) / 1000), steps: calls.length, thanks: sent.length - cuts[0], ...bill(calls), by, messages: chat.map(({ from, to, text }) => ({ from, to, text })) };
  fs.appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(row) + "\n");
  fs.writeFileSync(path.join(out, `${job.id}-${n}-${Date.now()}.json`), JSON.stringify(sent));
  console.log(`${job.id} ${n} ${row.ok ? "good" : "BAD"} ${status} ${row.secs}s calls ${row.steps} in ${row.input} out ${row.output} $${row.cost.toFixed(4)} ${JSON.stringify(checks)}`);
  for (const [name, b] of Object.entries(by)) console.log(`  ${name} calls ${b.calls} in ${b.input} out ${b.output} ${JSON.stringify(b.parts)}`);
  for (const c of calls) console.log(`    ${who(c).padEnd(10)} ${String(c.input).padStart(6)} ${String(c.output).padStart(5)} ${acts(c) || ""}`);
  for (const m of row.messages) console.log(`    ${m.from} to ${m.to}: ${m.text.replace(/\s+/g, " ").slice(0, 300)}`);
  for (const a of agents) await api("DELETE", `/api/agents/${a.id}`);
}
close();
site.close();
process.exit(0);
