#!/usr/bin/env node
// three jobs and a follow-up with the same sensible steps every time, by hand, through the boss and through a lead, on a fake server. counts what mun sends, so a model can't change the numbers
// node bench/boss-steps.js [--jobs 3]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../test/mock.js";
import { bill, split } from "./bill.js";
import { flags } from "./watch.js";

const args = flags(process.argv.slice(2));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-boss-steps-"));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });
const { start } = await import("../src/server.js");
const server = await start({ port: 0, quiet: true });
const all = ["Bread", "Cake", "Tea", "Jam", "Milk", "Salt", "Rice", "Figs"].slice(0, Number(args.jobs) || 3);
const page = (n) => `# ${n}\n\n${`${n} is on the shelf by the door, and it comes in fresh every morning. `.repeat(8)}\n`;
const job = (n) => `Write ${n.toLowerCase()}.md, a page of about 100 words on our ${n.toLowerCase()} for the shop's site. Say that it's fresh every morning and where it stands.`;
const more = "Add that it's half price after 6 PM.";
const use = (tool, input) => ({ tool, input });
const say = (text) => [{ text }];
const queue = (name, ...steps) => (mock.queue.by[name] ||= []).push(...steps);

async function api(method, p, data) {
  const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  const got = await res.json();
  if (got?.error) throw new Error(`${method} ${p}: ${got.error}`);
  return got;
}

async function settle() {
  for (let calm = 0; calm < 8; await new Promise((go) => setTimeout(go, 50))) {
    const s = await api("GET", "/api/state");
    for (const q of s.requests) await api("POST", `/api/requests/${q.id}`, { choice: "once" });
    const busy = [...s.agents, s.boss.agent].filter(Boolean).some((a) => a.queued || ["working", "waiting"].includes(a.status)) || s.boss.jobs.some((j) => ["on", "later"].includes(j.state));
    calm = busy || s.requests.length ? 0 : calm + 1;
  }
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "bench", secret: "sk-ant-example-key" });
const model = "claude-sonnet-5-6";
const work = (n, end) => {
  queue(n, [use("write_file", { path: `${n.toLowerCase()}.md`, content: page(n) })], end(`Wrote ${n.toLowerCase()}.md, 104 words.`));
};
const again = (n, end) => queue(n, [use("edit_file", { path: `${n.toLowerCase()}.md`, old: `# ${n}\n`, new: `# ${n}\n\nHalf price after 6 PM.\n` })], end("Added the half price line."));

const ways = {
  async hand() {
    for (const n of all) await api("POST", "/api/agents", { keyId: key.id, name: n, model });
    for (const n of all) work(n, say);
    for (const n of all) await api("POST", "/api/chat", { to: n, text: job(n) });
    await settle();
    again(all[0], say);
    await api("POST", "/api/chat", { to: all[0], text: more });
  },
  async boss() {
    await api("POST", "/api/boss/open");
    for (const n of all) work(n, say);
    queue("the boss chat", all.map((n) => use("start_agent", { name: n, job: job(n), where: "new" })));
    await api("POST", "/api/boss", { text: all.map(job).join("\n") });
    await settle();
    again(all[0], say);
    queue("the boss chat", [use("tell_agent", { agent: all[0], text: more })]);
    await api("POST", "/api/boss", { text: `${all[0]}: ${more}` });
  },
  async lead() {
    await api("POST", "/api/agents", { keyId: key.id, name: "Lead", model, role: "Hand out the work and tell the user when it's done." });
    const back = (text) => [use("send_message", { to: "Lead", text })];
    for (const n of all) work(n, back);
    queue("Lead", all.map((n) => use("make_agent", { name: n, role: "Writes pages for the shop's site.", job: job(n) })), say("Three helpers are on it."), ...all.map((n) => say(`${n} is done.`)));
    await api("POST", "/api/chat", { to: "Lead", text: `Make a helper for each.\n${all.map(job).join("\n")}` });
    await settle();
    mock.queue.by.Lead = [];
    again(all[0], back);
    queue("Lead", [use("send_message", { to: all[0], text: more })], say("It's on it."), say("Added."));
    await api("POST", "/api/chat", { to: "Lead", text: `${all[0]}: ${more}` });
  },
};

const PER = 3.6;
const rows = {};
for (const [way, go] of Object.entries(ways)) {
  mock.seen.length = 0;
  mock.queue.by = {};
  await go();
  await settle();
  const calls = mock.seen.filter((s) => s.url.startsWith("/v1/messages")).map(({ body }) => ({ body, who: /You are ([^,]+),/.exec(split(body).find(([k]) => k === "system")[1])?.[1], input: Math.round(split(body).reduce((n, [, s]) => n + s.length, 0) / PER), output: 0 }));
  const by = Object.groupBy(calls, (c) => (["the boss chat", "Lead"].includes(c.who) ? c.who : "the agents"));
  rows[way] = Object.fromEntries(Object.entries({ all: calls, ...by }).map(([k, list]) => {
    const parts = Object.values(Object.groupBy(list, (c) => c.who)).map((l) => bill(l));
    const sum = (f) => parts.reduce((n, p) => n + p[f], 0);
    return [k, { calls: list.length, input: sum("input"), new: sum("written"), cached: sum("cached") }];
  }));
  for (const a of (await api("GET", "/api/state")).agents) await api("DELETE", `/api/agents/${a.id}`);
  await api("POST", "/api/boss/clear");
}
for (const [way, r] of Object.entries(rows)) for (const [who, x] of Object.entries(r)) console.log(way.padEnd(5), who.padEnd(14), `calls ${String(x.calls).padStart(2)}  read ${String(x.input).padStart(6)}  new ${String(x.new).padStart(6)}  cached ${String(x.cached).padStart(6)}`);
server.closeAllConnections();
server.close();
mock.server.closeAllConnections();
mock.server.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
