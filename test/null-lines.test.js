import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-null-")));
const put = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
  fs.writeFileSync(path.join(home, name), text);
};
const msg = (id, text) => JSON.stringify({ id, from: "user", to: "everyone", text, at: Number(id), project: "main" });
put("agents.json", JSON.stringify([null, { id: "a1", keyId: "local", name: "Ada", model: "x", folder: home, added: 1 }]));
put("chat.json", `[${msg("1", "one")},null]`);
put("chat-new.jsonl", `\n${msg("2", "two")}\nnull\n7\n"x"\n{}\n${msg("3", "three")}`);
put("tasks.json", "null");
put("usage.json", "[]");
put("router.jsonl", `null\n{"id":"r1"}\n{"id`);
put("agents/a1/events.jsonl", `null\n${JSON.stringify({ n: 1, type: "note", text: "hi", at: 5 })}\n3\n`);
put("agents/a1/log.jsonl", "null\n");
put("agents/a1/history.json", "null");
put("agents/a1/inbox.json", "[null]");
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const api = async (url) => (await fetch(`http://localhost:${server.address().port}${url}`, { headers: { "x-mun-token": server.token } })).json();

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  server.close();
  await clear(home);
});

test("mun opens with null and other odd lines in its files, and keeps the rest", async () => {
  const s = await api("/api/state");
  assert.deepEqual(s.chat.map((m) => m.text), ["one", "two", "three"]);
  assert.deepEqual(s.agents.map((a) => a.name), ["Ada"]);
  assert.deepEqual(s.tasks, []);
  assert.deepEqual((await api("/api/router")).log, [{ id: "r1" }]);
  assert.deepEqual((await api("/api/agents/a1")).events.map((e) => e.text), ["hi"]);
  assert.ok(fs.readdirSync(home).some((f) => f.startsWith("usage.json.broken-")));
});
