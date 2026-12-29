import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-hand-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(top, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json", connection: "close" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
let n = 0;

async function setup(files = { "a.txt": "one\ntwo\nthree\n", "b.txt": "b\n" }) {
  const repo = path.join(top, `repo${++n}`);
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), text);
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const name = `Ada ${n}`;
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", repo, full: true });
  const r = agents.get(a.id);
  return {
    repo, id: a.id, r, folder: a.folder,
    put: (f, text) => fs.writeFileSync(path.join(a.folder, f), text),
    go: async (...steps) => {
      mock.queue.by[name] = [...steps.map((s) => [s].flat()), [{ text: "ok" }]];
      await api("POST", "/api/chat", { to: name, text: "go on" });
      for (let i = 0; i < 600 && (mock.queue.by[name].length || r.running || r.status !== "idle"); i++) await new Promise((d) => setTimeout(d, 25));
    },
    look: () => api("POST", `/api/agents/${a.id}/git/look`, {}),
    log: () => sh(repo, "log", "--reverse", "--format=%an <%ae> %cn: %s", `main..${a.git.branch}`).split("\n").filter(Boolean),
    diff: (at) => sh(repo, "show", "--format=", "-U0", `${a.git.branch}~${at}`).split("\n").filter((l) => /^[+-](?![+-])/.test(l)),
  };
}

const run = (code) => ({ tool: "run_command", input: { command: `node -e "const fs=require('fs');${code}"`, reason: "x" } });
const edit = (file, old, now) => ({ tool: "edit_file", input: { path: file, old, new: now } });
const mun = (name, text) => `${name} (mun) <agent@mun.local> ${name} (mun): ${text}`;
const mine = (text) => `Me <me@x> mun: ${text}`;

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("a line you change between two of its edits goes in under your name", async () => {
  const s = await setup();
  await s.go(edit("a.txt", "one", "ONE"));
  s.put("b.txt", "mine\n");
  s.put("new.txt", "mine too\n");
  await s.go(edit("a.txt", "two", "TWO"));
  assert.deepEqual(s.log(), [mun(s.r.data.name, "edit a.txt"), mine("edit b.txt, new.txt by hand"), mun(s.r.data.name, "edit a.txt")]);
  assert.deepEqual(s.diff(0), ["-two", "+TWO"]);
});

test("your line and its line in the same file are two commits", async () => {
  const s = await setup();
  await s.go(edit("a.txt", "one", "ONE"));
  s.put("a.txt", "ONE\ntwo\nmine\n");
  await s.go(edit("a.txt", "two", "TWO"));
  assert.deepEqual(s.log(), [mun(s.r.data.name, "edit a.txt"), mine("edit a.txt by hand"), mun(s.r.data.name, "edit a.txt")]);
  assert.deepEqual([s.diff(1), s.diff(0)], [["-three", "+mine"], ["-two", "+TWO"]]);
});

test("a file a command makes, changes or deletes is its own, and one you delete is yours", async () => {
  const s = await setup();
  await s.go(run("fs.writeFileSync('made.txt','x');fs.appendFileSync('a.txt','four\\n')"));
  fs.rmSync(path.join(s.folder, "b.txt"));
  await s.go(run("fs.rmSync('made.txt')"));
  assert.deepEqual(s.log().map((l) => l.replace(/node -e .*/, "node")), [mun(s.r.data.name, "run: node"), mine("edit b.txt by hand"), mun(s.r.data.name, "run: node")]);
  assert.equal(sh(s.repo, "show", "--format=", "--name-status", `${s.r.data.git.branch}~1`), "D\tb.txt");
});

test("what you changed after its last step is yours when you open the merge", async () => {
  const s = await setup();
  await s.go(edit("a.txt", "one", "ONE"));
  s.put("a.txt", "ONE\ntwo\nmine\n");
  await s.look();
  assert.deepEqual(s.log().at(-1), mine("edit a.txt by hand"));
  assert.equal(sh(s.folder, "status", "--porcelain"), "");
});

test("a command that fails or is stopped still signs what it changed", async () => {
  const s = await setup();
  await s.go(run("fs.writeFileSync('half.txt','x');process.exit(1)"));
  await s.look();
  assert.equal(s.log().length, 1);
  assert.match(s.log()[0], /\(mun\) <agent@mun\.local>/);
});

test("undo and go back stay mun's own", async () => {
  const s = await setup();
  await s.go(edit("a.txt", "one", "ONE"));
  const { changes } = await api("GET", `/api/agents/${s.id}/changes`);
  s.put("b.txt", "mine\n");
  await api("POST", `/api/agents/${s.id}/undo`, { change: changes.at(-1).id });
  assert.deepEqual(s.log(), [mun(s.r.data.name, "edit a.txt"), mine("edit b.txt by hand"), mun(s.r.data.name, "undo")]);
});
