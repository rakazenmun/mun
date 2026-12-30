#!/usr/bin/env node
// the same three jobs and a follow-up, by hand in separate chats and through the boss, on a free local model with every token counted
// node bench/boss-cost.js --model qwen3.5:4b --way hand|boss --out cost-out [--url http://localhost:11434] [--run 1] [--think off]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { flags } from "./watch.js";

const args = flags(process.argv.slice(2));
const out = path.resolve(args.out || "cost-out");
fs.mkdirSync(out, { recursive: true });
const seed = Number(args.run) || 1;

const jobs = [
  { name: "Cart", text: "in cart.js the total ignores qty, fix it", ok: (f) => /qty/.test(f["cart.js"]) && run(f, "cart.js", "total([{price:2,qty:3},{price:1,qty:1}])") === 7 },
  { name: "Footer", text: "the footer in index.html says 2024, make it 2026", ok: (f) => /2026/.test(f["index.html"]) && !/2024/.test(f["index.html"]) },
  { name: "Money", text: "add a function money(n) to format.js that gives 3.5 as \"$3.50\", and export it like the others", ok: (f) => run(f, "format.js", "money(3.5)") === "$3.50" && run(f, "format.js", "up('a')") === "A" },
];
const more = { name: "Footer", text: "the footer should also say \"All rights reserved.\" after the year", ok: (f) => /2026[^<]*All rights reserved\./.test(f["index.html"]) };

const files = {
  "cart.js": "function total(items) {\n  let sum = 0;\n  for (const item of items) sum += item.price;\n  return sum;\n}\n\nmodule.exports = { total };\n",
  "format.js": "const up = (s) => s.toUpperCase();\n\nmodule.exports = { up };\n",
  "index.html": "<!doctype html>\n<title>Shop</title>\n<main id=\"list\"></main>\n<footer>© 2024 Shop</footer>\n",
};

function run(f, file, code) {
  try {
    const m = { exports: {} };
    new Function("module", "exports", f[file])(m, m.exports);
    return new Function("m", `return m.${code};`)(m.exports);
  } catch {
    return null;
  }
}

const sent = [];
const proxy = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw && JSON.parse(raw);
  const call = req.url === "/api/chat" && { at: Date.now(), text: "", system: body.messages[0]?.content || "", chars: raw.length };
  if (call) {
    sent.push(call);
    body.options = { ...body.options, seed, temperature: 0 };
  }
  const up = http.request((args.url || "http://localhost:11434") + req.url, { method: req.method, headers: { "content-type": "application/json" } }, (r) => {
    res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] || "text/plain" });
    r.on("data", (c) => {
      if (call) call.text += c;
      res.write(c);
    });
    r.on("close", () => res.end());
  });
  up.on("error", () => (res.headersSent ? res.end() : res.writeHead(502).end()));
  res.on("close", () => up.destroy());
  up.end(raw ? JSON.stringify(body) : undefined);
});
await new Promise((go) => proxy.listen(0, "127.0.0.1", go));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-boss-cost-"));
Object.assign(process.env, { MUN_HOME: path.join(home, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { start } = await import("../src/server.js");
const server = await start({ port: 0, quiet: true });

async function api(method, p, data) {
  const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  const got = await res.json();
  if (got?.error) throw new Error(`${method} ${p}: ${got.error}`);
  return got;
}

const cwd = path.join(home, "code", "shop");
fs.mkdirSync(cwd, { recursive: true });
for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text);
for (const a of [["init", "-q", "-b", "main"], ["config", "user.name", "Test"], ["config", "user.email", "test@example.com"], ["add", "."], ["commit", "-qm", "first"]]) execFileSync("git", a, { cwd });
const key = await api("POST", "/api/keys", { label: "bench", provider: "ollama", url: `http://127.0.0.1:${proxy.address().port}` });
const base = { keyId: key.id, model: args.model, ...(args.think && { think: args.think }) };

async function settle() {
  for (let calm = 0, end = Date.now() + 25 * 60e3; Date.now() < end; await new Promise((go) => setTimeout(go, 500))) {
    const s = await api("GET", "/api/state");
    for (const q of s.requests) await api("POST", `/api/requests/${q.id}`, { choice: ["path", "open"].includes(q.kind) ? "deny" : "once" }).catch(() => {});
    const list = [...s.agents, s.boss.agent].filter(Boolean);
    const busy = list.some((a) => a.queued || ["working", "waiting"].includes(a.status)) || s.boss.jobs.some((j) => ["on", "later"].includes(j.state));
    calm = busy ? 0 : calm + 1;
    if (calm > 5) return true;
  }
  return false;
}

const at = Date.now();
let fine;
if (args.way === "hand") {
  for (const j of jobs) await api("POST", "/api/agents", { ...base, name: j.name, repo: cwd });
  for (const j of jobs) await api("POST", "/api/chat", { to: j.name, text: j.text });
  fine = await settle();
  await api("POST", "/api/chat", { to: more.name, text: more.text });
} else {
  // new agents think like the ones already in the folder
  await api("POST", "/api/agents", { ...base, name: "Idle", repo: cwd });
  await api("POST", "/api/boss/open");
  const { boss } = await api("GET", "/api/state");
  await api("PATCH", `/api/agents/${boss.agent.id}`, { ...base, think: "off" });
  await api("POST", "/api/boss", { text: `three things in ${cwd}, one agent on each: ${jobs.map((j, n) => `${n + 1}. ${j.text}`).join(". ")}` });
  fine = await settle();
  await api("POST", "/api/boss", { text: more.text });
}
fine = (await settle()) && fine;

const { agents, boss } = await api("GET", "/api/state");
const left = agents.map((a) => ({ name: a.name, files: Object.fromEntries(Object.keys(files).map((f) => [f, fs.existsSync(path.join(a.folder, f)) ? fs.readFileSync(path.join(a.folder, f), "utf8") : ""])) }));
const checks = Object.fromEntries([...jobs, { ...more, name: "Follow-up" }].map((j) => [j.name, left.some((a) => j.ok(a.files))]));
const who = (c) => (/You are the boss chat/.test(c.system) ? "Boss" : /You are ([^,]+), an AI agent/.exec(c.system)?.[1] || "other");
const by = {};
for (const c of sent) {
  const end = c.text.split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  }).findLast((l) => l.done) || {};
  const b = (by[who(c)] ||= { calls: 0, input: 0, output: 0 });
  b.calls++;
  b.input += end.prompt_eval_count || 0;
  b.output += end.eval_count || 0;
}
const sum = (k) => Object.values(by).reduce((t, b) => t + b[k], 0);
const row = { way: args.way, model: args.model, run: seed, fine, checks, secs: Math.round((Date.now() - at) / 1000), calls: sum("calls"), input: sum("input"), output: sum("output"), by, agents: agents.map((a) => a.name), jobs: boss.jobs.map((j) => [j.name, j.state, j.text]), left };
fs.appendFileSync(path.join(out, "results.jsonl"), `${JSON.stringify(row)}\n`);
console.log(JSON.stringify({ ...row, left: undefined }, null, 1));
server.close();
proxy.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
