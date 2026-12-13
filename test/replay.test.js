import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-replay-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 8000) {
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

test("replay splits an agent's events into runs in order", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Writer", model: "claude-test" });
  assert.deepEqual((await api("GET", `/api/agents/${agent.id}/runs`)).runs, []);
  mock.queue.by.Writer = [
    [{ thinking: "I should list the folder first." }, { tool: "list_files", input: { path: "." } }],
    [{ thinking: "It's empty." }, { text: "The folder is empty." }],
    [{ text: "Hi again." }],
  ];
  const idle = async () => !mock.queue.by.Writer.length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle";
  await api("POST", "/api/chat", { to: "Writer", text: "what's in your folder?" });
  await until(async () => mock.queue.by.Writer.length === 1 && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  await api("POST", "/api/chat", { to: "Writer", text: "hello" });
  await until(idle);
  const { runs } = await api("GET", `/api/agents/${agent.id}/runs`);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].events.map((e) => e.type).slice(0, 4), ["msg", "thinking", "tool", "thinking"]);
  assert.equal(runs[0].events[0].text, "what's in your folder?");
  assert.equal(runs[0].events[1].text, "I should list the folder first.");
  assert.equal(runs[0].events[2].name, "list_files");
  assert.ok(runs[0].events.some((e) => e.type === "msg" && e.dir === "out" && /empty/.test(e.text)));
  assert.equal(runs[1].events[0].text, "hello");
  assert.ok(runs[0].start <= runs[1].start);
  assert.ok(runs.flatMap((r) => r.events).every((e, i, all) => !i || all[i - 1].n < e.n));
});
