import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-goal-"));
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-goal-work-")));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const ids = {};
let mock;
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const bad = "function total(list) {\n  return list.reduce((a, b) => a + b);\n}\nmodule.exports = { total };\n";
const good = bad.replace("a + b)", "a + b, 0)");
const checks = `const test = require("node:test");\nconst assert = require("node:assert/strict");\nconst { total } = require("../total.js");\ntest("adds up", () => assert.equal(total([1, 2]), 3));\ntest("nothing adds up to 0", () => assert.equal(total([]), 0));\n`;

function folder(name) {
  const dir = path.join(work, name);
  fs.mkdirSync(path.join(dir, "test"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", scripts: { test: "node --test" } }));
  fs.writeFileSync(path.join(dir, "total.js"), bad);
  fs.writeFileSync(path.join(dir, "test", "total.test.js"), checks);
  return dir;
}

test.before(async () => {
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  const list = [["Ada", true], ["Bo", true], ["Cy", false]].map(([name, full]) => ({ name, full, folder: folder(name) }));
  Object.assign(ids, await page.evaluate(async (list) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const { id } = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-goal-e2e-112233" });
    const out = {};
    for (const a of list) out[a.name] = (await post("/api/agents", { keyId: id, model: "claude-test", ...a })).id;
    return out;
  }, list));
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  for (const dir of [home, work]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the message box takes a test command and the agent works until it passes", async () => {
  mock.queue.by.Ada = [write("total.js", bad.replace("a + b", "b + a")), say("Fixed `total`."), write("total.js", good), say("`total([])` threw because `reduce` had no start value. It starts at 0 now.")];
  await go(`#/agent/${ids.Ada}`);
  const open = page.locator(".until-open");
  await open.focus();
  await page.keyboard.press("Enter");
  const command = page.locator('.composer [name="command"]');
  assert.equal(await command.inputValue(), "npm test");
  assert.ok(await command.evaluate((el) => el === document.activeElement));
  assert.equal(await page.locator('.composer [name="tries"]').inputValue(), "5");
  await page.locator('.composer [name="tries"]').fill("4");
  await page.locator(".composer textarea").fill("total([]) should be 0 but it throws");
  await snap("goal-1-box");
  await page.locator(".composer textarea").press("Enter");
  await page.locator('.ev-tool.failed[data-test] .r', { hasText: "failed · try 1 of 4" }).waitFor();
  await page.locator('.ev-tool.done[data-test] .r', { hasText: "passed · try 2 of 4" }).waitFor();
  await page.locator(".ev-goal.pass", { hasText: "npm test passed on try 2 of 4." }).waitFor();
  assert.equal(await page.locator(".ev-goal .again").count(), 0);
  assert.equal(await page.locator("#goal .goal-state").textContent(), "Passed on try 2 of 4");
  assert.equal(await page.locator("#live-pill").textContent(), "Idle");
  assert.match(await page.locator(".ev-msg.mine .goal-note").textContent(), /Until npm test passes/);
  await page.locator('.ev-tool.failed[data-test] summary').click();
  assert.match(await page.locator('.ev-tool.failed[data-test] pre').textContent(), /nothing adds up to 0/);
  await snap("goal-2-passed");
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("goal-2-passed-dark");
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await page.locator("#until").isHidden(), true);

  await go("#/chat");
  await page.locator(".msg.sys.quiet", { hasText: "npm test failed on try 1 of 4, so Ada keeps working." }).waitFor();
  await page.locator(".msg.sys.pass", { hasText: "Ada: npm test passed on try 2 of 4." }).waitFor();
  await snap("goal-3-chat");
});

test("changed tests and giving up show plainly, and Keep Going runs it again", async () => {
  mock.queue.by.Bo = [write("test/total.test.js", checks.replace("total([]), 0", "total([]), 1")), say("Done."), say("Done now.")];
  await go(`#/agent/${ids.Bo}`);
  await page.locator(".until-open").click();
  await page.locator(".composer textarea").fill("Fix the failing test");
  await page.locator(".composer textarea").press("Enter");
  const end = page.locator(".ev-goal.fail");
  await end.waitFor();
  assert.match(await end.textContent(), /npm test hasn't passed\. It failed the same way again and no files had changed\./);
  assert.match(await end.textContent(), /It changed 1 test file\. Check it before you trust this\.~ Changed test.total\.test\.js/);
  assert.match(await page.locator("#goal").textContent(), /Hasn't passed/);
  await snap("goal-4-gave-up");
  mock.queue.by.Bo = [write("test/total.test.js", checks), write("total.js", good), say("Done.")];
  await end.locator(".again").click();
  await page.locator(".ev-goal.pass").waitFor();
  assert.equal(await end.locator(".again").isVisible(), false);
  assert.equal(await page.locator(".ev-goal.pass .goal-files").count(), 0);
});

test("a pass says when the agent changed an installed package", async () => {
  const dir = path.join(work, "Ada", "node_modules");
  for (const name of ["chai", "ms"]) {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, "index.js"), "exports.ok = 0;\n");
  }
  mock.queue.by.Ada = [write("node_modules/chai/index.js", "exports.ok = 1;\n"), write("node_modules/zed/index.js", ""), say("Done.")];
  await go(`#/agent/${ids.Ada}`);
  await page.locator(".until-open").click();
  await page.locator(".composer textarea").fill("Fix it again");
  await page.locator(".composer textarea").press("Enter");
  const end = page.locator(".ev-goal.pass").nth(1);
  await end.waitFor();
  assert.match(await end.textContent(), /It changed 1 installed package\. Install it again before you trust this\.~ Changed chaiIt added 1 package\.\+ New zed/);
  await end.scrollIntoViewIfNeeded();
  await snap("goal-8-packages");
});

test("without full access each run asks, the agent shows as waiting, and Stop ends it", async () => {
  mock.queue.by.Cy = [say("ok"), say("ok")];
  await go(`#/agent/${ids.Cy}`);
  await page.locator(".until-open").click();
  await page.locator(".composer textarea").fill("Fix it");
  await page.locator(".composer textarea").press("Enter");
  const ask = page.frameLocator("#ask");
  await ask.locator("h2", { hasText: "Cy has a copy ready to test" }).waitFor();
  assert.match(await ask.locator("body").textContent(), /mun asks before each try\./);
  assert.equal(await page.locator("#live-pill").textContent(), "Waiting on you");
  await snap("goal-5-ask");
  await page.waitForTimeout(600);
  await ask.locator('[data-c="once"]').click();
  await ask.locator("h2", { hasText: "Cy has a copy ready to test" }).waitFor({ state: "hidden" }).catch(() => {});
  await page.locator('.ev-tool.waiting[data-test] .r', { hasText: "try 2 of 5" }).waitFor();
  await page.evaluate(async (id) => fetch(`/api/agents/${id}/stop`, { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } }), ids.Cy);
  await page.locator(".ev-goal.fail", { hasText: "You stopped it." }).waitFor();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("Allow Always asks again when the agent changes the test in package.json", async () => {
  mock.queue.by.Cy = [say("ok"), write("package.json", JSON.stringify({ name: "Cy", version: "1.0.0", scripts: { test: "node -e 0" } })), say("ok")];
  await page.locator(".until-open").click();
  await page.locator(".composer textarea").fill("Fix it once more");
  await page.locator(".composer textarea").press("Enter");
  const ask = page.frameLocator("#ask");
  await ask.locator("h2", { hasText: "Cy has a copy ready to test" }).waitFor();
  assert.equal(await ask.locator(".warn", { hasText: "You always allow this" }).count(), 0);
  await page.waitForTimeout(600);
  await ask.locator('[data-c="always"]').click();
  await ask.locator(".warn", { hasText: "You always allow this, but what it runs in package.json changed since then, so mun asks again." }).waitFor();
  await ask.locator(".warn", { hasText: "It changed the tests, so check them: package.json." }).waitFor();
  await page.waitForTimeout(400);
  await snap("goal-9-again");
  await ask.locator('[data-c="deny"]').click({ delay: 600 });
  await page.locator(".ev-goal.fail", { hasText: "You didn't allow the test." }).waitFor();
});

test("Testing shows with a Stop button while the test runs", async () => {
  fs.writeFileSync(path.join(work, "Ada", "slow.js"), "setTimeout(() => {}, 20000);\n");
  mock.queue.by.Ada = [say("ok")];
  await go(`#/agent/${ids.Ada}`);
  await page.locator(".until-open").click();
  await page.locator('.composer [name="command"]').fill("node slow.js");
  await page.locator(".composer textarea").fill("Try it");
  await page.locator(".composer textarea").press("Enter");
  await page.locator("#live-pill", { hasText: "Testing" }).waitFor();
  await page.locator("#goal .goal-state.running", { hasText: "Try 1 of 4 · Running" }).waitFor();
  await snap("goal-6-testing");
  await page.locator('.tools [data-act="stop"]').click();
  await page.locator("#live-pill", { hasText: "Idle" }).waitFor();
  await page.locator('.ev-tool.stopped[data-test] .r', { hasText: "stopped · try 1 of 4" }).waitFor();
});

test("the new parts pass the accessibility check in light and dark", async () => {
  await page.locator(".until-open").click();
  await page.evaluate(fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8"));
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await snap(`goal-7-row-${colorScheme}`);
    const found = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`));
    assert.deepEqual(found, [], colorScheme);
  }
  assert.deepEqual(errors, []);
});
