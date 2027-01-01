import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cheap-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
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

const models = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body.stream && JSON.stringify(s.body.system).includes(`You are ${name},`)).map((s) => s.body.model);
const finished = (id) => until(async () => {
  const d = (await api("GET", `/api/agents/${id}`)).body;
  return d.spend.runs.at(-1)?.end && d;
});

test("easy steps go to the cheap model and the saving is counted", async () => {
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-cheap" })).body;
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Cheapo", model: "claude-sonnet-5-5", cheap: "claude-haiku-5-5" })).body;
  assert.equal(a.cheap, "claude-haiku-5-5");
  mock.queue.by.Cheapo = [
    [{ tool: "write_file", input: { path: "a.txt", content: "a" } }],
    [{ tool: "read_file", input: { path: "missing.txt" } }],
    [{ text: "Done." }],
  ];
  await api("POST", "/api/chat", { to: "Cheapo", text: "go" });
  const d = await finished(a.id);
  assert.deepEqual(models("Cheapo"), ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-sonnet-5-5"]);
  assert.equal(d.spend.total.cheap, 1);
  assert.ok(d.spend.total.saved > 0);
});

test("a cheap model that fails hands the step back to the main model", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.label === "k");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Fallo", model: "claude-sonnet-5-5", cheap: "claude-nope" })).body;
  mock.queue.by.Fallo = [
    [{ tool: "write_file", input: { path: "b.txt", content: "b" } }],
    { fail: "model: claude-nope not found" },
    [{ text: "Done." }],
  ];
  await api("POST", "/api/chat", { to: "Fallo", text: "go" });
  const d = await finished(a.id);
  assert.deepEqual(models("Fallo"), ["claude-sonnet-5-5", "claude-nope", "claude-sonnet-5-5"]);
  assert.ok(d.events.some((e) => e.type === "note" && e.text.includes("claude-nope failed")));
  assert.equal(d.spend.total.cheap, 0);
});

test("a cheap model at its limit is used again once that resets", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.label === "k");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Limo", model: "claude-sonnet-5-5", cheap: "claude-haiku-4-5" })).body;
  const write = (n) => [{ tool: "write_file", input: { path: `${n}.txt`, content: n } }];
  mock.queue.by.Limo = [write("a"), { limit: 6 }, write("b"), write("c"), [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Limo", text: "go" });
  const d = await finished(a.id);
  assert.deepEqual(models("Limo"), ["claude-sonnet-5-5", "claude-haiku-4-5", "claude-sonnet-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5"]);
  assert.ok(d.events.some((e) => e.type === "note" && /^The cheap model claude-haiku-4-5 hit its limit, so Limo uses claude-sonnet-5-5 until it resets\.$/.test(e.text)));
  await new Promise((r) => setTimeout(r, 6100));
  mock.queue.by.Limo = [write("d"), [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Limo", text: "more" });
  await until(() => models("Limo").length === 7);
  assert.equal(models("Limo").at(-1), "claude-haiku-4-5");
});

test("the switch is off unless a cheap model is set", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.label === "k");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Plain", model: "claude-sonnet-5-5" })).body;
  mock.queue.by.Plain = [[{ tool: "write_file", input: { path: "c.txt", content: "c" } }], [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Plain", text: "go" });
  await finished(a.id);
  assert.deepEqual(models("Plain"), ["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  await api("PATCH", `/api/agents/${a.id}`, { cheap: "claude-haiku-5-5" });
  assert.equal((await api("GET", `/api/agents/${a.id}`)).body.agent.cheap, "claude-haiku-5-5");
});
