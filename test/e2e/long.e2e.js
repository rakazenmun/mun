import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-long-e2e-"));
const mock = await mockServer();
const errors = [];
let app;
let page;
let id;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_REST_MS: "1500" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator('form.quick[data-form="try"]').waitFor();
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "one", secret: "sk-ant-first-key-1" });
  id = (await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", full: true })).id;
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a long thought doesn't freeze the window, and opens whole", async () => {
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await page.locator(".composer textarea").waitFor();
  const text = Array.from({ length: 800 }, (_, i) => `Point ${i}: the \`file${i}.js\` needs a look because **it** broke in src/a/b${i}.js.`).join("\n");
  await page.evaluate(() => {
    let last = performance.now();
    window.worst = 0;
    window.beat = setInterval(() => {
      window.worst = Math.max(window.worst, performance.now() - last);
      last = performance.now();
    }, 10);
  });
  mock.queue.anthropic.push([{ thinking: text, step: 20 }, { tool: "send_message", input: { to: "user", text: "Thought it through." } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "think" });
  await page.locator("#feed .ev-msg", { hasText: "Thought it through." }).waitFor();
  const worst = await page.evaluate(() => (clearInterval(window.beat), window.worst));
  assert.ok(worst < 4000, `froze for ${worst} ms`);
  await page.locator("#feed .ev-think summary").click();
  await page.locator("#feed .ev-think .body", { hasText: "Point 799" }).waitFor();
});

test("an open thought shows its words while they come in", async () => {
  const text = Array.from({ length: 60 }, (_, i) => `word${i} `).join("");
  mock.queue.anthropic.push(Object.assign([{ thinking: text, step: 8 }, { tool: "send_message", input: { to: "user", text: "Second done." } }], { pace: 60 }));
  await api("POST", "/api/chat", { to: "Ada", text: "again" });
  const live = page.locator("#feed .ev-think.live");
  await live.waitFor();
  await page.waitForTimeout(500);
  await live.locator("summary").click();
  await live.locator(".body", { hasText: "word1 " }).waitFor();
  await live.locator(".body", { hasText: "word30 " }).waitFor();
  await page.locator("#feed .ev-msg", { hasText: "Second done." }).waitFor();
});

test("the computer stays awake while an agent works and can sleep after", async () => {
  const awake = () => app.evaluate(({ powerSaveBlocker }) => Array.from({ length: 50 }, (_, i) => i).some((i) => powerSaveBlocker.isStarted(i)));
  const until = async (want) => {
    for (let i = 0; i < 100 && (await awake()) !== want; i++) await page.waitForTimeout(50);
    assert.equal(await awake(), want);
  };
  await until(false);
  const text = Array.from({ length: 40 }, (_, i) => `word${i} `).join("");
  mock.queue.anthropic.push(Object.assign([{ thinking: text, step: 8 }, { tool: "send_message", input: { to: "user", text: "Slept well." } }], { pace: 60 }));
  await api("POST", "/api/chat", { to: "Ada", text: "work for a bit" });
  await until(true);
  await page.locator("#feed .ev-msg", { hasText: "Slept well." }).waitFor();
  assert.equal(await awake(), true);
  await until(false);
});

test("the window comes back by itself after a lost connection and keeps what you typed", async () => {
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator('form[data-form="post"] textarea').fill("half a message");
  await page.locator('form[data-form="post"] select[name="to"]').selectOption("Ada");
  let down = true;
  await page.route("**/api/state", (r) => (down ? r.abort() : r.continue()));
  await app.evaluate(() => {
    for (const h of process._getActiveHandles()) if (h.server && h.remotePort) h.destroy();
  });
  await page.waitForTimeout(5000);
  down = false;
  mock.queue.anthropic.push([{ tool: "send_message", input: { to: "user", text: "Still here." } }]);
  await page.waitForTimeout(3500);
  await api("POST", "/api/chat", { to: "Ada", text: "are you there" });
  await page.locator("#room .msg", { hasText: "Still here." }).waitFor();
  assert.equal(await page.locator("#room .msg", { hasText: "are you there" }).count(), 1);
  assert.equal(await page.locator('form[data-form="post"] textarea').inputValue(), "half a message");
  assert.equal(await page.locator('form[data-form="post"] select[name="to"]').inputValue(), "Ada");
  assert.deepEqual(errors, []);
});

test("opening a page before mun has loaded waits for it", async () => {
  await page.unroute("**/api/state");
  await page.route("**/api/state", async (r) => {
    await new Promise((go) => setTimeout(go, 800));
    await r.continue();
  });
  await page.reload();
  await page.evaluate(() => (location.hash = "#/settings"));
  await page.waitForTimeout(100);
  await page.evaluate(() => (location.hash = "#/keys"));
  await page.locator("main h1", { hasText: "API Keys" }).waitFor();
  assert.deepEqual(errors, []);
});

test("a slow save doesn't close the search you opened after it", async () => {
  await page.unroute("**/api/state");
  await page.locator('main [data-act="add-key"]').first().click();
  const form = page.locator('#sheet form[data-form="key"]');
  await form.locator('input[name="secret"]').fill("sk-ant-second-key-2");
  let saved = false;
  await page.route("**/api/keys", async (r) => {
    await new Promise((go) => setTimeout(go, 800));
    await r.continue();
    saved = true;
  });
  await form.locator("button.blue").click();
  await page.keyboard.press("Control+K");
  await page.locator("#pal-q").fill("Ada");
  await page.locator("#toast", { hasText: "Key added" }).waitFor();
  assert.ok(saved);
  assert.equal(await page.locator("#pal-q").inputValue(), "Ada");
  await page.keyboard.press("Escape");
  await page.locator("#sheet").waitFor({ state: "hidden" });
});
