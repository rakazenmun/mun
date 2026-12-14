import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-projects-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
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

test.after(() => server.close());

test("projects keep their own agents, chat and tasks", async () => {
  let s = (await api("GET", "/api/state")).body;
  assert.deepEqual(s.projects.map((p) => p.name), ["Main"]);
  assert.equal(s.project, "main");

  const a = (await api("POST", "/api/agents", { name: "Ada", keyId: "test", model: "mun-test" })).body;
  assert.equal(a.project, "main");

  const site = (await api("POST", "/api/projects", { name: "Web Site" })).body;
  s = (await api("GET", "/api/state")).body;
  assert.equal(s.project, site.id);

  const b = (await api("POST", "/api/agents", { name: "Ada", keyId: "test", model: "mun-test" })).body;
  assert.equal(b.project, site.id);
  assert.equal(b.lead, true);
  assert.match(b.folder, /sandboxes[\\/]web-site[\\/]ada$/);

  await api("POST", "/api/chat", { to: "everyone", text: "hello" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.from === "Ada" && m.project === site.id));
  s = (await api("GET", "/api/state")).body;
  assert.ok(s.chat.every((m) => m.project === site.id));
  assert.equal((await api("GET", `/api/agents/${a.id}`)).body.events.length, 0);

  await api("POST", "/api/tasks", { title: "Ship it" });
  s = (await api("GET", "/api/state")).body;
  assert.equal(s.tasks[0].project, site.id);

  assert.equal((await api("PATCH", `/api/projects/${site.id}`, { name: "Site" })).status, 200);
  assert.equal((await api("PATCH", "/api/projects/main", { current: true })).status, 200);
  assert.equal((await api("POST", "/api/chat", { to: "Ada", text: "hi", project: site.id })).body.project, site.id);

  assert.equal((await api("DELETE", `/api/projects/${site.id}`)).status, 200);
  s = (await api("GET", "/api/state")).body;
  assert.deepEqual(s.projects.map((p) => p.name), ["Main"]);
  assert.deepEqual(s.agents.map((x) => x.id), [a.id]);
  assert.equal(s.chat.length, 0);
  assert.equal(s.tasks.length, 0);
  assert.equal((await api("DELETE", "/api/projects/main")).status, 400);
});

test("an agent moves to another project and keeps its folder", async () => {
  const a = (await api("POST", "/api/agents", { name: "Mover", keyId: "test", model: "mun-test" })).body;
  const other = (await api("POST", "/api/projects", { name: "Other" })).body;
  await api("POST", "/api/agents", { name: "Mover", keyId: "test", model: "mun-test" });
  assert.equal((await api("PATCH", `/api/agents/${a.id}`, { project: other.id })).status, 400);
  const other2 = (await api("POST", "/api/projects", { name: "Empty" })).body;
  const moved = (await api("PATCH", `/api/agents/${a.id}`, { project: other2.id })).body;
  assert.equal(moved.project, other2.id);
  assert.equal(moved.folder, a.folder);
  assert.equal(moved.lead, true);
  assert.equal((await api("POST", "/api/chat", { to: "Mover", text: "hi", project: other2.id })).status, 200);
});

test("stop all and pause all reach every agent in the project", async () => {
  const p = (await api("POST", "/api/projects", { name: "Busy" })).body;
  const ids = [];
  for (const name of ["One", "Two"]) ids.push((await api("POST", "/api/agents", { name, keyId: "test", model: "mun-test" })).body.id);
  await api("POST", "/api/chat", { to: "One", text: "list your folder" });
  await api("POST", "/api/chat", { to: "Two", text: "list your folder" });
  await api("POST", `/api/projects/${p.id}/pause`);
  await until(async () => (await api("GET", "/api/state")).body.agents.filter((a) => ids.includes(a.id)).every((a) => a.paused));
  await api("POST", `/api/projects/${p.id}/stop`);
  await until(async () => (await api("GET", "/api/state")).body.agents.filter((a) => ids.includes(a.id)).every((a) => !a.paused && a.status === "idle"));
});
