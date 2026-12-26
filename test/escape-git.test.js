import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-git-esc-")));
process.env.MUN_HOME = path.join(home, ".mun");
const git = await import("../src/git.js");

let n = 0;
async function setup() {
  const root = path.join(home, `case-${++n}`);
  const repo = path.join(root, "repo");
  const outside = path.join(root, "outside");
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(outside);
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "a");
  g("add", ".");
  g("commit", "-q", "-m", "a");
  return { root, repo, outside, mark: path.join(outside, "ran") };
}

async function branch(s) {
  const info = await git.setup({ id: `g${n}`, name: "Eve" }, s.repo);
  return { id: `g${n}`, name: "Eve", folder: info.dir, git: info };
}

test("a planted .git folder can't run commands when mun commits", async () => {
  const s = await setup();
  const agent = await branch(s);
  fs.rmSync(path.join(agent.folder, ".git"));
  execFileSync("git", ["init", "-q", agent.folder]);
  const run = path.join(agent.folder, "fsmon.sh");
  fs.writeFileSync(run, `#!/bin/sh\ntouch ${s.mark}\n`, { mode: 0o755 });
  execFileSync("git", ["-C", agent.folder, "config", "core.fsmonitor", run]);
  for (const h of ["post-commit", "post-index-change"]) fs.writeFileSync(path.join(agent.folder, ".git", "hooks", h), `#!/bin/sh\ntouch ${s.mark}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(agent.folder, "b.txt"), "b");
  await assert.rejects(git.commit(agent, "write b.txt"), /\.git file was changed/);
  assert.ok(!fs.existsSync(s.mark));
});

test("a .git file pointed at a folder the agent made is refused", async () => {
  const s = await setup();
  const agent = await branch(s);
  const fake = path.join(agent.folder, "fake");
  execFileSync("git", ["init", "-q", "--bare", fake]);
  execFileSync("git", ["-C", fake, "config", "core.fsmonitor", `touch ${s.mark}`]);
  fs.rmSync(path.join(agent.folder, ".git"));
  fs.writeFileSync(path.join(agent.folder, ".git"), `gitdir: ${fake}\n`);
  await assert.rejects(git.commit(agent, "x"), /\.git file was changed/);
  assert.ok(!fs.existsSync(s.mark));
});

test("hooks in your repo don't run on the agent's commits", async () => {
  const s = await setup();
  fs.writeFileSync(path.join(s.repo, ".git", "hooks", "post-commit"), `#!/bin/sh\ntouch ${s.mark}\n`, { mode: 0o755 });
  const agent = await branch(s);
  fs.writeFileSync(path.join(agent.folder, "b.txt"), "b");
  assert.equal(await git.commit(agent, "write b.txt"), true);
  assert.ok(!fs.existsSync(s.mark));
});

test("git's own files in the folder need an ask to change, and none to read", async () => {
  const { runTool } = await import("../src/tools.js");
  const s = await setup();
  const asks = [];
  const eve = { id: "eve", name: "Eve", folder: s.repo, full: false };
  const tool = (name, input) => runTool(eve, name, input, { signal: new AbortController().signal, ask: async (q) => (asks.push(q), "deny") });
  await tool("read_file", { path: ".git/config" });
  await tool("write_file", { path: ".gitignore", content: "x\n" });
  await tool("write_file", { path: ".github/hooks/config", content: "x\n" });
  assert.equal(asks.length, 0);
  for (const p of [".git/config", ".git/hooks/pre-commit", ".GIT/config", "sub/.git/config", ".git"]) await assert.rejects(tool("write_file", { path: p, content: "x" }), /denied/, p);
  await assert.rejects(tool("edit_file", { path: ".git/config", old: "bare", new: "x" }), /denied/);
  await assert.rejects(tool("delete_file", { path: ".git/config" }), /denied/);
  if (process.platform !== "win32") {
    fs.symlinkSync(".git", path.join(s.repo, "docs"));
    await assert.rejects(tool("write_file", { path: "docs/config", content: "x" }), /denied/);
  }
  assert.ok(asks.every((q) => q.git && q.kind === "path"));
  assert.ok(!fs.existsSync(path.join(s.repo, "sub")));
});

test("Allow Always for git's files works in mun's own folders and still never covers the keys", async () => {
  const store = await import("../src/store.js");
  const { allowed } = await import("../src/broker.js");
  const agent = store.addAgent({ keyId: "test", name: "Lee", model: "mun-test" });
  const config = path.join(agent.folder, ".git", "config");
  store.addRule(agent.id, { kind: "path", target: config, act: "write" });
  assert.equal(allowed(agent, "path", config, "write"), true);
  const big = store.addAgent({ keyId: "test", name: "Big", model: "mun-test", folder: home });
  store.addRule(big.id, { kind: "path", target: home, act: "write" });
  assert.equal(allowed(big, "path", path.join(home, ".mun", "keys.json"), "write"), false);
});
