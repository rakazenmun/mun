import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-box-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_TEST_LIMIT = "6000";
process.env.MUN_BOX_ENGINE ||= "docker";
process.env.MUN_BOX_IMAGE ||= "mirror.gcr.io/library/alpine:3.20";

let skip = false;
try {
  execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["image", "inspect", process.env.MUN_BOX_IMAGE], { stdio: "ignore" });
} catch {
  skip = "no container engine or image here";
}

const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

const find = async (id) => (await api("GET", "/api/state")).races.find((r) => r.id === id);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  server.close();
  mock.server.close();
  await clear(top);
});

test("with boxes on the test runs in each agent's box, with no ask, on a copy of its files", { skip }, async () => {
  await api("PATCH", "/api/settings", { boxes: true, boxMemory: 0.25 });
  await until(async () => (await api("GET", "/api/state")).box.status === "ready");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-race-box-112233" });
  const [ada, bo] = await Promise.all(["Ada", "Bo"].map((name) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" })));
  const dir = path.join(top, "work");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "touch /tmp/tool; echo 'it'\\''s ok' > ok.txt", reason: "x" } }], say("ok")];
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "hang", content: "x" } }], say("ok")];
  const made = await api("POST", "/api/races", { job: "x", ids: [ada.id, bo.id], folder: dir, test: "pwd; echo $HOME; [ -f hang ] && sleep 600; echo junk > junk.txt; echo gone > a.txt; ls /tmp/tool; cat ok.txt" });
  const r = await until(async () => {
    const x = await find(made.id);
    return x.lanes[0].test?.how && x.lanes[1].test?.how && x;
  });
  assert.deepEqual(r.lanes.map((l) => l.test.state), ["pass", "late"]);
  assert.equal((await api("GET", `/api/races/${r.id}/0/test`)).text, "/tmp/mun-test\n/tmp/mun-test\n/tmp/tool\nit's ok\n");
  assert.equal((await api("GET", "/api/state")).requests.length, 0);
  assert.deepEqual(fs.readdirSync(r.lanes[0].folder).sort(), ["a.txt", "ok.txt"]);
  await api("POST", `/api/races/${r.id}/1/test`);
  await until(async () => (await find(r.id)).lanes[1].test.state === "running");
  await api("DELETE", `/api/races/${r.id}/1/test`);
  await until(async () => (await find(r.id)).lanes[0].count === 1);
  const kept = await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(kept.status, "kept");
  assert.equal(kept.lanes[1].test.state, "stopped");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.txt", "ok.txt"]);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "a\n");
  assert.equal(execFileSync("docker", ["ps", "-aq", "--filter", `label=mun.agent=${r.lanes[1].id}`]).toString(), "");
});

test("an agent that works until a test passes runs it in its box, with no ask", { skip }, async () => {
  const [key] = (await api("GET", "/api/state")).keys.filter((k) => k.label === "mine");
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Cy", model: "claude-test" });
  mock.queue.by.Cy = [say("ok"), [{ tool: "write_file", input: { path: "done", content: "x" } }], say("ok")];
  await api("POST", `/api/agents/${a.id}/goal`, { text: "x", command: "pwd; echo junk > junk.txt; [ -f done ]" });
  const g = await until(async () => (await api("GET", "/api/state")).goals.find((g) => ["pass", "stop"].includes(g.state)));
  assert.deepEqual([g.state, g.try], ["pass", 2]);
  const { events } = await api("GET", `/api/agents/${a.id}`);
  assert.deepEqual(events.filter((e) => e.try).map((e) => e.output), ["/work", "/work"]);
  assert.equal((await api("GET", "/api/state")).requests.length, 0);
  assert.deepEqual(fs.readdirSync(a.folder), ["done"]);
});
