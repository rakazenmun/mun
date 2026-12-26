import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-caches-")));
process.env.MUN_HOME = path.join(top, "home");
process.env.RUSTUP_HOME = path.join(top, "no-rust");
const { runTool } = await import("../src/tools.js");
const { caches, cacheOf, inBox } = await import("../src/caches.js");
const { clear } = await import("../src/copies.js");

const agent = (id) => {
  const folder = path.join(top, id);
  fs.mkdirSync(folder, { recursive: true });
  return { id, folder };
};
const asked = [];
const ctx = { signal: new AbortController().signal, ask: async (r) => (asked.push(r.kind), r.kind === "command" ? "allow" : "deny") };
const run = async (a, command) => (await runTool(a, "run_command", { command, reason: "x" }, ctx)).output;
const node = (a, code) => {
  fs.writeFileSync(path.join(a.folder, "x.cjs"), code);
  return run(a, "node x.cjs");
};

test.after(() => clear(top));

test("npm leaves nothing in the project, so git has nothing new to commit", async () => {
  const a = agent("npm");
  const git = (...args) => execFileSync("git", ["-C", a.folder, "-c", "user.name=x", "-c", "user.email=x@x", ...args], { encoding: "utf8" });
  fs.writeFileSync(path.join(a.folder, "package.json"), JSON.stringify({ name: "x", scripts: { test: "node -e 1" } }));
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "first");
  assert.match(await run(a, "npm test"), /exit code 0/);
  assert.match(await run(a, "npm run nothing"), /exit code 1/);
  assert.equal(git("status", "--short", "--ignored"), "");
  assert.ok(fs.existsSync(path.join(cacheOf("npm"), "npm")));
});

test("every cache is in the agent's own folder of mun and home stays the project", async () => {
  const a = agent("one");
  const got = JSON.parse((await node(a, "console.log(JSON.stringify(process.env))")).split("\n").find((l) => l[0] === "{"));
  const want = caches(cacheOf("one"), a.folder);
  for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, k);
  for (const [k, v] of Object.entries(want)) if (/[\\/]/.test(v)) assert.ok(v.startsWith(path.join(process.env.MUN_HOME, "agents", "one", "cache")), k);
  assert.equal(got.HOME, a.folder);
  assert.ok(Object.values(inBox(a.folder)).every((v) => !v.includes("/") || v.includes("/tmp/mun-cache/")));
});

test("a project that keeps yarn's cache itself still does", () => {
  const a = agent("berry");
  assert.ok(caches("/c", a.folder).YARN_CACHE_FOLDER);
  fs.writeFileSync(path.join(a.folder, ".yarnrc.yml"), "enableGlobalCache: false\n");
  assert.ok(!caches("/c", a.folder).YARN_CACHE_FOLDER);
});

test("an agent reads its own cache without asking and nothing else", async () => {
  const [a, b] = [agent("mine"), agent("other")];
  const secret = path.join(top, "secret.txt");
  fs.writeFileSync(secret, "far away");
  for (const x of [a, b]) {
    fs.mkdirSync(path.join(cacheOf(x.id), "go"), { recursive: true });
    fs.writeFileSync(path.join(cacheOf(x.id), "go", "lib.go"), "package lib");
  }
  const act = (name, p, more) => {
    asked.length = 0;
    return runTool(a, name, { path: p, reason: "x", ...more }, ctx).then((r) => [r.output, asked.length], () => ["no", asked.length]);
  };
  assert.deepEqual(await act("read_file", path.join(cacheOf("mine"), "go", "lib.go")), ["package lib", 0]);
  assert.deepEqual(await act("list_files", path.join(cacheOf("mine"), "go")), ["lib.go", 0]);
  assert.deepEqual(await act("write_file", path.join(cacheOf("mine"), "go", "lib.go"), { content: "x" }), ["no", 1]);
  assert.deepEqual(await act("read_file", path.join(cacheOf("other"), "go", "lib.go")), ["no", 1]);
  assert.deepEqual(await act("read_file", path.join(cacheOf("mine"), "..", "..", "..", "agents.json")), ["no", 1]);
  if (process.platform === "win32") return;
  fs.symlinkSync(secret, path.join(cacheOf("mine"), "go", "link"));
  assert.deepEqual(await act("read_file", path.join(cacheOf("mine"), "go", "link")), ["no", 1]);
  fs.rmSync(cacheOf("mine"), { recursive: true });
  fs.symlinkSync(top, cacheOf("mine"));
  assert.deepEqual(await act("read_file", path.join(cacheOf("mine"), "secret.txt")), ["no", 1]);
  assert.deepEqual(await act("list_files", cacheOf("mine")), ["no", 1]);
});

test("a command on Windows knows where programs are and gets its own settings folder", { skip: process.platform !== "win32" }, async () => {
  const a = agent("roam");
  const out = await run(a, "echo %APPDATA%& echo %ProgramFiles%");
  assert.ok(out.includes(path.join(cacheOf(a.id), "roaming")), out);
  assert.ok(out.includes(process.env.ProgramFiles), out);
  assert.ok(!out.includes(process.env.APPDATA), out);
});

test("a PowerShell command on Windows uses the list of commands the computer already has", { skip: process.platform !== "win32" }, async () => {
  const mine = `${process.env.LOCALAPPDATA}\\Microsoft\\Windows\\PowerShell\\ModuleAnalysisCache`;
  const was = process.env.PSModuleAnalysisCachePath;
  const seen = () => run(agent("shell"), "echo %PSModuleAnalysisCachePath%");
  delete process.env.PSModuleAnalysisCachePath;
  assert.ok((await seen()).includes(mine));
  process.env.PSModuleAnalysisCachePath = "C:\\lists\\one";
  assert.ok((await seen()).includes("C:\\lists\\one"));
  if (was === undefined) delete process.env.PSModuleAnalysisCachePath;
  else process.env.PSModuleAnalysisCachePath = was;
});
