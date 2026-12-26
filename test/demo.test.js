import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-demo-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = mock.url;
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const demo = await import("../src/demo.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

const pulls = () => mock.seen.filter((x) => x.url === "/api/pull" && x.body.model === "granite4:3b").length;
const drop = () => (mock.queue.tags = mock.queue.tags.filter((t) => t !== "granite4:3b"));

test.after(() => {
  server.close();
  mock.server.close();
});

test("with no key the demo team starts on the local model and downloads it", async () => {
  const before = await api("GET", "/api/state");
  assert.deepEqual(before.keys.filter((k) => !k.app).map((k) => k.id), ["local"]);
  assert.equal(before.demo, null);
  assert.ok(!before.teams.some((t) => t.name === "Demo Team"));

  const made = await api("POST", "/api/demo");
  assert.equal(made.project, "main");
  assert.deepEqual(made.agents.map((a) => [a.name, a.keyId, a.model, a.lead]), [["Helper", "local", "granite4:3b", true], ["Coder", "local", "granite4:3b", false]]);
  assert.deepEqual(made.demo, { project: "main", model: "granite4:3b", status: "downloading" });

  await until(async () => (await api("GET", "/api/state")).demo === null);
  assert.equal(pulls(), 1);
  assert.ok((await api("GET", "/api/keys/local/models")).models.includes("granite4:3b"));
});

test("a second demo goes in its own project and skips a model it already has", async () => {
  const made = await api("POST", "/api/demo");
  const { projects } = await api("GET", "/api/state");
  assert.equal(projects.find((p) => p.id === made.project).name, "Demo Team");
  await until(async () => (await api("GET", "/api/state")).demo === null);
  assert.equal(pulls(), 1);
});

test("a failed download says why and tries again", async () => {
  drop();
  mock.queue.pullFail = "pull model manifest: file does not exist";
  const made = await api("POST", "/api/demo");
  const failed = await until(async () => (await api("GET", "/api/state")).demo?.status === "failed" && (await api("GET", "/api/state")).demo);
  assert.equal(failed.project, made.project);
  assert.ok(failed.error);
  mock.queue.pullFail = null;
  assert.equal((await api("POST", "/api/demo/retry")).demo.status, "downloading");
  await until(async () => (await api("GET", "/api/state")).demo === null);
  assert.ok(mock.queue.tags.includes("granite4:3b"));
});

test("a message sent while the model downloads is answered when it's there", async () => {
  drop();
  mock.queue.pullWait = true;
  const made = await api("POST", "/api/demo");
  await until(() => mock.queue.release);
  mock.queue.check = () => '{"Helper":{"reason":"its job","step_in":true},"Coder":{"reason":"not code","step_in":false}}';
  mock.queue.ollama.push([{ text: "Hi there" }]);
  await api("POST", "/api/chat", { to: "everyone", text: "say hi", project: made.project });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mock.seen.filter((x) => x.url === "/api/chat" && JSON.stringify(x.body).includes("say hi")).length, 0);
  mock.queue.pullWait = false;
  mock.queue.release();
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.from === "Helper" && m.project === made.project));
});

test("a message that waited for a download goes out after a restart", async () => {
  const p = (await api("POST", "/api/demo")).project;
  await until(async () => (await api("GET", "/api/state")).demo === null);
  const msg = { id: "waited1", from: "user", to: "everyone", text: "say bye", hop: 0, at: Date.now(), room: true, project: p };
  store.pushChat(msg);
  fs.writeFileSync(path.join(home, "waits.json"), '["waited1","gone"]');
  mock.queue.check = () => '{"Helper":{"reason":"its job","step_in":true},"Coder":{"reason":"not code","step_in":false}}';
  mock.queue.ollama.push([{ text: "Bye there" }]);
  const router = await import("../src/agent/router.js");
  for (const a of (await api("GET", "/api/state")).agents.filter((a) => a.project === p)) router.hear((await import("../src/agent.js")).get(a.id), msg);
  router.boot();
  assert.deepEqual((await api("GET", "/api/state")).waiting.map((w) => w.id), ["waited1"]);
  await until(async () => (await api("GET", "/api/state")).chat.some((m) => m.text === "Bye there"));
  assert.equal(fs.readFileSync(path.join(home, "waits.json"), "utf8"), "[]");
  assert.deepEqual((await api("GET", "/api/state")).waiting, []);
});

test("a restart picks up a demo download and forgets one whose project is gone", async () => {
  drop();
  const had = pulls();
  store.setSettings({ demo: { project: "main", model: "granite4:3b", status: "downloading" } });
  demo.boot();
  await until(() => demo.info() === null);
  assert.equal(pulls(), had + 1);

  store.setSettings({ demo: { project: "gone", model: "granite4:3b", status: "downloading" } });
  demo.boot();
  assert.equal(demo.info(), null);
  assert.equal(pulls(), had + 1);
});
