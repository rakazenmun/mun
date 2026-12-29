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

async function until(check, ms = 20000) {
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
  sh(repo, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "mun-norepo-"));
  assert.match((await api("POST", "/api/agents", { keyId: key.id, name: "Nope", model: "claude-test", repo: empty })).error, /isn't a git repo/);
  assert.equal((await api("GET", "/api/state")).agents.some((a) => a.name === "Nope"), false);
  const agent = await api("POST", "/api/agents", { keyId: key.id, name: "Coder Bot", model: "claude-test", repo });
  assert.deepEqual({ ...agent.git, repo: path.normalize(agent.git.repo) }, { repo: fs.realpathSync.native(repo), base: "main", branch: "mun/coder-bot" });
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
  sh(repo, "config", "core.autocrlf", "false");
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

const { commit, loose } = await import("../src/git.js");
const put = (dir, file, text) => (fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), text));

async function branched(name) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.excludesFile", path.join(repo, "mine")]]) sh(repo, "config", k, v);
  put(repo, "mine", "*.tmp");
  put(repo, "package.json", JSON.stringify({ name: "x", scripts: { test: "node -e 1" } }));
  put(repo, ".cache/kept.json", "1");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: name, secret: "sk-ant-test-junk-1" });
  const { id } = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", repo });
  const { data } = (await import("../src/agent.js")).get(id);
  return { repo, id, data, files: (ref = data.git.branch) => sh(repo, "ls-tree", "-r", "--name-only", ref).split("\n") };
}

test("npm's logs stay off the branch, and files the project tracks don't", async () => {
  const { id, data, files } = await branched("Logs");
  mock.queue.by.Logs = [[{ tool: "run_command", input: { command: "npm test", reason: "x" } }], [{ tool: "write_file", input: { path: ".cache/kept.json", content: "2" } }], [{ tool: "write_file", input: { path: "new.js", content: "1" } }], [{ text: "done" }]];
  await api("POST", "/api/chat", { to: "Logs", text: "go" });
  const [ask] = await until(async () => ((r) => r.length && r)((await api("GET", "/api/state")).requests));
  await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
  await until(async () => !mock.queue.by.Logs.length && (await api("GET", `/api/agents/${id}`)).agent.status === "idle", 20000);
  assert.deepEqual([".npm", "npm-cache"].filter((n) => fs.existsSync(path.join(data.folder, n))), []);
  put(data.folder, ".npm/_logs/1.log", "x");
  put(data.folder, "a.tmp", "x");
  assert.deepEqual(files(), [".cache/kept.json", "mine", "new.js", "package.json"]);
  assert.deepEqual((await api("GET", `/api/agents/${id}/git`)).commits.map((c) => c.text), ["write new.js", "write .cache/kept.json"].map((t) => t.replaceAll("/", path.sep)));
  assert.equal(await loose(data), 0);
});

