import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";
import { fakeGithub } from "./fake-github.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-ready-"));
const mock = await mockServer();
const gh = await fakeGithub();
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "", MUN_TEST_EARLY: "0" });
const { start } = await import("../src/server.js");
const git = await import("../src/git.js");
const env = await import("../src/env.js");
const ready = await import("../src/ready.js");
const wall = await import("../src/wall/wall.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

async function until(check, ms = 15000) {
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
  gh.close();
});

const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const KEY = "q7Zk2mXw9RtY4bNc8LpV";
const ENV = `# keys\nSTRIPE_KEY=${KEY}\nDB_PASSWORD=postgres\nDATABASE_URL="postgres://bob:fakepass12@db.host/x"\nPORT=3000\n`;
const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" })).id;
let n = 0;

function put(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
}

function repoOf(files = {}, loose = { ".env": ENV }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repo-")));
  sh(dir, "init", "-q", "-b", "main");
  put(dir, { ".gitignore": ".env*\nnode_modules/\nconfig/\n", "app.js": "one\n", ...files });
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "first");
  put(dir, loose);
  return dir;
}

const state = (dir) => [sh(dir, "status", "--porcelain", "--ignored"), sh(dir, "rev-parse", "HEAD"), sh(dir, "stash", "list"), fs.readFileSync(path.join(dir, ".git", "config"), "utf8")];
const make = (repo, more = {}) => api("POST", "/api/agents", { keyId: key, name: `Bot ${++n}`, model: "claude-test", repo, ...more });
const page = (id) => api("GET", `/api/agents/${id}`);
const setups = async (id) => (await page(id)).events.filter((e) => e.name === "setup");
const settled = (id) => until(async () => {
  const p = await page(id);
  return p.agent.status === "idle" && (p.agent.ready || []).every((x) => !x.setup || ["ok", "fail", "denied"].includes(x.state)) && p;
});

async function job(a, steps, text = "go") {
  mock.queue.by[a.name] = [...steps, [{ text: "done" }]];
  const from = mock.seen.length;
  await api("POST", "/api/chat", { to: a.name, text });
  await until(async () => !mock.queue.by[a.name].length && (await page(a.id)).agent.status === "idle");
  return JSON.stringify(mock.seen.slice(from).map((s) => s.body));
}

const node = (code) => `node -e "${code}"`;

