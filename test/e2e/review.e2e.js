import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-review-"));
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-review-work-")));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let id;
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
const found = (...problems) => [{ text: JSON.stringify({ notes: "", problems }) }];
const bad = "export function lastPage(items, size) {\n  return Math.floor(items / size);\n}\n";
const good = bad.replace("floor", "ceil");
const wrong = { file: "pages.js", line: "return Math.floor(items / size);", why: "With 11 items and 5 on a page this gives 2, so the last item is never shown." };

test.before(async () => {
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  id = await page.evaluate(async (folder) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const key = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-review-e2e-112233" });
    return (await post("/api/agents", { keyId: key.id, model: "claude-test", name: "Ada", role: "Writes the shop's code.", full: true, folder })).id;
  }, path.join(work, "shop"));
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

test("you pick who checks an agent in its settings", async () => {
  await go(`#/agent/${id}`);
  await page.locator('[data-act="edit-agent"]').first().click();
  const by = page.locator(".sheet .check-by");
  await by.scrollIntoViewIfNeeded();
  assert.equal(await by.locator('[name="checkKey"]').inputValue(), "");
  assert.equal(await by.locator('[name="checkModel"]').isVisible(), false);
  await by.locator('[name="checkKey"]').selectOption({ label: "mine · Anthropic" });
  const model = by.locator('[name="checkModel"]');
  await page.locator('#check-models option[value="claude-test"]').waitFor({ state: "attached" });
  await model.fill("claude-test");
  assert.equal(await by.locator('[name="checkRounds"]').inputValue(), "2");
  assert.match(await page.locator(".sheet .extra .set").textContent(), /Checked/);
  await snap("review-1-settings");
  await page.locator(".sheet .btn.blue").click();
  await page.locator(".sheet").waitFor({ state: "detached" }).catch(() => {});

  await page.locator('[data-act="edit-agent"]').first().click();
  assert.equal(await model.inputValue(), "claude-test");
  assert.equal(await by.locator('[name="checkModel"]').isVisible(), true);
  await page.locator('.sheet [data-act="close"]').click();
});

test("a problem goes back to the agent before the job is done", async () => {
  mock.queue.by.Ada = [write("pages.js", bad), say("`lastPage` is in pages.js."), write("pages.js", good), say("1. Fixed: it rounds up now, so a half full page counts.")];
  mock.queue.anthropic = [Object.assign(found(wrong), { pace: 150 }), found()];
  await page.locator(".composer textarea").fill("Write lastPage(items, size) in pages.js. It gives the number of the last page.");
  await page.locator(".composer textarea").press("Enter");
  await page.locator("#live-pill", { hasText: "Being checked" }).waitFor();
  await page.locator("#goal", { hasText: "Round 1 of 2 · Reading the change" }).waitFor();
  await page.locator('.ev-tool.failed[data-test] .r', { hasText: "1 problem · round 1 of 2" }).waitFor();
  await page.locator('.ev-tool.done[data-test] .r', { hasText: "no problems · round 2 of 2" }).waitFor();
  await page.locator(".ev-goal.pass", { hasText: "claude-test found no more problems." }).waitFor();
  assert.equal(await page.locator("#goal h3").textContent(), "Check");
  assert.equal(await page.locator("#goal .goal-state").textContent(), "No problems found");
  assert.equal(await page.locator("#live-pill").textContent(), "Idle");
  await page.locator(".ev-tool.failed[data-test] summary").click();
  assert.match(await page.locator(".ev-tool.failed[data-test] pre").textContent(), /pages\.js:2\n {2}return Math\.floor[\s\S]*never shown/);
  await snap("review-2-fixed");
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("review-2-fixed-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.locator('[data-act="calls"]').click();
  await page.locator(".calls .call").first().waitFor();
  assert.equal(await page.locator(".calls .call", { hasText: "Check ·" }).count(), 2);
  await page.locator('.sheet [data-act="close"]').click();
});

test("what's left after the last round stays in view with the agent's answer", async () => {
  mock.queue.by.Ada = [write("pages.js", bad), say("Done."), say("1. Not changed: you asked for whole pages only")];
  mock.queue.anthropic = [found(wrong), found(wrong)];
  await page.locator(".composer textarea").fill("Count only whole pages in lastPage.");
  await page.locator(".composer textarea").press("Enter");
  const end = page.locator(".ev-goal.fail");
  await end.waitFor();
  assert.match(await end.textContent(), /claude-test still sees 1 problem after 2 rounds\..*pages\.js:2.*Math\.floor.*never shown\..*Not changed: you asked for whole pages only/);
  assert.match(await page.locator("#goal .goal-state").textContent(), /^claude-test still sees 1 problem/);
  await end.scrollIntoViewIfNeeded();
  await snap("review-3-left");
  mock.queue.anthropic = [found()];
  await end.locator(".again").click();
  await page.locator(".ev-goal.pass").nth(1).waitFor();
});

test("no errors on the page", () => assert.deepEqual(errors, []));