test("what go, cargo and gradle download into the folder stays off the branch and out of a race", async () => {
  const { data, files } = await branched("Gopher");
  const kits = ["go/pkg/mod/example.com/a@v1/a_test.go", "go/pkg/sumdb/x", ".cargo/registry/src/a/lib.rs", ".gradle/caches/x"];
  for (const f of [...kits, ".cargo/config.toml", "tools/go/pkg/mod/mine.go", "go/pkg/api/mine.go"]) put(data.folder, f, "1");
  await commit(data, "run: go test ./...");
  assert.deepEqual(files(), [".cache/kept.json", ".cargo/config.toml", "go/pkg/api/mine.go", "mine", "package.json", "tools/go/pkg/mod/mine.go"]);
  assert.equal(await loose(data), 0);

  const { compare } = await import("../src/copies.js");
  const { scan } = await import("../src/checks.js");
  const [a, b] = ["a", "b"].map((n) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mun-kits-")), n));
  for (const d of [a, b]) put(d, "main.go", "1");
  for (const f of [...kits, "main_test.go"]) put(b, f, "1");
  const got = await compare(a, b);
  assert.deepEqual([got.files.map((f) => f.path), got.dirs.map((d) => d.path)], [["main_test.go"], []]);
  assert.deepEqual(Object.keys((await scan(b, "go test ./...")).checks), ["main_test.go"]);
});

for (const how of ["step", "merge"]) test(`logs an older mun put on the branch go away at the next ${how}`, async () => {
  const { repo, id, data, files } = await branched(`Old ${how}`);
  for (const n of [1, 2]) {
    put(data.folder, `.npm/_logs/${n}.log`, "/Users/me/secret");
    put(data.folder, `src/${n}.js`, "1");
    sh(data.folder, "add", "-A");
    sh(data.folder, "-c", "user.email=agent@mun.local", "commit", "-qm", "run: npm test");
  }
  put(data.folder, ".cache/mine.json", "1");
  sh(data.folder, "add", "-A");
  sh(data.folder, "commit", "-qm", "my own");
  if (how === "step") assert.equal(await commit(data, "again"), false);
  else await api("POST", `/api/agents/${id}/git/merge`);
  const want = [".cache/kept.json", ".cache/mine.json", "mine", "package.json", "src/1.js", "src/2.js"];
  assert.deepEqual(files(how === "step" ? undefined : "main"), want);
  assert.equal(sh(repo, "log", "--grep=^delete", "--format=%s", data.git.branch), "delete .npm");
  assert.ok(fs.existsSync(path.join(data.folder, ".npm", "_logs", "1.log")));
});

test("two agents whose names give the same branch each get their own", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  const list = [];
  for (const name of ["李", "王", "Agent"]) list.push(await api("POST", "/api/agents", { keyId: "local", name, model: "x", repo }));
  assert.deepEqual(list.map((a) => a.git?.branch || a.error), ["mun/agent", "mun/agent-2", "mun/agent-3"]);
  await api("DELETE", `/api/agents/${list[0].id}`);
  await until(() => !fs.existsSync(list[0].folder));
  assert.equal((await api("POST", "/api/agents", { keyId: "local", name: "agent", model: "x", project: (await api("POST", "/api/projects", { name: "Two" })).id, repo })).git.branch, "mun/agent");
  sh(repo, "branch", "mun/old");
  sh(repo, "checkout", "-q", "mun/old");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "left over");
  sh(repo, "checkout", "-q", "main");
  const back = await api("POST", "/api/agents", { keyId: "local", name: "Old", model: "x", repo });
  assert.equal(back.git.branch, "mun/old");
  assert.ok((await api("GET", `/api/agents/${back.id}`)).events.some((e) => e.text === "mun/old was in the repo already, so Old carries on from its 1 commit."));
});

test("making a branch forgets mun's own missing folders and leaves yours alone", async () => {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-")));
  const repo = path.join(top, "repo");
  fs.mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  sh(repo, "worktree", "add", "-q", "-b", "trip", path.join(top, "disk"));
  fs.renameSync(path.join(top, "disk"), path.join(top, "unplugged"));
  const one = await api("POST", "/api/agents", { keyId: "local", name: "Drifter", model: "x", repo });
  fs.rmSync(one.folder, { recursive: true });
  const project = (await api("POST", "/api/projects", { name: "Three" })).id;
  assert.equal((await api("POST", "/api/agents", { keyId: "local", name: "Drifter", model: "x", project, repo })).git.branch, "mun/drifter");
  fs.renameSync(path.join(top, "unplugged"), path.join(top, "disk"));
  assert.equal(sh(path.join(top, "disk"), "branch", "--show-current"), "trip");
});

test("deleting an agent keeps what wasn't committed yet on its branch", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  const a = await api("POST", "/api/agents", { keyId: "local", name: "Leftover", model: "x", repo });
  fs.writeFileSync(path.join(a.folder, "mine.txt"), "an hour of work");
  await api("DELETE", `/api/agents/${a.id}`);
  await until(() => !fs.existsSync(a.folder));
  assert.equal(sh(repo, "show", "mun/leftover:mine.txt"), "an hour of work");
});

test("a commit with a tab in its text keeps its time", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  const a = await api("POST", "/api/agents", { keyId: "local", name: "Tab", model: "x", repo });
  sh(a.folder, "commit", "-q", "--allow-empty", "-m", "run: cut -d'\t' -f1");
  const [c] = (await api("GET", `/api/agents/${a.id}/git`)).commits;
  assert.equal(c.text, "run: cut -d'\t' -f1");
  assert.ok(Date.now() - c.at < 60000);
});

