import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-git-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
process.env.MUN_OPENAI_URL = mock.url + "/oa";
process.env.MUN_GEMINI_URL = mock.url;
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

import { execFileSync } from "node:child_process";
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", ...args], { encoding: "utf8" }).trim();

test("an agent works on its own branch and the user merges it", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "mun-norepo-"));
  assert.match((await api("POST", "/api/agents", { keyId: key.id, name: "Nope", model: "claude-test", repo: empty })).error, /isn't a git repo/);
  assert.equal((await api("GET", "/api/state")).agents.some((a) => a.name === "Nope"), false);
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Coder Bot", model: "claude-test", repo });
  assert.deepEqual(agent.git, { repo: fs.realpathSync(repo), base: "main", branch: "mun/coder-bot" });
  assert.equal(fs.readFileSync(path.join(agent.folder, "a.txt"), "utf8"), "one\n");
  mock.queue.by["Coder Bot"] = [
    [{ tool: "write_file", input: { path: "b.txt", content: "new" } }],
    [{ tool: "edit_file", input: { path: "a.txt", old: "one", new: "two" } }],
    [{ text: "done" }],
  ];
  await api("POST", "/api/chat", { to: "Coder Bot", text: "go" });
  await until(async () => !mock.queue.by["Coder Bot"].length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  const g = await api("GET", `/api/agents/${agent.id}/git`);
  assert.deepEqual([g.ahead, g.behind, g.commits.map((c) => c.text)], [2, 0, ["edit a.txt", "write b.txt"]]);
  assert.equal(sh(repo, "log", "-1", "--format=%an <%ae>", "mun/coder-bot"), "Coder Bot (mun) <agent@mun.local>");
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "one\n");
  const merged = await api("POST", `/api/agents/${agent.id}/git/merge`);
  assert.equal(merged.ahead, 0);
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "two\n");
  assert.equal(fs.readFileSync(path.join(repo, "b.txt"), "utf8"), "new");
  fs.writeFileSync(path.join(repo, "a.txt"), "mine\n");
  sh(repo, "commit", "-qam", "mine");
  mock.queue.by["Coder Bot"] = [[{ tool: "edit_file", input: { path: "a.txt", old: "two", new: "three" } }], [{ text: "ok" }]];
  await api("POST", "/api/chat", { to: "Coder Bot", text: "again" });
  await until(async () => !mock.queue.by["Coder Bot"].length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  assert.match((await api("POST", `/api/agents/${agent.id}/git/merge`)).error, /conflicts with main, so nothing was merged/);
  assert.equal(sh(repo, "status", "--porcelain"), "");
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "mine\n");
  await api("DELETE", `/api/agents/${agent.id}`);
  await until(() => !fs.existsSync(agent.folder));
});

test("a merge with no git name and email says so instead of conflicts", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "user.useConfigOnly", "true");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "noname", secret: "sk-ant-test-654321" });
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Nameless", model: "claude-test", repo });
  mock.queue.by["Nameless"] = [[{ tool: "write_file", input: { path: "b.txt", content: "new" } }], [{ text: "done" }]];
  await api("POST", "/api/chat", { to: "Nameless", text: "go" });
  await until(async () => !mock.queue.by["Nameless"].length && (await api("GET", `/api/agents/${agent.id}`)).agent.status === "idle");
  const blank = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mun-gitcfg-")), "config");
  fs.writeFileSync(blank, "");
  process.env.GIT_CONFIG_GLOBAL = blank;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  const out = await api("POST", `/api/agents/${agent.id}/git/merge`);
  delete process.env.GIT_CONFIG_GLOBAL;
  delete process.env.GIT_CONFIG_NOSYSTEM;
  assert.match(out.error, /doesn't know your name and email/);
  assert.equal(sh(repo, "status", "--porcelain"), "");
  assert.equal(fs.existsSync(path.join(repo, "b.txt")), false);
  await api("DELETE", `/api/agents/${agent.id}`);
  await until(() => !fs.existsSync(agent.folder));
});
