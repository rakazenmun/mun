import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { until } from "../mac/app.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-reopen-")));
const home = path.join(dir, "home");
const mark = path.join(home, "running.json");
const boxes = path.join(dir, "boxes.txt");
const quiet = path.join(dir, "quiet.cjs");
fs.writeFileSync(quiet, `require("electron").dialog.showErrorBox = (...a) => require("node:fs").appendFileSync(${JSON.stringify(boxes)}, a.join(" ") + "\\n");`);
const gh = await fakeGithub();
const mock = await mockServer();
const env = { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git };
const args = ["-r", quiet, ".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
const electron = createRequire(import.meta.url)("electron");
let app;
let page;

async function open() {
  app = await _electron.launch({ cwd: root, args, env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForLoadState("domcontentloaded");
  await page.locator("#version", { hasText: "mun" }).waitFor();
}

const ended = () => new Promise((done) => app.process().once("exit", done));

async function close() {
  const gone = ended();
  await app.close();
  await gone;
}

async function kill() {
  const gone = ended();
  process.kill(app.process().pid, "SIGKILL");
  await gone;
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => (await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json(), [method, url, data]);
const git = (at, ...a) => execFileSync("git", ["-C", at, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...a], { encoding: "utf8" }).trim();
const said = () => (fs.existsSync(boxes) ? fs.readFileSync(boxes, "utf8") : "");
const names = async () => (await api("GET", "/api/state")).agents.map((a) => a.name);

test.after(async () => {
  await app?.close().catch(() => {});
  mock.server.close();
  gh.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

let key;

test("mun opens again after it was force quit", async () => {
  await open();
  key = await api("POST", "/api/keys", { provider: "anthropic", secret: "sk-ant-test-reopen-1" });
  await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  await kill();
  assert.ok(fs.existsSync(mark));
  await open();
  assert.deepEqual(await names(), ["Ada"]);
});

test("mun opens after a restart gave its old number to something else", async () => {
  await kill();
  fs.writeFileSync(mark, JSON.stringify({ pid: process.pid, at: Date.now() - 864e5, app: true }));
  await open();
  fs.rmSync(mark);
  await kill();
  await open();
  await kill();
  fs.writeFileSync(mark, "{");
  await open();
  await close();
  assert.equal(said(), "");
});

test("mun waits for one that's still closing", async () => {
  const old = spawn(process.execPath, ["-e", `require("node:fs").writeFileSync(${JSON.stringify(mark)}, JSON.stringify({ pid: process.pid, at: Date.now() - process.uptime() * 1000, app: true })); process.stdin.on("data", () => setTimeout(() => process.exit(), 2500))`], { stdio: ["pipe", "ignore", "inherit"] });
  await until(() => fs.existsSync(mark));
  const slow = _electron.launch({ cwd: root, args, env, timeout: 60000 });
  old.stdin.write("go");
  app = await slow;
  page = await app.firstWindow();
  await page.locator("#version", { hasText: "mun" }).waitFor();
  assert.equal(said(), "");
  await close();
});

test("an update that starts the new mun early still opens it", async () => {
  await open();
  const old = app;
  const next = _electron.launch({ cwd: root, args, env: { ...env, APPIMAGE_SILENT_INSTALL: "true" }, timeout: 60000 });
  await new Promise((done) => setTimeout(done, 3000));
  await old.close();
  app = await next;
  page = await app.firstWindow();
  await page.locator("#version", { hasText: "mun" }).waitFor();
  assert.equal(said(), "");
  await close();
});

test("mun opens the moment the web one closes", async () => {
  const web = spawn(process.execPath, [path.join(root, "bin", "mun.js")], { env: { ...env, PORT: "0", MUN_NO_OPEN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((done) => web.stdout.once("data", done));
  const two = spawn(electron, args, { cwd: root, env, stdio: "ignore" });
  await new Promise((done) => two.once("exit", done));
  assert.match(said(), /^mun is already open Close the other one first\.\n$/);
  const gone = new Promise((done) => web.once("exit", done));
  web.kill("SIGKILL");
  await gone;
  await open();
  assert.deepEqual(await names(), ["Ada"]);
});

test("the demo team goes on after a force quit", async () => {
  mock.queue.pullWait = true;
  await api("POST", "/api/demo");
  await until(() => mock.queue.release);
  await kill();
  mock.queue.release();
  await open();
  await until(async () => !(await api("GET", "/api/state")).demo || (mock.queue.release(), false));
  assert.deepEqual((await names()).sort(), ["Ada", "Coder", "Helper"]);
});

test("a pull request opens, mun restarts, and the next one opens", async () => {
  gh.add("me/report", { private: false });
  const work = path.join(dir, "report");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "report", scripts: { test: "node -e 1" } }));
  git(work, "init", "-q", "-b", "main");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  git(work, "push", "-q", gh.dir("me/report"), "main");
  git(work, "remote", "add", "origin", "https://github.com/me/report.git");
  await api("POST", "/api/github", { token: gh.token });
  const pulls = path.join(home, "pulls");
  for (const [i, end] of [close, kill, close].entries()) {
    const name = `Pat${i}`;
    const a = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", repo: work, project: "main" });
    mock.queue.by[name] = [[{ tool: "run_command", input: { command: "npm test", reason: "test" } }], [{ tool: "write_file", input: { path: `${name}.txt`, content: "x" } }], [{ text: "Done." }]];
    await api("POST", "/api/chat", { to: name, text: "go", project: "main" });
    const [ask] = await until(async () => ((r) => r.length && r)((await api("GET", "/api/state")).requests));
    await api("POST", `/api/requests/${ask.id}`, { choice: "once" });
    await until(async () => !mock.queue.by[name].length && (await api("GET", `/api/agents/${a.id}`)).agent.status === "idle", 60000);
    const look = await api("POST", `/api/agents/${a.id}/pr`, {});
    assert.deepEqual(look.files?.map((f) => f.path), [`${name}.txt`], look.error);
    assert.equal((await api("POST", `/api/agents/${a.id}/pr/send`, { id: look.id, title: name })).number, i + 1);
    assert.equal((await api("POST", `/api/agents/${a.id}/pr`, {})).pr.number, i + 1);
    assert.equal(fs.readdirSync(pulls).length, 1);
    await end();
    await open();
    await until(() => !fs.readdirSync(pulls).length);
  }
  assert.deepEqual(gh.pulls.map((p) => p.title), ["Pat0", "Pat1", "Pat2"]);
  assert.equal(said().split("\n").length, 2);
});
