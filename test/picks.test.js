import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-picks-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
const mine = { name: "Qwen", tag: "qwen3:14b", size: 9e9, note: "General work" };
const kept = { name: "Granite", tag: "granite4:7b", size: 4e9, note: "Mine" };
fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ models: [mine, { name: "Granite", tag: "granite4:3b", size: 2.1e9, note: "" }, { name: "Gemma 3", tag: "gemma3:4b", size: 3.3e9, note: "" }, { name: "DeepSeek R1", tag: "deepseek-r1:8b", size: 5.2e9, note: "" }] }));
const store = await import("../src/store.js");
const picks = await import("../src/picks.js");
let server;

test.after(() => {
  server?.close();
  mock.server.close();
});

test("a saved model list loses Granite, Gemma and DeepSeek, gets Qwen Small and keeps changed tags", () => {
  picks.boot();
  const names = () => picks.list().map((m) => m.name);
  assert.deepEqual(picks.list()[0], mine);
  assert.deepEqual(names().filter((n) => ["Granite", "Gemma 3", "DeepSeek R1"].includes(n)), []);
  assert.equal(names().filter((n) => n === "Qwen Small").length, 1);
  assert.equal(picks.small(), "qwen3.5:4b");
  const once = names();
  picks.boot();
  assert.deepEqual(names(), once);
});

test("a tag someone changed stays, even on a model mun dropped", () => {
  store.setSettings({ models: [kept] });
  picks.boot();
  assert.deepEqual(picks.list()[0], kept);
});

test("with no saved list it's the one mun comes with", () => {
  delete store.settings().models;
  picks.boot();
  assert.equal(store.settings().models, undefined);
  assert.equal(picks.list().length, 5);
});

test("the router takes Qwen Small, and Granite only in Developer Mode", async () => {
  const { start } = await import("../src/server.js");
  server = await start({ port: 0 });
  const api = async (method, url, data) => (await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined })).json();
  const key = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
  for (const name of ["Ada", "Bo"]) await api("POST", "/api/agents", { keyId: key.id, name, model: "qwen3:8b" });
  mock.queue.check = () => '{"agents":[{"name":"Ada","step_in":false,"reason":"no"},{"name":"Bo","step_in":false,"reason":"no"}]}';
  const routed = async (tags) => {
    mock.queue.tags = tags;
    const before = (await api("GET", "/api/router")).log.length;
    await api("POST", "/api/chat", { to: "everyone", text: "anyone there?" });
    for (;;) {
      const { log } = await api("GET", "/api/router");
      if (log.length > before) return log.at(-1).model;
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  assert.equal(await routed(["qwen3:8b", "granite4:3b", "qwen3.5:4b"]), "qwen3.5:4b");
  assert.equal(await routed(["qwen3:8b", "granite4:3b"]), "qwen3:8b");
  await api("PATCH", "/api/settings", { developer: true });
  assert.equal(await routed(["qwen3:8b", "granite4:3b"]), "granite4:3b");
  const sent = mock.seen.filter((x) => x.url === "/api/chat" && x.body.format).at(-1).body;
  assert.deepEqual(Object.keys(sent.format.properties), ["Bo", "Ada"], "the lead comes last");
  assert.equal(await routed(["qwen3:8b"]), "qwen3:8b");
});