test("undoing a change takes it off the agent's branch too", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-"));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  sh(repo, "config", "user.name", "Me");
  sh(repo, "config", "user.email", "me@x");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  const key = (await api("GET", "/api/state")).keys.find((k) => k.label === "mine");
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Undoer", model: "claude-test", repo });
  mock.queue.by.Undoer = [[{ tool: "write_file", input: { path: "bad.txt", content: "bad" } }], [{ text: "done" }]];
  await api("POST", "/api/chat", { to: "Undoer", text: "go" });
  const [c] = await until(async () => {
    const { changes } = await api("GET", `/api/agents/${a.id}/changes`);
    return changes.length && (await api("GET", "/api/state")).agents.find((x) => x.id === a.id).status === "idle" && changes;
  });
  assert.equal(sh(repo, "show", "mun/undoer:bad.txt"), "bad");
  assert.equal((await api("POST", `/api/agents/${a.id}/undo`, { change: c.id })).done, 1);
  await api("POST", `/api/agents/${a.id}/git/merge`);
  assert.equal(sh(repo, "ls-tree", "--name-only", "main"), "");
});

test("a repo added to an agent with an empty folder is where it works, and Git repo takes over one that sits beside it", async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-")));
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-qm", "first");
  const a = await api("POST", "/api/agents", { keyId: "local", name: "Wren", model: "x" });
  const on = await api("POST", `/api/agents/${a.id}/folders`, { folder: repo });
  assert.deepEqual({ ...on.git, repo: fs.realpathSync.native(on.git.repo) }, { repo: fs.realpathSync.native(repo), base: "main", branch: "mun/wren" });
  assert.equal(fs.readFileSync(path.join(on.folder, "a.txt"), "utf8"), "one\n");
  const b = await api("POST", "/api/agents", { keyId: "local", name: "Finch", model: "x" });
  fs.writeFileSync(path.join(b.folder, "mine.txt"), "x");
  const beside = await api("POST", `/api/agents/${b.id}/folders`, { folder: repo });
  assert.deepEqual([beside.git, beside.repos.length], [undefined, 2]);
  const moved = await api("PATCH", `/api/agents/${b.id}`, { repo });
  assert.deepEqual([moved.git?.branch, moved.repos], ["mun/finch", undefined]);
  const c = await api("POST", "/api/agents", { keyId: "local", name: "Lark", model: "x" });
  fs.writeFileSync(path.join(c.folder, "mine.txt"), "x");
  const { repos } = await api("POST", `/api/agents/${c.id}/folders`, { folder: repo, branch: "fix/login" });
  fs.writeFileSync(path.join(repos[1].folder, "work.txt"), "half done");
  assert.match((await api("PATCH", `/api/agents/${c.id}`, { repo, branch: "@" })).error, /can't be a branch name/);
  assert.equal((await api("GET", "/api/state")).agents.find((x) => x.id === c.id).repos.length, 2);
  const kept = await api("PATCH", `/api/agents/${c.id}`, { repo });
  assert.equal(kept.git.branch, "fix/login");
  assert.equal(fs.readFileSync(path.join(kept.folder, "work.txt"), "utf8"), "half done");
  const d = await api("POST", "/api/agents", { keyId: "local", name: "Dove", model: "x" });
  fs.rmSync(d.folder, { recursive: true });
  assert.equal((await api("POST", `/api/agents/${d.id}/folders`, { folder: repo })).git?.branch, "mun/dove");
});

test("a team can start in a git repo, each on its own branch", async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-")));
  const { teams } = await api("GET", "/api/state");
  const team = { ...teams[0], agents: teams[0].agents.map((a, i) => ({ ...a, name: `Crew ${i + 1}` })) };
  sh(repo, "init", "-q", "-b", "main");
  const count = async () => (await api("GET", "/api/state")).agents.length;
  const before = await count();
  assert.ok((await api("POST", "/api/teams", { team, keyId: "local", model: "x", repo })).error);
  assert.equal(await count(), before);
  sh(repo, "commit", "-q", "--allow-empty", "-m", "first");
  const made = await api("POST", "/api/teams", { team, keyId: "local", model: "x", repo });
  assert.deepEqual(made.agents.map((a) => a.git.branch), ["mun/crew-1", "mun/crew-2", "mun/crew-3"]);
});
