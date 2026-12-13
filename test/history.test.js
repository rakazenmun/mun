import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-history-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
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

test.after(() => server.close());

const say = (text) => ({ role: "user", content: [{ type: "text", text }] });
const reply = (text) => ({ role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: "s" }, { type: "text", text }] });

test("long chats get summarized", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Long", model: "mun-test" });
  const r = agents.get(a.id);
  r.history = [];
  for (let i = 0; i < 20; i++) r.history.push(say(`ask ${i} ` + "x".repeat(100)), reply(`answer ${i} ` + "y".repeat(100)));
  let sent = "";
  const fake = {
    ask: async ({ text }) => {
      sent = text;
      return { text: "They asked 20 things.", usage: { input: 1, output: 1 } };
    },
    addUser: (h, text) => h.push({ role: "user", content: [{ type: "text", text }] }),
  };
  const key = { id: "test", provider: "anthropic" };
  assert.equal(await agents.compact(r, fake, key, 1e6, 1000), false);
  assert.equal(await agents.compact(r, fake, key, 2000, 1000), true);
  assert.match(sent, /ask 0/);
  assert.match(r.history[0].content[0].text, /^\[summary\][\s\S]*They asked 20 things\./);
  assert.equal(r.history[1].role, "assistant");
  assert.ok(r.history.length < 20);
  assert.ok(r.history.slice(0, -1).every((m) => m.role === "user" || m.content.every((b) => b.type !== "thinking")));
  assert.equal(r.history.at(-1).content[0].type, "thinking");
  assert.match(r.events.at(-1).text, /Summarized older messages/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "history.json"))).length, r.history.length);
  assert.equal(await agents.compact(r, fake, { id: "test", provider: "test" }, 10, 5), false);
});

test("retry picks a failed reply back up", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Again", model: "mun-test" });
  const r = agents.get(a.id);
  agents.retry(a.id);
  await until(() => r.status === "error");
  assert.equal(r.events.at(-1).type, "error");
  r.history.push({ role: "user", content: "[chat] user to you: hi" });
  await api("POST", `/api/agents/${a.id}/retry`);
  await until(() => r.status === "idle" && r.events.some((e) => e.type === "msg" && e.dir === "out"));
  assert.match(r.events.findLast((e) => e.type === "msg").text, /Test reply to "hi"/);
});
