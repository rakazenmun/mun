import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-models-"));
const mock = await mockServer();
mock.queue.tags = ["qwen3.5:4b", "granite4:3b", "llava:7b", "mine:70b"];
mock.queue.sizes = { "qwen3.5:4b": 3.4e9, "granite4:3b": 2.1e9, "llava:7b": 4.7e9, "mine:70b": 40e9 };
mock.queue.caps["llava:7b"] = ["completion", "vision"];
const errors = [];
let app;
let page;

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PULL_QUIET_MS: "400", MUN_COMPUTER: JSON.stringify({ memory: 16 * 2 ** 30, chip: "Apple M3", shared: true, card: null, disk: 120e9 }) } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await page.evaluate(axe);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

async function audit(where) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const row = (tag) => page.locator(".row.model").filter({ has: page.locator(`[value="${tag}"], b:text-is("${tag}"), .mono:text-is("${tag}")`) });
const state = () => page.evaluate(async () => (await (await import("/state.js")).api("GET", "/api/state")));

test("Local Models says what this computer has and what fits it", async () => {
  await go("#/local");
  await page.locator("#computer", { hasText: "This computer: 16 GB of memory, Apple M3, 120 GB of disk free." }).waitFor();
  await page.locator(".sub-head", { hasText: "Best for this computer" }).waitFor();
  assert.match(await row("qwen3.5:4b").innerText(), /3\.4 GB on disk, about [\d.]+ GB of memory · Got \d+% right in tests on \w+ \d+ with mun \d/);
  assert.match(await row("llava:7b").innerText(), /Not tried\s+It wasn't made to use tools, so expect mistakes with files and commands\./);
  assert.match(await row("mine:70b").innerText(), /Needs about [\d.]+ GB of memory\. This computer has about 10\.7 GB for a model with your other programs open\./);
  await audit("local models");
});

test("on a phone nothing runs off the side", async () => {
  await page.setViewportSize?.({ width: 390, height: 800 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(500, 800));
  await page.waitForTimeout(200);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 900));
});

test("a model that failed coding is kept from it, and the message leads to Developer Mode", async () => {
  await page.evaluate(async () => {
    const { api } = await import("/state.js");
    const a = await api("POST", "/api/agents", { keyId: "local", name: "Coder", model: "granite4:3b" });
    await api("POST", "/api/chat", { to: "Coder", text: "Fix the bug in cart.js" });
    location.hash = `#/agent/${a.id}`;
  });
  const err = page.locator(".ev-error", { hasText: "Granite gets coding wrong too often, so mun won't use it here." });
  await err.waitFor();
  assert.match(await err.innerText(), /Pick another model, or turn on Developer Mode in Settings\./);
  assert.ok(await err.locator("button", { hasText: /^Use / }).count());
  await audit("blocked");
  await err.locator("button", { hasText: "Open Settings" }).click();
  await page.locator("[data-developer]").waitFor();
});

test("Developer Mode warns first and is off until you say yes", async () => {
  const box = page.locator("[data-developer]");
  await box.click();
  const sheet = page.locator("#sheet");
  await sheet.locator("h2", { hasText: "Turn on Developer Mode?" }).waitFor();
  assert.match(await sheet.innerText(), /These models got jobs wrong when we tested them\. They can break your code, or say they're done when they aren't\. Check what they change\./);
  await audit("warning");
  await sheet.locator("button", { hasText: "Cancel" }).click();
  await sheet.locator("h2").waitFor({ state: "hidden" });
  assert.equal(await box.isChecked(), false);
  assert.ok(!(await state()).settings.developer);
  await box.click();
  await sheet.locator("button", { hasText: "Turn On" }).click();
  await page.locator("[data-developer]:checked").waitFor();
  assert.equal((await state()).settings.developer, true);
  await page.locator("[data-developer]").click();
  await page.waitForFunction(async () => !(await (await import("/state.js")).api("GET", "/api/state")).settings.developer);
});

test("a new agent on a held back model says what it's kept from", async () => {
  await go("#/local");
  await row("granite4:3b").locator('[data-act="add-agent"]').click();
  await page.locator("#model-need", { hasText: /mun won't use it for .*coding/ }).waitFor();
  assert.equal(await page.locator('#sheet [name="think"]').inputValue(), "off");
  await page.locator('#sheet summary').first().click();
  await page.locator('#sheet [name="think"]').selectOption("high");
  await page.locator('#sheet [name="role"]').fill("x");
  assert.equal(await page.locator('#sheet [name="think"]').inputValue(), "high");
  await page.keyboard.press("Escape");
});

test("a download that fails says why on its row, and one that stands still says that", async () => {
  await go("#/local");
  mock.queue.pullFail = "write /blobs/sha256-aa-partial: no space left on device";
  await row("ministral-3:3b").locator('[data-act="pull"]').click();
  await row("ministral-3:3b").locator(".bad", { hasText: "Your disk is full, so ministral-3:3b couldn't download. Free up some space, then try again." }).waitFor();
  mock.queue.pullFail = "";
  mock.queue.pullWait = true;
  await row("ministral-3:3b").locator('[data-act="pull"]').click();
  await row("ministral-3:3b").locator(".pulling", { hasText: "Can't reach the download. Trying again…" }).waitFor();
  const asked = mock.seen.length;
  await page.waitForTimeout(300);
  assert.ok(mock.seen.length - asked < 5, "a download doesn't ask for the whole list again and again");
  await page.reload();
  await page.evaluate(axe);
  await row("ministral-3:3b").locator(".pulling").waitFor();
  await audit("downloads");
  mock.queue.release();
  await row("ministral-3:3b").locator("text=Downloaded").waitFor();
  mock.queue.pullWait = false;
});

test("a budget can be any amount, and the calls for commit text have a name", async () => {
  await page.evaluate(async () => (location.hash = `#/agent/${(await (await import("/state.js")).api("GET", "/api/state")).agents[0].id}`));
  await page.locator('[data-act="edit-agent"]').first().click();
  const cap = page.locator('#sheet [name="cap"]');
  await cap.fill("0.2");
  assert.equal(await cap.evaluate((el) => el.validity.valid), true);
  await page.keyboard.press("Escape");
  await page.locator("#sheet h2").waitFor({ state: "hidden" });
  await page.route("**/calls", (r) => r.fulfill({ json: { calls: [{ at: Date.now(), kind: "words", model: "m", input: 10, output: 2, cost: 0, parts: { chat: 10, reply: 2 }, costs: {} }] } }));
  await page.evaluate(async () => (await import("/sheets/spend.js")).callsSheet((await import("/state.js")).app.agents[0]));
  await page.locator("#sheet .call", { hasText: "Commit text" }).waitFor();
  await page.keyboard.press("Escape");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
