import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-ready-box-")));
const home = path.join(top, ".mun");
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_SETUP_LIMIT = "6000";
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

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", ...args], { encoding: "utf8" }).trim();
const KEY = "q7Zk2mXw9RtY4bNc8LpV";

test("with boxes on the setup runs in the agent's box, with no ask and no key shown", { skip }, async () => {
  await api("PATCH", "/api/settings", { boxes: true, boxMemory: 0.25 });
  await until(async () => (await api("GET", "/api/state")).box.status === "ready");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-ready-box-112233" });
  const dir = path.join(top, "shop");
  fs.mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".env\n");
  fs.writeFileSync(path.join(dir, "setup.sh"), "pwd; cat .env; touch /tmp/tool made.txt");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "first");
  fs.writeFileSync(path.join(dir, ".env"), `KEY=${KEY}\n`);
  await api("POST", "/api/ready", { folder: dir });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", repo: dir, branch: "fix/box", ready: [{ folder: dir, files: [".env"], setup: "sh setup.sh" }] });
  assert.equal(a.git.branch, "fix/box");
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "ls /tmp/tool; cat .env", reason: "x" } }], say("ok")];
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  await until(async () => !mock.queue.by.Ada.length && (await api("GET", `/api/agents/${a.id}`)).agent.status === "idle");
  const { agent, events } = await api("GET", `/api/agents/${a.id}`);
  assert.equal(agent.ready[0].state, "ok");
  assert.equal(events.find((e) => e.name === "setup").output, "/work\nKEY=[key hidden]");
  assert.equal(events.find((e) => e.name === "run_command").output.trim(), "[box]\nexit code 0\n/tmp/tool\nKEY=[key hidden]");
  assert.equal(JSON.stringify(mock.seen).includes(KEY), false);
  assert.equal((await api("GET", "/api/state")).requests.length, 0);
  assert.equal(fs.existsSync(path.join(dir, "made.txt")), false);
});

test("a setup that never ends is stopped in the box too", { skip }, async () => {
  const [key] = (await api("GET", "/api/state")).keys.filter((k) => k.label === "mine");
  const dir = path.join(top, "shop");
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "claude-test", repo: dir, ready: [{ folder: dir, files: [], setup: "echo hi; sleep 600" }] });
  const x = await until(async () => (await api("GET", `/api/agents/${a.id}`)).agent.ready.find((x) => x.state === "fail"));
  assert.match(x.why, /took too long|stopped|timed out|seconds/);
  assert.match(x.said, /hi/);
  const [box] = execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["ps", "-aq", "--filter", `label=mun.agent=${a.id}`], { encoding: "utf8" }).split("\n");
  await until(() => {
    try {
      return !/sleep 600/.test(execFileSync(process.env.MUN_BOX_ENGINE.split(" ")[0], ["exec", box, "ps"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      return true;
    }
  });
});

test("a race sets up each copy in its box", { skip }, async () => {
  const [key] = (await api("GET", "/api/state")).keys.filter((k) => k.label === "mine");
  const ids = [];
  for (const name of ["Cy", "Di"]) ids.push((await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test" })).id);
  for (const name of ["Cy", "Di"]) mock.queue.by[name] = [[{ tool: "run_command", input: { command: "cat made.txt", reason: "x" } }], say("ok")];
  const dir = path.join(top, "race");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  const made = await api("POST", "/api/races", { job: "x", ids, folder: dir, ready: [{ folder: dir, race: true, setup: "echo set > made.txt" }] });
  const r = await until(async () => {
    const x = await find(made.id);
    return x?.lanes.every((l) => l.state === "done") && x;
  });
  for (const l of r.lanes) assert.equal(fs.readFileSync(path.join(l.folder, "made.txt"), "utf8"), "set\n");
  assert.equal((await api("GET", "/api/state")).requests.length, 0);
});
