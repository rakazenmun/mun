import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { fakeChats } from "../fake-chats.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-services-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const fake = await fakeChats();
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

async function open(kind) {
  await go("#/keys");
  await page.click('.head [data-act="add-key"]');
  await page.click(`#sheet .seg [data-v="${kind}"]`);
}

async function add(kind, fields) {
  await open(kind);
  for (const [k, v] of Object.entries(fields)) v === true ? await page.check(`#sheet [name="${k}"]`) : await page.fill(`#sheet [name="${k}"]`, v);
  await snap(`services-${kind}`);
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet", { state: "hidden" });
}

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_OPENROUTER_URL: `${fake.url}/openrouter/api/v1` },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("main h1");
});

test.after(async () => {
  await app?.close();
  fake.server.closeAllConnections();
  fake.server.close();
});

test("the key sheet shows only the fields each service needs", async () => {
  await open("openrouter");
  assert.equal(await page.isVisible('#sheet [name="url"]'), false);
  await page.click('#sheet .seg [data-v="lmstudio"]');
  assert.equal(await page.isVisible('#sheet [name="url"]'), true);
  assert.equal(await page.isVisible('#sheet [name="free"]'), false);
  await page.click('#sheet .seg [data-v="custom"]');
  assert.equal(await page.isVisible('#sheet [name="free"]'), true);
  const wide = await page.$$eval("#sheet .seg button", (all) => all.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent));
  assert.deepEqual(wide, []);
  await page.evaluate(axe);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const bad = await page.evaluate(async () => (await window.axe.run("#sheet", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
    assert.deepEqual(bad, [], colorScheme);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.keyboard.press("Escape");
});

test("all three can be added, and models come from the service or get typed", async () => {
  await add("openrouter", { secret: fake.key });
  await add("lmstudio", { url: `${fake.url}/lmstudio/v1` });
  await add("custom", { label: "Mine", url: `${fake.url}/plain/v1`, free: true });
  await snap("services-keys");
  const heads = await page.$$eval("main .group-head", (all) => all.map((h) => h.textContent.replace(/\s+/g, " ")));
  assert.match(heads[0], /OpenRouter .*…fake.*\$0/);
  assert.match(heads[1], /LM Studio .*\/lmstudio\/v1.*Free/);
  assert.match(heads[2], /Mine Custom .*Free/);
  assert.ok(!(await page.content()).includes(fake.key));
  await page.click('.head [data-act="add-key"] >> nth=0');
  await page.keyboard.press("Escape");
  await page.click('main [data-act="add-agent"] >> nth=0');
  await page.waitForFunction(() => document.querySelectorAll("#models option").length === 3);
  await page.selectOption('#sheet [name="keyId"]', { label: "Mine · Custom" });
  await page.waitForFunction(() => document.querySelector('#sheet [name="model"]').placeholder === "Type a model name");
  await page.keyboard.press("Escape");
});

test("the router takes a typed model when the service has no list", async () => {
  await go("#/settings");
  await page.selectOption('form[data-form="router"] [name="keyId"]', { label: "Mine · Custom" });
  await page.waitForSelector('form[data-form="router"] [name="typed"]', { state: "visible" });
  await page.fill('form[data-form="router"] [name="typed"]', "some-model");
  await page.click('form[data-form="router"] .btn');
  await page.waitForFunction(() => /now uses some-model/.test(document.body.textContent));
  await page.waitForFunction(() => document.querySelector('form[data-form="router"] [name="typed"]').value === "some-model");
  await snap("services-router");
});

test("an agent on lm studio answers and shows as free", async () => {
  await go("#/keys");
  await page.click('main [data-act="add-agent"] >> nth=1');
  await page.fill('#sheet [name="name"]', "Local");
  await page.fill('#sheet [name="model"]', "qwen/qwen3.8-27b");
  await page.click("#sheet .actions .btn.blue");
  await page.waitForSelector("#sheet", { state: "hidden" });
  fake.scripts.Local = [[{ think: "They said hi." }, { text: "Hello from LM Studio." }]];
  await page.evaluate(async () => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    await fetch("/api/chat", { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: JSON.stringify({ to: "Local", text: "hi" }) });
  });
  await page.waitForFunction(() => /Hello from LM Studio/.test(document.querySelector("main").textContent) || document.querySelector(".side a[href^='#/agent/']")?.click());
  await page.waitForFunction(() => /Free/.test(document.getElementById("spend")?.textContent || ""));
  await snap("services-agent");
  assert.deepEqual(errors, []);
});