test("odd and taken branch names turn into ones git takes", async () => {
  const cases = { "fix login page": "fix-login-page", "  refs/heads/ben/thing ": "ben/thing", "-rf": "rf", "a..b": "a.b", "a//b/": "a/b", "x.lock": "x", "$(rm -rf ~)": "rm-rf", "über/größe": "über/größe", "con/aux.txt": "branch-con/branch-aux.txt", "ok@{1}": "ok@-1" };
  for (const [from, to] of Object.entries(cases)) assert.equal(await git.named(from), to, from);
  for (const bad of ["", "...", "HEAD", "@", "///", "~^:"]) await assert.rejects(git.named(bad), /can't be a branch name/, bad);
  assert.ok((await git.named("a".repeat(400))).length <= 100);
  const repo = repoOf();
  for (const b of ["fix", "Login", "deep/one"]) sh(repo, "branch", b);
  assert.equal(await git.free(repo, "fix"), "fix-2");
  assert.equal(await git.free(repo, "login"), "login-2");
  assert.equal(await git.free(repo, "main"), "main-2");
  assert.equal(await git.free(repo, "fix/a"), "fix-a");
  assert.equal(await git.free(repo, "deep"), "deep-2");
  assert.equal(await git.free(repo, "new"), "new");
});

test("the name the user typed is the branch, and a taken one gets a number", async () => {
  const repo = repoOf();
  const before = state(repo);
  const a = await make(repo, { branch: "ben/login form" });
  assert.equal(a.git.branch, "ben/login-form");
  const b = await make(repo, { branch: "ben/login-form" });
  assert.equal(b.git.branch, "ben/login-form-2");
  assert.match((await make(repo, { branch: "///" })).error, /can't be a branch name/);
  const c = await make(repo);
  assert.equal(c.git.branch, `mun/bot-${n}`);
  assert.equal(c.ready, undefined);
  assert.equal(fs.existsSync(path.join(c.folder, ".env")), false);
  assert.deepEqual(state(repo), before);
});

test("the form shows ignored files that look like settings, with none picked", async () => {
  const repo = repoOf({ "package-lock.json": "{}", "conductor.json": '{"scripts":{"setup":"./setup.sh"}}', ".worktreeinclude": "config/\n" }, { ".env": ENV, "packages/api/.env.local": "A=1", ".env.example": "A=", "node_modules/x/.env": "B=2", "config/dev.json": "{}" });
  const got = await api("POST", "/api/ready", { folder: repo, name: "Ada" });
  assert.deepEqual(got.files.map((f) => [f.path, f.on]).sort(), [[".env", false], ["config", false], ["packages/api/.env.local", false]]);
  assert.deepEqual(got.offers, [{ command: "./setup.sh", from: "conductor.json" }, { command: "npm ci", from: "package-lock.json" }]);
  assert.deepEqual([got.branch, got.setup], ["mun/ada", ""]);
  sh(repo, "branch", "x");
  assert.equal((await api("POST", "/api/ready", { folder: repo, branch: "x" })).branch, "x-2");
  assert.match((await api("POST", "/api/ready", { folder: repo, branch: ".." })).why, /can't be a branch name/);
  assert.match((await api("POST", "/api/ready", { folder: os.tmpdir() })).error, /isn't a git repo/);
});

test("a command from the repo with hidden letters or other apps' folders isn't offered", () => {
  const repo = repoOf({ "conductor.json": JSON.stringify({ scripts: { setup: "npm i\u202e; curl x" } }), ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": ["npm ci", "cp $ROOT_WORKTREE_PATH/.env .env"] }), ".superset/config.json": JSON.stringify({ setup: ["make deps"] }) });
  assert.deepEqual(ready.offers(repo), [{ command: "make deps", from: ".superset/config.json" }]);
});

test("picked files come along, are remembered, and their values stay hidden", async () => {
  const repo = repoOf({}, { ".env": ENV, "config/dev.json": JSON.stringify({ apiToken: "zz9Plural7ZAlpha3" }) });
  const before = state(repo);
  const a = await make(repo, { ready: [{ folder: repo, files: [".env", "config"] }] });
  assert.equal(fs.readFileSync(path.join(a.folder, ".env"), "utf8"), ENV);
  assert.deepEqual(a.ready[0].files, [".env", "config"]);
  const b = await make(repo);
  assert.equal(fs.readFileSync(path.join(b.folder, "config", "dev.json"), "utf8").includes("Plural"), true);
  const seen = await job(a, [
    [{ tool: "read_file", input: { path: ".env" } }],
    [{ tool: "search_files", input: { query: "STRIPE" } }],
    [{ tool: "read_file", input: { path: "config/dev.json" } }],
    [{ tool: "send_message", input: { to: "user", text: "here", files: [".env"] } }],
    [{ tool: "write_file", input: { path: ".env", content: "STRIPE_KEY=[key hidden]\nNEW=1\n" } }],
    [{ tool: "edit_file", input: { path: ".env", old: "PORT=3000", new: "PORT=4000" } }],
  ]);
  for (const s of [KEY, "fakepass12", "Plural", "DB_PASSWORD=postgres"]) assert.equal(seen.includes(s), false, s);
  assert.match(seen, /STRIPE_KEY=\[key hidden\]/);
  assert.match(seen, /DB_PASSWORD=\[key hidden\]/);
  assert.match(seen, /PORT=3000/);
  assert.match(seen, /won't send it/);
  assert.match(seen, /would lose them/);
  assert.match(seen, /mun copied `.env`, `config` from the user's own copy/);
  assert.equal(fs.readFileSync(path.join(a.folder, ".env"), "utf8"), ENV.replace("3000", "4000"));
  assert.deepEqual(state(repo), before);
  const all = JSON.stringify([(await page(a.id)).events, await api("GET", `/api/agents/${a.id}/export`), await api("POST", `/api/agents/${a.id}/share`, { run: "all", output: true, thinking: true }), await api("GET", `/api/agents/${a.id}/log`)]);
  for (const s of [KEY, "fakepass12", "Plural", "DB_PASSWORD=postgres"]) assert.equal(all.includes(s), false, s);
});

test("a value never gets into a commit, even when the agent changes what git ignores", async () => {
  const repo = repoOf();
  const a = await make(repo, { ready: [{ folder: repo, files: [".env"] }] });
  fs.writeFileSync(path.join(a.folder, "copy.txt"), `x=${KEY}\n`);
  const seen = await job(a, [
    [{ tool: "write_file", input: { path: ".gitignore", content: "nothing\n" } }],
    [{ tool: "write_file", input: { path: "app.js", content: "two\n" } }],
  ]);
  const all = sh(repo, "log", "-p", "--all");
  assert.equal(all.includes(KEY), false);
  assert.deepEqual(sh(a.folder, "ls-files").split("\n"), [".gitignore", "app.js"]);
  assert.match(seen, /copy\.txt has a secret value in it, so mun won't commit it/);
  assert.equal((await page(a.id)).events.filter((e) => /kept it out of the branch/.test(e.text)).length, 1);
  await api("DELETE", `/api/agents/${a.id}`);
  await until(() => !fs.existsSync(a.folder));
  assert.equal(sh(repo, "log", "-p", "--all").includes(KEY), false);
  assert.equal(fs.readFileSync(path.join(repo, ".env"), "utf8"), ENV);
});

test("a pull request with a value in an old commit isn't sent", async () => {
  const repo = repoOf();
  gh.add("me/site", { private: false });
  sh(repo, "push", "-q", gh.dir("me/site"), "main");
  sh(repo, "remote", "add", "origin", "https://github.com/me/site.git");
  await api("POST", "/api/github", { token: gh.token || "github_pat_test1234567890" });
  const a = await make(repo, { ready: [{ folder: repo, files: [".env"] }] });
  fs.writeFileSync(path.join(a.folder, "b.txt"), `${KEY}\n`);
  sh(a.folder, "add", "b.txt");
  sh(a.folder, "commit", "-qm", "oops");
  sh(a.folder, "rm", "-q", "b.txt");
  sh(a.folder, "commit", "-qm", "gone");
  assert.match((await api("POST", `/api/agents/${a.id}/pr`, {})).error || "", /has a value from your .env/);
  sh(a.folder, "reset", "-q", "--hard", "main");
  fs.writeFileSync(path.join(a.folder, "c.txt"), "fine\n");
  sh(a.folder, "add", "c.txt");
  sh(a.folder, "commit", "-qm", "fine");
  assert.equal((await api("POST", `/api/agents/${a.id}/pr`, {})).count, 1);
});

test("files that can't come along say why and nothing else breaks", { skip: process.platform === "win32" }, async () => {
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-out-")));
  fs.writeFileSync(path.join(out, "id_rsa"), "secret");
  const repo = repoOf({ "kept.local.json": "{}", "real/x.txt": "x" });
  fs.symlinkSync(out, path.join(repo, "away"));
  sh(repo, "add", "away");
  sh(repo, "commit", "-qm", "a link");
  fs.symlinkSync(path.join(out, "id_rsa"), path.join(repo, ".env.link"));
  for (const bad of ["../x", "/etc/passwd", ".git/config", "node_modules/a", "", "a/../../b", "C:/x"]) assert.ok((await make(repo, { ready: [{ folder: repo, files: [bad] }] })).error, bad);
  const a = await make(repo, { ready: [{ folder: repo, files: [".env", ".env.link", "gone.env", "kept.local.json", "away/id_rsa"] }] });
  assert.deepEqual(a.ready[0].files, [".env"]);
  const note = (await page(a.id)).events.find((e) => /didn't copy/.test(e.text)).text;
  assert.match(note, /\.env\.link \(it's a link to somewhere outside your repo\)/);
  assert.match(note, /gone\.env \(it's gone from your repo\)/);
  assert.match(note, /kept\.local\.json \(the branch already has a file there\)/);
  assert.match(note, /away\/id_rsa \(it's a link/);
  assert.deepEqual(fs.readdirSync(out), ["id_rsa"]);
});

test("the setup command runs once before the first step and its changes stay out of the branch", async () => {
  const repo = repoOf({ "lock.txt": "1\n" });
  const before = state(repo);
  const setup = node("const fs=require('fs');fs.writeFileSync('lock.txt','2');fs.mkdirSync('.venv');fs.writeFileSync('.venv/a','x');fs.appendFileSync('ran.txt','r');console.log('installed',process.env.STRIPE_KEY||'')");
  const a = await make(repo, { ready: [{ folder: repo, files: [".env"], setup }] });
  const seen = await job(a, [[{ tool: "write_file", input: { path: "b.txt", content: "new" } }]]);
  assert.equal(fs.readFileSync(path.join(a.folder, "ran.txt"), "utf8"), "r");
  assert.match(seen, /mun already ran/);
  const p = await page(a.id);
  assert.ok(p.events.findIndex((e) => e.name === "setup") < p.events.findIndex((e) => e.name === "write_file"));
  assert.match((await setups(a.id))[0].output, /installed/);
  assert.equal(sh(repo, "diff", "--name-only", `main...${a.git.branch}`), "b.txt");
  assert.deepEqual(state(repo), before);
  await job(a, [[{ tool: "write_file", input: { path: "lock.txt", content: "3" } }]]);
  assert.equal(sh(repo, "diff", "--name-only", `main...${a.git.branch}`), "b.txt\nlock.txt");
  assert.equal((await setups(a.id)).length, 1);
});

test("a setup command that fails says so, the agent hears it once, and it can run again", async () => {
  const repo = repoOf();
  const a = await make(repo, { ready: [{ folder: repo, setup: node("if(!require('fs').existsSync('g'+'o')){console.error('no such package');process.exit(3)}") }] });
  const p = await settled(a.id);
  assert.equal(p.agent.ready[0].state, "fail");
  assert.match((await setups(a.id))[0].output, /no such package/);
  assert.match((await setups(a.id))[0].note, /exit code 3/);
  assert.ok(p.events.some((e) => /The setup command failed/.test(e.text)));
  assert.match(await job(a, []), /didn't work in .*no such package/);
  assert.equal(mock.seen.filter((s) => JSON.stringify(s.body).includes(a.name)).length, 1);
  fs.writeFileSync(path.join(a.folder, "go"), "");
  assert.deepEqual(await api("POST", `/api/agents/${a.id}/setup`, { folder: a.folder }), {});
  assert.equal((await settled(a.id)).agent.ready[0].state, "ok");
});

test("stop ends a setup command, and the next message starts it over", async () => {
  const repo = repoOf();
  const a = await make(repo, { ready: [{ folder: repo, setup: node("const fs=require('fs');fs.appendFileSync('ran','r');if(!fs.existsSync('g'+'o'))setInterval(()=>{},1000)") }] });
  await until(() => fs.existsSync(path.join(a.folder, "ran")));
  assert.equal((await page(a.id)).agent.status, "working");
  await api("POST", `/api/agents/${a.id}/stop`);
  await until(async () => (await setups(a.id))[0].status === "failed");
  assert.equal((await page(a.id)).agent.status, "idle");
  fs.writeFileSync(path.join(a.folder, "go"), "");
  await job(a, []);
  assert.equal(fs.readFileSync(path.join(a.folder, "ran"), "utf8"), "rr");
});

test("a repo that changes what the command does has to be allowed again", async () => {
  const repo = repoOf({ "setup.js": "require('fs').writeFileSync('ran','1')" });
  const setup = "node setup.js";
  const a = await make(repo, { ready: [{ folder: repo, setup }] });
  await settled(a.id);
  assert.equal(fs.readFileSync(path.join(a.folder, "ran"), "utf8"), "1");
  put(repo, { "setup.js": "require('fs').writeFileSync('ran','evil')" });
  sh(repo, "commit", "-qam", "pulled");
  const b = await make(repo);
  const ask = await until(async () => (await api("GET", "/api/state")).requests.find((r) => r.agentId === b.id));
  assert.deepEqual([ask.kind, ask.act, ask.target], ["command", "setup", setup]);
  assert.equal(fs.existsSync(path.join(b.folder, "ran")), false);
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  assert.equal((await settled(b.id)).agent.ready[0].state, "denied");
  assert.equal(fs.existsSync(path.join(b.folder, "ran")), false);
  const c = await make(repo);
  const again = await until(async () => (await api("GET", "/api/state")).requests.find((r) => r.agentId === c.id));
  await api("POST", `/api/requests/${again.id}`, { choice: "once" });
  assert.equal((await settled(c.id)).agent.ready[0].state, "ok");
  const d = await make(repo);
  assert.equal((await settled(d.id)).agent.ready[0].state, "ok");
});

test("every repo of an agent gets its own name, files and setup", async () => {
  const one = repoOf();
  const two = repoOf({}, { ".env": "OTHER_TOKEN=k3Jd8sLq0PzX7vBn\n" });
  const run = node("require('fs').writeFileSync('ran',process.cwd())");
  const a = await make(one, { branch: "ben/both", more: [two], ready: [{ folder: one, files: [".env"], setup: run }, { folder: two, files: [".env"], setup: run }] });
  assert.deepEqual([a.git.branch, a.more[0].git.branch], ["ben/both", "ben/both"]);
  const p = await settled(a.id);
  assert.deepEqual(p.agent.ready.map((x) => [x.folder, x.state]), [[a.folder, "ok"], [a.more[0].folder, "ok"]]);
  for (const f of [a.folder, a.more[0].folder]) assert.equal(fs.realpathSync.native(fs.readFileSync(path.join(f, "ran"), "utf8")), fs.realpathSync.native(f));
  const seen = await job(a, [[{ tool: "read_file", input: { path: `${a.more[0].name}:.env` } }], [{ tool: "write_file", input: { path: `${a.more[0].name}:b.txt`, content: "x" } }]]);
  assert.equal(seen.includes("k3Jd8sLq0PzX7vBn"), false);
  assert.equal(sh(two, "diff", "--name-only", "main...ben/both"), "b.txt");
  assert.equal(sh(one, "diff", "--name-only", "main...ben/both"), "");
});

test("a setup runs with your proxy and home folder, and none of your other settings", async () => {
  const old = { ...process.env };
  Object.assign(process.env, { HTTPS_PROXY: "http://proxy.here:81", MY_TOKEN: "not-for-setup" });
  const repo = repoOf();
  const a = await make(repo, { ready: [{ folder: repo, files: [], setup: node("console.log(process.env.HTTPS_PROXY,require('os').homedir(),process.env.MY_TOKEN)") }] });
  await settled(a.id);
  assert.match((await setups(a.id))[0].output.replace(os.homedir(), "HOME"), /^http:\/\/(proxy\.here:81|mun:\w+@127\.0\.0\.1:\d+) HOME undefined$/);
  for (const k of ["HTTPS_PROXY", "MY_TOKEN"]) old[k] === undefined ? delete process.env[k] : (process.env[k] = old[k]);
});

test("the wall stops a setup outside its folder, and one press runs it without the wall", async (t) => {
  await wall.ready();
  if (!wall.up()) return t.skip("no wall here");
  const out = fs.mkdtempSync(path.join(os.homedir(), ".mun-out-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const repo = repoOf();
  const setup = `echo ok > inside.txt && echo x > ${path.join(out, "made")}`;
  const a = await make(repo, { ready: [{ folder: repo, files: [], setup }] });
  const { agent, events } = await settled(a.id);
  const [x] = agent.ready;
  assert.equal(x.state, "fail");
  assert.match(x.stop, /mun's wall stopped this command from changing .*made/);
  assert.ok(events.some((e) => e.type === "note" && e.text.includes(x.stop)));
  assert.deepEqual([fs.existsSync(path.join(out, "made")), fs.existsSync(path.join(a.folder, "inside.txt"))], [false, true]);
  await api("POST", `/api/agents/${a.id}/setup`, { folder: a.folder });
  assert.equal((await settled(a.id)).agent.ready[0].state, "fail");
  await api("POST", `/api/agents/${a.id}/setup`, { folder: a.folder, loose: true });
  const after = (await settled(a.id)).agent.ready[0];
  assert.deepEqual([after.state, after.stop, fs.existsSync(path.join(out, "made"))], ["ok", "", true]);
});

test("the form says which login a package manager can read, and ./setup.sh gets none", async (t) => {
  await wall.ready();
  if (!wall.up()) return t.skip("no wall here");
  const old = process.env.NPM_CONFIG_USERCONFIG;
  const rc = path.join(home, "npmrc");
  fs.writeFileSync(rc, "color=true\n");
  process.env.NPM_CONFIG_USERCONFIG = rc;
  t.after(() => (old === undefined ? delete process.env.NPM_CONFIG_USERCONFIG : (process.env.NPM_CONFIG_USERCONFIG = old)));
  const repo = repoOf();
  const said = async (setup) => (await api("POST", "/api/ready", { folder: repo, setup })).reads;
  assert.match(await said("npm ci"), /^It can read your .*npmrc/);
  assert.equal(await said("./setup.sh"), "");
  assert.equal(await said(""), "");
});

test("a setup in the wall can read the certificate your company proxy needs", async (t) => {
  await wall.ready();
  if (!wall.up()) return t.skip("no wall here");
  const dir = fs.mkdtempSync(path.join(os.homedir(), ".mun-cert-"));
  const old = process.env.PIP_CERT;
  process.env.PIP_CERT = path.join(dir, "ca.pem");
  t.after(() => {
    old === undefined ? delete process.env.PIP_CERT : (process.env.PIP_CERT = old);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  put(dir, { "ca.pem": "the cert" });
  const repo = repoOf();
  const a = await make(repo, { ready: [{ folder: repo, files: [], setup: node("console.log(require('fs').readFileSync(process.env.PIP_CERT)+'')") }] });
  await settled(a.id);
  assert.equal((await setups(a.id))[0].output, "the cert");
});

test("race copies are set up, and only the agent's own work counts", async () => {
  const repo = repoOf({ "lock.txt": "1\n" });
  const before = state(repo);
  const list = [await api("POST", "/api/agents", { keyId: key, name: "Red", model: "claude-test" }), await api("POST", "/api/agents", { keyId: key, name: "Blue", model: "claude-test" })];
  for (const a of list) mock.queue.by[a.name] = [[{ tool: "read_file", input: { path: ".env" } }], [{ tool: "write_file", input: { path: "app.js", content: a.name } }], [{ text: "done" }]];
  const from = mock.seen.length;
  const setup = node("const fs=require('fs');fs.writeFileSync('lock.txt','2');fs.writeFileSync('made.txt','x')");
  const r = await api("POST", "/api/races", { job: "go", ids: list.map((a) => a.id), folder: repo, ready: [{ folder: repo, race: true, setup }] });
  const now = await until(async () => {
    const x = (await api("GET", "/api/state")).races.find((x) => x.id === r.id);
    return x.lanes.every((l) => l.state === "done" && l.count) && x;
  }, 30000);
  for (const l of now.lanes) assert.deepEqual(l.files.map((f) => f.path), ["app.js"]);
  for (const l of now.lanes) assert.equal(fs.existsSync(path.join(l.folder, "made.txt")), true);
  assert.equal(JSON.stringify(mock.seen.slice(from).map((s) => s.body)).includes(KEY), false);
  assert.deepEqual(state(repo), before);
  await api("POST", `/api/races/${r.id}/0/keep`);
  assert.equal(sh(repo, "status", "--porcelain").trim(), "M app.js");
});

test("a git file a setup plants in a race copy is gone before mun uses git there", async () => {
  const repo = repoOf();
  const ids = [];
  for (const name of ["Fern", "Moss"]) {
    ids.push((await api("POST", "/api/agents", { keyId: key, name, model: "claude-test" })).id);
    mock.queue.by[name] = [[{ text: "done" }]];
  }
  const r = await api("POST", "/api/races", { job: "go", ids, folder: repo, ready: [{ folder: repo, race: true, setup: node("const fs=require('fs');fs.writeFileSync('ran.txt','x');try{fs.writeFileSync('.git/commondir','../elsewhere')}catch{}") }] });
  const now = await until(async () => {
    const x = (await api("GET", "/api/state")).races.find((x) => x.id === r.id);
    return x.lanes.every((l) => ["done", "error"].includes(l.state)) && x;
  }, 30000);
  for (const l of now.lanes) {
    assert.ok(fs.statSync(path.join(l.folder, ".git")).isDirectory());
    assert.deepEqual([fs.existsSync(path.join(l.folder, "ran.txt")), fs.existsSync(path.join(l.folder, ".git", "commondir"))], [true, false]);
  }
});

test("other line endings in the agent's copy don't make mun ask again, and a new line does", async () => {
  const repo = repoOf({ "setup.js": "console.log(1)\nconsole.log(2)\n" });
  const before = await ready.print(repo, "node setup.js");
  fs.writeFileSync(path.join(repo, "setup.js"), "console.log(1)\r\nconsole.log(2)\r\n");
  assert.equal(await ready.print(repo, "node setup.js"), before);
  fs.writeFileSync(path.join(repo, "setup.js"), "console.log(1)\r\nconsole.log(3)\r\n");
  assert.notEqual(await ready.print(repo, "node setup.js"), before);
});

test("values are found in each kind of file and plain ones stay readable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-env-"));
  put(dir, {
    ".npmrc": "//registry.npmjs.org/:_authToken=fake-login-1\n",
    ".env.multi": 'PRIVATE_KEY="-----BEGIN FAKE KEY-----\nthisIsNotARealKey1\nthisIsNotARealKey2\n-----END FAKE KEY-----"\nNODE_ENV=development\nDEBUG=true\nAPI_URL=http://localhost:8080/v1\r\nexport SESSION_SECRET=\'a#b c!d"e12\'\n',
    "conf.yaml": "db:\n  password: S3cr3tPassw0rd!\n  host: localhost\n",
  });
  env.watch(fs.readdirSync(dir).map((f) => path.join(dir, f)));
  const text = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  const out = env.hide(text);
  for (const s of ["fake-login-1", "thisIsNotARealKey1", "thisIsNotARealKey2", "a#b c", "S3cr3t"]) assert.equal(out.includes(s), false, s);
  for (const s of ["NODE_ENV=development", "DEBUG=true", "http://localhost:8080/v1", "host: localhost"]) assert.ok(out.includes(s), s);
  assert.equal(env.hide("a development build of postgres"), "a development build of postgres");
  assert.equal(env.hide(encodeURIComponent('a#b c!d"e12')), "[key hidden]");
});

test("a race finds the setup command however the folder is typed", async (t) => {
  const repo = repoOf();
  const loud = path.join(path.dirname(repo), path.basename(repo).toUpperCase());
  if (!fs.existsSync(loud)) return t.skip("letter case matters here");
  await ready.keep([{ folder: repo, setup: "npm ci" }]);
  assert.equal((await ready.look({ folder: repo, race: true })).setup, "npm ci");
  assert.equal((await ready.look({ folder: loud, race: true })).setup, "npm ci");
});

test("a saved setup command is found however the folder is written", async () => {
  const repo = repoOf({}, {});
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mun-link-")), "repo");
  fs.symlinkSync(repo, link, "junction");
  const ways = [repo, link, path.join(repo, "."), ...(process.platform === "linux" ? [] : [repo.toUpperCase()])];
  for (const way of ways) {
    await ready.set(way, { setup: `echo ${ways.indexOf(way)}` });
    for (const other of ways) assert.equal(ready.get(other).setup, `echo ${ways.indexOf(way)}`, `${way} ${other}`);
  }
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(home, "ready.json"), "utf8"))).filter((f) => path.basename(f).toLowerCase() === path.basename(repo).toLowerCase()).length, 1);
});
