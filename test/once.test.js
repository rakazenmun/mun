import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = (process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-once-")));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const once = await import("../src/once.js");
const server = await start({ port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => {
  server.close();
  server.closeAllConnections();
});

async function ask(method, url, body, mark) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", ...(mark && { "x-mun-once": mark }) }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const said = (text) => store.chatLog().filter((m) => m.text === text).length;
const ada = (await ask("POST", "/api/agents", { keyId: "test", name: "Ada", model: "mun-test" })).body;

test("a message sent again with the same mark lands once and gets the same answer", async () => {
  const send = () => ask("POST", "/api/chat", { to: "Ada", text: "one" }, "mark-one-1");
  const all = await Promise.all([send(), send(), send()]);
  assert.deepEqual(new Set(all.map((r) => r.body.id)).size, 1);
  assert.equal((await send()).body.id, all[0].body.id);
  assert.equal(said("one"), 1);
  assert.equal((await ask("GET", "/api/once/mark-one-1")).body.done, true);
  assert.equal((await ask("GET", "/api/once/mark-one-2")).body.done, false);
});

test("without a mark, or with a bad one, the same words land each time", async () => {
  for (const mark of [undefined, "", "short", "x".repeat(65), "has spaces in it"]) await ask("POST", "/api/chat", { to: "Ada", text: "two" }, mark);
  assert.equal(said("two"), 5);
});

test("one that failed runs again, and a mark never answers for something else", async () => {
  const bad = await ask("POST", "/api/chat", { to: "Nobody", text: "three" }, "mark-three");
  assert.equal(bad.status, 400);
  assert.equal((await ask("GET", "/api/once/mark-three")).body.done, false);
  assert.equal((await ask("POST", "/api/chat", { to: "Ada", text: "three" }, "mark-three")).status, 200);
  const other = await ask("POST", "/api/tasks", { title: "Not a message" }, "mark-three");
  assert.equal(other.status, 400);
  assert.equal(store.listTasks().length, 0);
});

test("an agent, a task and a test job are made once", async () => {
  for (let i = 0; i < 2; i++) await ask("POST", "/api/agents", { keyId: "test", name: "Bo", model: "mun-test" }, "mark-agent");
  for (let i = 0; i < 2; i++) await ask("POST", "/api/tasks", { title: "Once" }, "mark-task-1");
  for (let i = 0; i < 2; i++) await ask("POST", `/api/agents/${ada.id}/goal`, { text: "four", command: "true", tries: 1 }, "mark-goal-1");
  assert.equal(store.listAgents().filter((a) => a.name.startsWith("Bo")).length, 1);
  assert.equal(store.listTasks().filter((t) => t.title === "Once").length, 1);
  assert.equal(said("four"), 1);
});

test("the chat still knows a mark after a restart", async () => {
  const id = "from-before-1";
  store.pushChat({ id: "m1", from: "user", to: "Ada", text: "before", at: 1, project: "main", once: id });
  assert.equal((await ask("POST", "/api/chat", { to: "Ada", text: "before" }, id)).body.id, "m1");
  assert.equal(said("before"), 1);
  assert.equal(await once.landed(id), true);
});
