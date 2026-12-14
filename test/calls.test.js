import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-calls-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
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

const finished = (id) => until(async () => {
  const d = (await api("GET", `/api/agents/${id}`)).body;
  return d.spend.runs.at(-1)?.end && d;
});

test("each call keeps what it sent and what it cost", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-example-key" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Penny", model: "claude-sonnet-5-5" })).body;
  mock.queue.by.Penny = [
    [{ thinking: "let me write it" }, { tool: "write_file", input: { path: "a.txt", content: "a".repeat(4000) } }],
    [{ tool: "read_file", input: { path: "a.txt" } }],
    [{ text: "Done." }],
  ];
  await api("POST", "/api/chat", { to: "Penny", text: "go" });
  await finished(a.id);
  const { calls } = (await api("GET", `/api/agents/${a.id}/calls`)).body;
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.kind === "step" && c.model === "claude-sonnet-5-5"));
  for (const c of calls) {
    const ins = ["system", "tools", "chat", "results", "shots", "past"].reduce((n, k) => n + c.parts[k], 0);
    assert.ok(Math.abs(ins - c.input) <= 6);
    assert.equal(c.parts.think + c.parts.reply, c.output);
    const spent = Object.values(c.costs).reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(spent - c.cost) < 1e-9);
  }
  assert.ok(calls[0].parts.tools > 0 && calls[0].parts.system > 0);
  assert.equal(calls[0].parts.results, 0);
  assert.ok(calls[2].parts.results > calls[1].parts.results);
  assert.ok(calls[2].parts.chat > 0);
  const saved = JSON.parse(fs.readFileSync(path.join(home, "agents", a.id, "calls.json"), "utf8"));
  assert.equal(saved.length, 3);
  assert.equal((await api("GET", "/api/agents/nope/calls")).status >= 400, true);
});
