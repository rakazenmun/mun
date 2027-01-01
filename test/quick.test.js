import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-quick-"));
process.env.MUN_HOME = home;
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, "#!/bin/sh\ncase \"$1 $2\" in\n  \"image inspect\") exec sleep 20 ;;\nesac\nexit 0\n", { mode: 0o755 });
process.env.MUN_BOX_ENGINE = process.platform === "win32" ? `sh ${fake}` : fake;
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

test("a pasted key makes one agent ready to chat", async () => {
  const bad = await api("POST", "/api/try", { secret: "hello there" });
  assert.match(bad.body.error, /can't tell which company/);
  const a = (await api("POST", "/api/try", { secret: "sk-ant-example-key" })).body;
  assert.equal(a.name, "Ada");
  assert.equal(a.model, "claude-test");
  const state = (await api("GET", "/api/state")).body;
  const key = state.keys.find((k) => k.id === a.keyId);
  assert.equal(key.provider, "anthropic");
  assert.equal(key.label, "Anthropic");
  const b = (await api("POST", "/api/try", { keyId: key.id })).body;
  assert.equal(b.name, "Ada 2");
  assert.equal(b.keyId, key.id);
});

test("being offline isn't blamed on the key you paste", async () => {
  process.env.MUN_ANTHROPIC_URL = "http://127.0.0.1:9";
  const { body } = await api("POST", "/api/try", { secret: "sk-ant-example-key-3" });
  process.env.MUN_ANTHROPIC_URL = mock.url;
  assert.equal(body.error, "Couldn't reach Anthropic. Check your internet connection, then try again.");
});

test("commands don't wait for a box that is still setting up", async () => {
  const store = await import("../src/store.js");
  const box = await import("../src/box.js");
  const { runTool } = await import("../src/tools.js");
  store.setSettings({ boxes: true });
  const asked = [];
  const out = await runTool({ id: "q1", name: "Q", folder: home }, "run_command", { command: "echo hi", reason: "check" }, { ask: async (r) => (asked.push(r), "allow"), signal: new AbortController().signal });
  assert.equal(asked.length, 1);
  assert.match(asked[0].detail, /while its box sets up/);
  assert.match(out.output, /^\[host, the box is still setting up\]/);
  assert.match(out.output, /hi/);
  assert.equal(box.info().status, "starting");
  store.setSettings({ boxes: false });
});

test("an app can wake an agent through its webhook URL", async () => {
  const a = (await api("POST", "/api/try", { secret: "sk-ant-example-key-2" })).body;
  mock.queue.by[a.name] = [[{ text: "On it." }]];
  const [t] = (await api("POST", `/api/agents/${a.id}/triggers`, { source: "web", text: "Check the order" })).body.triggers;
  const store = await import("../src/store.js");
  const secret = store.listTriggers().find((x) => x.id === t.id).secret;
  const hit = (q, headers = {}) => fetch(`${base}/hook/${t.id}${q}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: '{"order":7}' });
  assert.equal((await hit("?key=nope")).status, 401);
  assert.equal((await hit(`?key=${secret}`)).status, 200);
  const d = await until(async () => {
    const d = (await api("GET", `/api/agents/${a.id}`)).body;
    return d.events.some((e) => e.type === "msg" && e.dir === "in" && e.text.startsWith("(Webhook) Check the order")) && d;
  });
  assert.match(d.events.find((e) => e.type === "msg" && e.dir === "in").text, /"order": 7/);
});
