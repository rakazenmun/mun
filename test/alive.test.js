import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-alive-"));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });

test.after(() => {
  server.close();
  mock.server.close();
});

async function until(check) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const out = check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const keyId = store.addKey({ provider: "anthropic", label: "a", secret: "sk-ant-test-1" });
const told = (r) => agents.all().find((a) => a.id === r.data.id);

test("an agent says what it waits for and since when, and stops saying it at the end", async () => {
  const r = agents.get(agents.create({ name: "Ann", keyId, model: "claude-test" }).id);
  const from = Date.now();
  mock.queue.anthropic.push(Object.assign([{ text: "Hello there." }], { pace: 60 }));
  agents.post({ from: "user", to: "Ann", text: "hi", hop: 0 });
  const wait = await until(() => told(r).now?.kind === "model" && told(r).now);
  assert.equal(wait.model, "claude-test");
  assert.equal(wait.near, false);
  assert.ok(wait.at >= from && wait.at <= Date.now());
  await until(() => told(r).now?.kind === "answer");
  await until(() => told(r).status === "idle");
  assert.equal(told(r).now, null);
});

test("a failed step stays on the agent until one works", async () => {
  const r = agents.get(agents.create({ name: "Bo", keyId, model: "claude-test" }).id);
  mock.queue.anthropic.push([{ tool: "read_file", input: { path: "gone.txt" } }], Object.assign([{ tool: "write_file", input: { path: "a.txt", content: "x\n" } }], { pace: 60 }), Object.assign([{ text: "ok" }], { pace: 60 }));
  agents.post({ from: "user", to: "Bo", text: "go", hop: 0 });
  assert.deepEqual(await until(() => told(r).fail), { name: "read_file", label: "gone.txt", why: "no such file" });
  const wrote = await until(() => r.events.find((e) => e.name === "write_file" && e.status === "done"));
  assert.equal(told(r).fail, null);
  const { list } = await import("../src/undo.js");
  assert.equal(wrote.change, list(r.data.id)[0].id);
  await until(() => told(r).status === "idle");
});

test("retry says if there was anything to try", async () => {
  const r = agents.get(agents.create({ name: "Cy", keyId, model: "claude-test" }).id);
  assert.equal(agents.retry(r.data.id), false);
  mock.queue.fail.anthropic = { status: 401, message: "invalid x-api-key" };
  agents.post({ from: "user", to: "Cy", text: "hi", hop: 0 });
  await until(() => told(r).status === "error");
  delete mock.queue.fail.anthropic;
  mock.queue.anthropic.push([{ text: "hi" }]);
  assert.equal(agents.retry(r.data.id), true);
  await until(() => told(r).status === "idle");
  const n = r.events.findIndex((e) => e.type === "error");
  assert.equal(r.events[n + 1].text, "Trying again.");
});
