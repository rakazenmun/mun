import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

process.env.MUN_CLAUDE_BIN = "";
process.env.MUN_CODEX_BIN = "";
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-stuck-"));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
mock.queue.tags = [];
mock.queue.pullWait = true;
const errors = [];
let app;
let page;

const says = { bad: [401, "authentication_error", "invalid x-api-key"], shut: [403, "permission_error", "This key can't list models"], poor: [400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."] };
const gate = http.createServer((req, res) => {
  const key = `${req.headers["x-api-key"] || ""}${req.headers.authorization || ""}`;
  const hit = Object.keys(says).find((w) => key.includes(w) && (w !== "poor" || req.url.startsWith("/v1/messages")));
  if (!hit) return req.pipe(http.request(mock.url + req.url, { method: req.method, headers: req.headers }, (r) => (res.writeHead(r.statusCode, r.headers), r.pipe(res))));
  const [code, type, message] = says[hit];
  res.writeHead(code, { "content-type": "application/json", "x-should-retry": "false" }).end(JSON.stringify({ type: "error", error: { type, message } }));
});
await new Promise((go) => gate.listen(0, "127.0.0.1", go));

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `stuck-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function audit(where) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

const top = async (loc) => (await loc.boundingBox()).y;
const sheet = () => page.locator("#sheet");
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const cards = () => page.locator(".card[data-agent]");

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: `http://127.0.0.1:${gate.address().port}`, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("form.quick").waitFor();
  await page.evaluate(axe);
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  gate.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a refused key on the first page says so right under the key box", async () => {
  const quick = page.locator("form.quick");
  await quick.locator('[name="secret"]').fill("sk-ant-bad-0123456789");
  await quick.locator("button.blue").click();
  const err = quick.locator(".err", { hasText: "didn't accept this API key" });
  await err.waitFor();
  assert.ok((await top(err)) < (await top(quick.locator('[data-act="chatgpt"]'))));
  assert.equal(await quick.locator('[name="secret"]').inputValue(), "sk-ant-bad-0123456789");
  await snap("1-refused");
  await audit("refused key");
});

test("New Agent with no key is ready to get a free model", async () => {
  await page.locator('.head [data-act="add-agent"]').click();
  await sheet().locator("#model-need", { hasText: "Qwen Small isn't downloaded yet. Create Agent downloads it first, about 3.3 GB." }).waitFor();
  assert.equal(await sheet().locator('[name="model"]').inputValue(), "qwen3.5:4b");
  await snap("2-new-agent");
  await audit("new agent");
  await sheet().locator('[data-act="see-models"]').click();
  await page.locator("h1", { hasText: "Local Models" }).waitFor();
  assert.equal(await sheet().isVisible(), false);
});

test("a key pasted as the model is used as the key", async () => {
  await go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  await sheet().locator('[name="name"]').fill("Jo");
  await sheet().locator('[name="model"]').fill("sk-ant-bad-0123456789");
  await sheet().locator("button.blue").click();
  await sheet().locator(".err", { hasText: "didn't accept" }).waitFor();
  assert.equal(await sheet().locator('[name="model"]').inputValue(), "");
  await sheet().locator('[name="model"]').fill("sk-ant-poor-0123456789");
  await sheet().locator("button.blue").click();
  await page.locator("main h1", { hasText: "Jo" }).waitFor();
  assert.match(await page.locator(".head .sub").innerText(), /^claude-test · Anthropic$/);
  assert.doesNotMatch(await page.locator("body").innerText(), /sk-ant/);
});

test("no credit offers a free model, the billing page and another key", async () => {
  await page.locator(".composer textarea").fill("Make my website");
  await page.locator(".composer .send").click();
  const err = page.locator("#feed > .ev-error:last-child");
  await err.locator('[data-act="free"]').waitFor();
  assert.deepEqual(await err.locator(".retry:visible").allInnerTexts(), ["Retry", "Use a Free Model", "Add Credit", "Add API Key"]);
  assert.match(await err.locator("a").getAttribute("href"), /billing/);
  await snap("3-no-credit");
  await audit("no credit");
  await go("#/chat");
  await page.locator('#room [data-act="free"]').waitFor();
  await snap("4-chat");
  await audit("chat");
});

