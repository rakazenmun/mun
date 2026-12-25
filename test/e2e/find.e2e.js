import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-find-")));
const home = path.join(top, ".mun");
const work = path.join(top, "shop");
const shots = process.env.MUN_E2E_SHOTS;
const deep = "src/cart/total.js\n1: const needle = 1;";
const errors = [];
let mock;
let gh;
let app;
let page;
let key;
let loose;

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const find = (more) => [{ tool: "search_files", input: { query: "needle", ...more } }];
const say = (text) => [{ text }];
const state = () => call("GET", "/api/state");

function call(method, url, data) {
  return page.evaluate(async ([method, url, data]) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const res = await fetch(url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    return out;
  }, [method, url, data]);
}

function got(name) {
  const last = mock.seen.findLast((s) => s.url.startsWith("/v1/messages") && s.body.stream && JSON.stringify(s.body.system).includes(`You are ${name},`));
  return (last?.body.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => (typeof b.content === "string" ? b.content : b.content.map((c) => c.text).join("")));
}

async function wait(name, n) {
  for (let i = 0; i < 400; i++) {
    const list = got(name);
    if (list.length >= n) return list;
    await page.waitForTimeout(50);
  }
  const { requests } = await state();
  throw new Error(`${name} got ${JSON.stringify(got(name))}, and mun asked ${JSON.stringify(requests)}`);
}

async function make(name, more) {
  return call("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", ...more });
}

async function run(name, ...turns) {
  mock.queue.by[name] = [...turns, say("Done.")];
  const n = got(name).length;
  await call("POST", "/api/chat", { to: name, text: "Find the needle" });
  return (await wait(name, n + turns.length)).slice(n);
}

test.before(async () => {
  gh = await fakeGithub();
  gh.add("me/shop", { private: false });
  gh.issues["me/shop#7"] = { title: "Totals are off", body: "The cart adds up wrong.", user: { login: "bob" } };
  fs.mkdirSync(path.join(work, "src", "cart"), { recursive: true });
  fs.writeFileSync(path.join(work, "src", "cart", "total.js"), "const needle = 1;\n");
  fs.writeFileSync(path.join(work, "check.js"), "process.exit(require('fs').existsSync('done.txt') ? 0 : 1);\n");
  git(work, "init", "-q", "-b", "main");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  git(work, "push", "-q", gh.dir("me/shop"), "main");
  git(work, "remote", "add", "origin", "https://github.com/me/shop.git");
  loose = fs.existsSync(path.join(top, "SHOP"));
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-find-e2e-112233" });
  fs.writeFileSync(path.join(home, "needle.txt"), "needle at the top\n");
  fs.mkdirSync(path.join(home, "agents", "old"), { recursive: true });
  fs.writeFileSync(path.join(home, "agents", "old", "chat.txt"), "needle in a chat\n");
});

test.afterEach(async (t) => {
  if (t.passed || !page || !shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `find-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  gh?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an agent on its own branch finds code in subfolders", async () => {
  const { folder } = await make("Ada", { repo: work });
  assert.ok(folder.startsWith(path.join(home, "worktrees")));
  assert.deepEqual(await run("Ada", find(), find({ path: "src" }), find({ path: "src/cart/total.js" })), [deep, deep, deep]);
});

test("an agent in mun's default folder finds what it wrote", async () => {
  const { folder } = await make("Dee");
  assert.ok(folder.startsWith(path.join(home, "sandboxes")));
  const out = await run("Dee", [{ tool: "write_file", input: { path: "src/cart/total.js", content: "const needle = 1;\n" } }], find());
  assert.equal(out[1], deep);
});

test("an agent on an issue link finds code in subfolders", async () => {
  mock.queue.by["Issue 7"] = [find(), say("Looked.")];
  const { id } = await call("POST", "/api/issues", { link: "me/shop#7" });
  await call("POST", "/api/issues/start", { id, folder: work, keyId: key.id, model: "claude-test" });
  assert.deepEqual(await wait("Issue 7", 1), [deep]);
});

test("each copy in a race is searched whole", async () => {
  for (const name of ["Rae", "Rob"]) {
    await make(name);
    mock.queue.by[name] = [find(), say("Looked.")];
  }
  const ids = (await state()).agents.filter((a) => /^R(ae|ob)$/.test(a.name)).map((a) => a.id);
  await call("POST", "/api/races", { job: "Find the needle", ids, folder: work });
  for (const name of ["Rae", "Rob"]) assert.deepEqual(await wait(name, 1), [deep]);
});

test("a search still works after a failed test sends the agent back", async () => {
  const { id } = await make("Gus", { repo: work, full: true });
  mock.queue.by.Gus = [say("Fixed."), find(), [{ tool: "write_file", input: { path: "done.txt", content: "x" } }], say("Fixed now.")];
  await call("POST", `/api/agents/${id}/goal`, { text: "Fix the total", command: "node check.js", tries: 3 });
  assert.equal((await wait("Gus", 2))[0], deep);
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await page.locator(".ev-goal.pass", { hasText: "passed on try 2 of 3." }).waitFor();
});

test("a search never reaches mun's keys and chats", async () => {
  await make("Top", { folder: top });
  const other = loose ? [find({ path: ".MUN" }), find({ path: ".Mun/agents" })] : [];
  const out = await run("Top", find(), find({ path: ".mun" }), find({ path: ".mun/agents" }), ...other);
  assert.equal(out[0], deep.replace("src/", "shop/src/"));
  for (const t of out.slice(1)) assert.match(t, /only looks in your own folder/);
  const up = await run("Ada", find({ path: "../.." }), find({ path: path.join(home, "agents") }), find({ path: home }));
  for (const t of up) assert.match(t, /only looks in your own folder/);
});

test("a folder typed in other letter case works the same", { skip: process.platform === "linux" && "names are exact here" }, async () => {
  assert.equal(loose, true);
  const spot = path.join(top, ".MUN", "Sandboxes", "cap");
  await make("Cap", { folder: spot });
  const out = await run("Cap", [{ tool: "write_file", input: { path: "src/cart/total.js", content: "const needle = 1;\n" } }], find(), find({ path: "SRC" }), find({ path: path.join("..", "..", "agents") }));
  assert.equal(out[1], deep);
  assert.match(out[2], /1: const needle = 1;/);
  assert.match(out[3], /only looks in your own folder/);
  await make("Caps", { folder: path.join(top, "SHOP") });
  assert.deepEqual(await run("Caps", find()), [deep]);
  await make("Tops", { folder: path.join(path.dirname(top), path.basename(top).toUpperCase()) });
  assert.deepEqual(await run("Tops", find()), [deep.replace("src/", "shop/src/")]);
});

test("nothing had to be asked and the page threw no errors", async () => {
  assert.deepEqual((await state()).requests, []);
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
