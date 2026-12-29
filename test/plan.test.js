import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-plan-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = mock.url + "/oa";
process.env.MUN_GEMINI_URL = mock.url;
const { start } = await import("../src/server.js");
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

test("plan first holds changes until the user says go ahead", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Careful", model: "claude-test", plan: true });
  assert.equal(agent.plan, true);
  mock.queue.by.Careful = [
    [{ tool: "write_file", input: { path: "a.txt", content: "early" } }],
    [{ tool: "show_plan", input: { plan: "1. Write a.txt\n2. Tell you" } }],
    [{ tool: "write_file", input: { path: "a.txt", content: "hi" } }],
    [{ tool: "send_message", input: { to: "user", text: "Done." } }],
  ];
  await api("POST", "/api/chat", { to: "Careful", text: "make a.txt" });
  const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
  assert.equal(req.kind, "plan");
  assert.equal(req.detail, "1. Write a.txt\n2. Tell you");
  assert.equal(fs.existsSync(path.join(agent.folder, "a.txt")), false);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  await until(async () => !mock.queue.by.Careful.length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  assert.equal(fs.readFileSync(path.join(agent.folder, "a.txt"), "utf8"), "hi");
  const tools = mock.seen.find((s) => s.body?.tools)?.body.tools.map((t) => t.name);
  assert.ok(tools.includes("show_plan"));
  const events = (await api("GET", `/api/agents/${agent.id}`)).events.filter((e) => e.type === "tool");
  assert.deepEqual(events.map((e) => `${e.name}:${e.status}`), ["write_file:denied", "show_plan:done", "write_file:done"]);
  assert.match(events[0].output, /show_plan/);
  assert.equal(events[1].label, "2 steps");
});

test("the lead can make a helper agent for a job", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "two", secret: "sk-ant-test-654321" });
  const proj = await api("POST", "/api/projects", { name: "Helpers" });
  const boss = await api("POST", "/api/agents", { keyId: key.id, name: "Boss", model: "claude-test", project: proj.id });
  await api("POST", "/api/agents", { keyId: key.id, name: "Other", model: "claude-test", project: proj.id });
  mock.queue.by.Boss = [[{ tool: "make_agent", input: { name: "Scout", role: "Finds docs." } }], [{ tool: "make_agent", input: { name: "Scout", role: "Finds docs.", job: "Find the Node docs." } }], [{ text: "ok" }], [{ text: "thanks" }]];
  mock.queue.by.Scout = [[{ tool: "send_message", input: { to: "Boss", text: "Found them." } }]];
  await api("POST", "/api/chat", { to: "Boss", text: "get help", project: proj.id });
  const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
  assert.deepEqual([req.kind, req.detail, req.reason], ["helper", "Scout", "Finds docs."]);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  await until(() => !mock.queue.by.Scout.length && mock.queue.by.Boss.length === 0);
  const scout = (await api("GET", "/api/state")).agents.find((a) => a.name === "Scout");
  assert.deepEqual([scout.keyId, scout.model, scout.project], [key.id, "claude-test", proj.id]);
  assert.match(scout.role, /Boss made you for a job/);
  const chat = (await api("GET", "/api/state")).chat.filter((m) => m.project === proj.id).map((m) => `${m.from}>${m.to}: ${m.text}`);
  assert.ok(chat.includes("Boss>Scout: Find the Node docs."));
  assert.ok(chat.includes("Scout>Boss: Found them."));
  assert.ok(!chat.some((m) => m.endsWith("undefined")));
  const first = (await api("GET", `/api/agents/${boss.id}`)).events.find((e) => e.type === "tool");
  assert.equal(first.status, "failed");
  assert.match(first.output, /needs 'job'/);
  const tools = mock.seen.filter((s) => s.body?.tools).map((s) => s.body.tools.map((t) => t.name));
  assert.ok(tools.some((t) => t.includes("make_agent")));
});

test("a lead that tries to make an agent it already has is sent to that agent", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "four", secret: "sk-ant-test-888321" });
  const proj = await api("POST", "/api/projects", { name: "Same" });
  const lead = await api("POST", "/api/agents", { keyId: key.id, name: "Lee", model: "claude-test", project: proj.id });
  await api("POST", "/api/agents", { keyId: key.id, name: "Coder", model: "claude-test", project: proj.id });
  const job = { role: "Writes code.", job: "Write hello.py." };
  mock.queue.by.Lee = [[{ tool: "make_agent", input: { name: "coder", ...job } }], [{ tool: "make_agent", input: { name: "Lee", ...job } }], [{ tool: "send_message", input: { to: "Coder", text: "Write hello.py." } }]];
  mock.queue.by.Coder = [[{ tool: "send_message", input: { to: "user", text: "Done." } }]];
  await api("POST", "/api/chat", { to: "Lee", text: "write hello.py", project: proj.id });
  const said = () => api("GET", "/api/state").then((s) => s.chat.filter((m) => m.project === proj.id).map((m) => `${m.from}>${m.to}: ${m.text}`));
  await until(async () => (await said()).includes("Coder>user: Done."));
  const state = await api("GET", "/api/state");
  assert.equal(state.requests.length, 0);
  assert.equal(state.agents.filter((a) => a.project === proj.id).length, 2);
  const rows = (await api("GET", `/api/agents/${lead.id}`)).events.filter((e) => e.type === "tool");
  assert.match(rows[0].output, /^Coder is already here\. Give it the job with send_message, to 'Coder'\./);
  assert.equal(rows[1].output, "The name 'Lee' is taken.");
  assert.ok((await said()).includes("Lee>Coder: Write hello.py."));
});

test("a helper that ends its job with plain text still answers the lead, and only once", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "three", secret: "sk-ant-test-777321" });
  const proj = await api("POST", "/api/projects", { name: "Plain" });
  const lead = await api("POST", "/api/agents", { keyId: key.id, name: "Max", model: "claude-test", project: proj.id });
  mock.queue.by.Max = [[{ tool: "make_agent", input: { name: "Rome", role: "Writes numbers.", job: "Write 2026 in Roman numerals." } }], [{ text: "Rome is on it." }], [{ tool: "send_message", input: { to: "Rome", text: "Thanks." } }, { tool: "send_message", input: { to: "user", text: "It's MMXXVI." } }]];
  mock.queue.by.Rome = [[{ text: "MMXXVI" }], [{ text: "You're welcome." }]];
  await api("POST", "/api/chat", { to: "Max", text: "2026 in Roman numerals", project: proj.id });
  const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
  await api("POST", `/api/requests/${req.id}`, { choice: "once" });
  await until(() => !mock.queue.by.Rome.length);
  await until(async () => (await api("GET", "/api/state")).agents.filter((a) => a.project === proj.id).every((a) => a.status === "idle"));
  const chat = (await api("GET", "/api/state")).chat.filter((m) => m.project === proj.id).map((m) => `${m.from}>${m.to}: ${m.text}`);
  assert.deepEqual(chat.filter((m) => m.startsWith("Rome>")), ["Rome>Max: MMXXVI"]);
  assert.ok(chat.includes("Max>user: It's MMXXVI."));
  assert.ok((await api("GET", `/api/agents/${lead.id}`)).events.some((e) => e.type === "msg" && e.from === "Rome" && e.text === "MMXXVI"));
});
