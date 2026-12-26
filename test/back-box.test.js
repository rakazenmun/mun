import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-back-box-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_BOX_ENGINE ||= "docker";
process.env.MUN_BOX_IMAGE ||= "mirror.gcr.io/library/alpine:3.20";

let skip = false;
try {
  execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["image", "inspect", process.env.MUN_BOX_IMAGE], { stdio: "ignore" });
} catch {
  skip = "no container engine or image here";
}

const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  server.close();
  mock.server.close();
  await clear(top);
});

test("what commands changed from inside a box goes back, and what they installed there is named", { skip }, async () => {
  await api("PATCH", "/api/settings", { boxes: true, boxMemory: 0.25 });
  await until(async () => (await api("GET", "/api/state")).box.status === "ready");
  const folder = path.join(top, "work");
  fs.mkdirSync(path.join(folder, "src"), { recursive: true });
  fs.writeFileSync(path.join(folder, "src/a.sh"), "one\n", { mode: 0o755 });
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
  const { id } = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "claude-test", folder });
  const r = agents.get(id);
  const ask = async (text, ...cmds) => {
    mock.queue.by.Bo = [...cmds.map((command) => [{ tool: "run_command", input: { command, reason: "x" } }]), [{ text: `Did ${text}.` }]];
    await api("POST", "/api/chat", { to: "Bo", text });
    await until(() => r.status === "idle" && !r.running && r.events.some((e) => e.text === `Did ${text}.`));
    return r.events.find((e) => e.text === text && e.dir === "in").n;
  };
  await ask("start", "echo hi");
  const n = await ask("work", "rm src/a.sh && mkdir out && echo x > out/x.txt && echo b > /root/outside", "ln -s /etc/passwd leak && echo two > src/b.txt");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["leak", "out", "src"]);
  const p = await api("POST", `/api/agents/${id}/back/look`, { n });
  assert.match(JSON.stringify(p.stays), /What commands installed in its box or changed outside its folder/);
  assert.equal((await api("POST", `/api/agents/${id}/back`, { n, take: p.files.map((f) => f.key), leave: [] })).done, true);
  assert.deepEqual(fs.readdirSync(folder), ["src"]);
  assert.deepEqual(fs.readdirSync(path.join(folder, "src")), ["a.sh"]);
  assert.equal(fs.statSync(path.join(folder, "src/a.sh")).mode & 0o777, 0o755);
  await ask("again", "cat src/a.sh");
  assert.match(r.events.findLast((e) => e.type === "tool").output, /one/);
});