test("the free way in stays on the agents page while nothing has worked", async () => {
  await go("#/agents");
  await cards().first().waitFor();
  await page.locator('.quick [data-act="demo"]').waitFor();
  await snap("5-agents");
  await audit("agents");
});

test("Use a Free Model downloads it and does the same message", async () => {
  await cards().first().click();
  await page.locator('#feed [data-act="free"]').click();
  await sheet().locator("h2", { hasText: "Use a Free Model" }).waitFor();
  await snap("6-free");
  await audit("free sheet");
  mock.queue.ollama.push([{ text: "Here is your website." }]);
  const moved = page.waitForResponse((r) => r.url().endsWith("/switch"));
  await sheet().locator("button.blue").click();
  await page.locator("#getting .demo-wait", { hasText: "Jo starts when it's done." }).waitFor();
  assert.match(await page.locator(".head .sub").innerText(), /qwen3.5:4b/);
  assert.equal(await page.locator("#getting .meter").evaluate((x) => x.getBoundingClientRect().height), 6);
  await snap("7-getting");
  await audit("getting a model");
  while (!mock.queue.release) await page.waitForTimeout(50);
  mock.queue.release();
  await page.locator("#feed", { hasText: "Here is your website." }).waitFor();
  assert.equal(await page.locator("#getting .demo-wait").count(), 0);
  assert.equal(await page.locator("#feed .ev-msg.mine").count(), 1);
  // the page goes to the agent once the switch is done
  await moved;
  await go("#/agents");
  await cards().first().waitFor();
  assert.equal(await page.locator('[data-act="demo"]').count(), 0);
});

test("Add Key keeps the sheet open when the company says no", async () => {
  await go("#/keys");
  await page.locator('.head [data-act="add-key"]').click();
  await sheet().locator('[name="label"]').fill("Work");
  await sheet().locator('[name="secret"]').fill("sk-ant-bad-0123456789");
  await sheet().locator("button.blue").click();
  await sheet().locator(".err", { hasText: "Anthropic didn't accept this API key." }).waitFor();
  assert.equal(await sheet().locator('[name="secret"]').inputValue(), "sk-ant-bad-0123456789");
  await snap("8-add-key");
  await audit("add key");
  await sheet().locator('[name="secret"]').fill("sk-ant-shut-0123456789");
  await sheet().locator("button.blue").click();
  await page.locator("h2", { hasText: "Work" }).waitFor();
});

test("New Agent picks the key just added, and its error goes when the key changes", async () => {
  await go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  assert.match(await sheet().locator('[name="keyId"] option:checked').innerText(), /^Work/);
  await sheet().locator(".err", { hasText: "Couldn't load models" }).waitFor();
  await sheet().locator('[name="keyId"]').selectOption("local");
  await page.waitForFunction(() => document.querySelector('#sheet [name="model"]').value === "qwen3.5:4b");
  assert.equal(await sheet().locator(".err").isVisible(), false);
  assert.doesNotMatch(await sheet().locator("#model-need").innerText(), /download/);
  await page.keyboard.press("Escape");
});

test("Local Models shows a press at once and says what's next", async () => {
  mock.queue.release = null;
  await go("#/local");
  const row = (name) => page.locator(".row.model", { hasText: name }).first();
  await row("Ministral").locator('[data-act="pull"]').click();
  await row("Ministral").locator(".pulling").waitFor();
  await snap("9-local");
  await audit("local models");
  while (!mock.queue.release) await page.waitForTimeout(50);
  mock.queue.release();
  await row("Ministral").locator('[data-act="add-agent"]').click();
  assert.equal(await sheet().locator('[name="model"]').inputValue(), "ministral-3:3b");
  assert.equal(await sheet().locator('[name="keyId"]').inputValue(), "local");
  await sheet().locator('[name="name"]').fill("Pix");
  await sheet().locator("button.blue").click();
  await page.locator("main h1", { hasText: "Pix" }).waitFor();
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
