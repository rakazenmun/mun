import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-deny-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const share = await import("../src/share.js");
const broker = await import("../src/broker.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const key = await api("POST", "/api/keys", { label: "local", provider: "ollama", url: mock.url });
const ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "qwen3:8b" });
const state = () => api("GET", "/api/state");
const events = async () => (await api("GET", `/api/agents/${ada.id}`)).events;
const idle = async () => !mock.queue.ollama.length && (await state()).agents[0].status === "idle";
const heard = () => mock.seen.filter((s) => s.url === "/api/chat" && s.body.stream).at(-1).body.messages.filter((m) => m.role === "tool").at(-1).content;
const bye = [{ tool: "send_message", input: { to: "user", text: "ok" } }];

async function deny(call, body) {
  mock.queue.ollama.push([call], bye);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  const req = await until(async () => (await state()).requests[0]);
  await api("POST", `/api/requests/${req.id}`, { choice: "deny", ...body });
  await until(idle);
  return (await events()).filter((e) => e.type === "tool").at(-1);
}

test("the agent, the chat and the log get the reason for a deny", async () => {
  const step = await deny({ tool: "run_command", input: { command: "rm -rf old", reason: "clean up" } }, { why: "  keep old,\n delete tmp instead " });
  assert.equal(step.status, "denied");
  assert.equal(step.output, "The user denied this command.\nTheir reason: keep old, delete tmp instead");
  assert.equal(heard(), "The user denied this command. The user decided this, not you.\nTheir reason: keep old, delete tmp instead");
  const { log } = await api("GET", `/api/agents/${ada.id}/log`);
  const ask = log.findLast((e) => e.kind === "ask");
  assert.deepEqual([ask.answer, ask.reason, ask.why], ["denied", "clean up", "keep old, delete tmp instead"]);
  assert.match(log.findLast((e) => e.kind === "tool").output, /delete tmp instead/);
});

test("a deny with no reason still says who denied it", async () => {
  const step = await deny({ tool: "run_command", input: { command: "ls /", reason: "look" } }, {});
  assert.equal(step.output, "The user denied this command.");
  assert.equal(step.why, "");
  assert.equal(heard(), "The user denied this command. The user decided this, not you.");
});

test("a tool call written as text gets the reason too", async () => {
  const step = await deny({ text: 'I would send {"name": "send_message", "arguments": {"to": "user", "text": "hi"}}' }, { why: "don't send that" });
  assert.equal(step.output, "The user denied send_message.\nTheir reason: don't send that");
  assert.match(heard(), /not you\.\nTheir reason: don't send that$/);
});

test("an allow drops the reason", async () => {
  const wait = broker.ask(ada, { kind: "web", target: "example.com" });
  await api("POST", `/api/requests/${broker.list().at(-1).id}`, { choice: "once", why: "never mind" });
  assert.deepEqual(await wait, { choice: "once", why: "", saw: true });
});

test("a long reason is cut and a shared run escapes it", async () => {
  const step = await deny({ tool: "run_command", input: { command: "ls > x", reason: "look" } }, { why: `<img src=x onerror=alert(1)> ${"y".repeat(900)}` });
  assert.equal(step.why.length, 500);
  const { html } = share.page(ada, [step]);
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!share.page(ada, [step], { output: false }).html.includes("onerror"));
});

test("not yet can say what to change in a plan", async () => {
  await api("PATCH", `/api/agents/${ada.id}`, { plan: true });
  const step = await deny({ tool: "show_plan", input: { plan: "1. Write a.txt" } }, { why: "write b.txt" });
  assert.equal(step.note, "not yet");
  assert.equal(heard(), "The user said not yet. Don't start.\nTheir reason: write b.txt\nChange the plan to fit and show it again.");
  await deny({ tool: "show_plan", input: { plan: "1. Write a.txt" } }, {});
  assert.equal(heard(), "The user said not yet. Don't start. Ask them what to change.");
  await api("PATCH", `/api/agents/${ada.id}`, { plan: false });
});

test("stopping an agent gives no reason", async () => {
  mock.queue.ollama.push([{ tool: "run_command", input: { command: "ls > x", reason: "look" } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  await until(async () => (await state()).requests[0]);
  await api("POST", `/api/agents/${ada.id}/stop`);
  await until(idle);
  const step = (await events()).filter((e) => e.type === "tool").at(-1);
  assert.equal(step.output, "Stopped by the user.");
  assert.equal(step.why, "");
});
