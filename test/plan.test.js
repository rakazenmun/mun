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
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 5000) {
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
});
