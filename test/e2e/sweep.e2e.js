import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-sweep-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const toasts = [];
let app;
let page;
let ada;

const risky = /delete|remove|clear|quit|sign out|uninstall|rewind|roll ?back|undo|stop all|reset|download|sign in|connect|export|copy|share|gif/i;
const controls = 'main button:visible, main [data-act]:visible, main a[href^="#/"]:visible, main summary:visible';

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => {
    const s = document.getElementById("sheet");
    if (!s.hidden) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    location.hash = h;
  }, hash);
  await page.waitForTimeout(250);
}

async function sweep(hash) {
  await go(hash);
  const n = await page.locator(controls).count();
  for (let i = 0; i < n; i++) {
    await go(hash);
    const all = page.locator(controls);
    if (i >= (await all.count())) break;
    const el = all.nth(i);
    const what = await el.evaluate((e) => `${e.dataset.act || ""} ${e.innerText || e.title || ""} ${e.target || ""}`).catch(() => "");
    if (risky.test(what) || /_blank/.test(what) || (await el.isDisabled().catch(() => true))) continue;
    await el.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
}

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  await app.evaluate(({ dialog, shell }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => ({ canceled: true });
    shell.openExternal = async () => {};
    // a real file manager outlives the app and keeps this run from ending
    shell.showItemInFolder = () => {};
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(() => {
    const t = document.getElementById("toast");
    window.seen = [];
    new MutationObserver(() => !t.hidden && window.seen.push(t.textContent)).observe(t, { attributes: true, childList: true });
  });
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("every page and its buttons work on a fresh install", async () => {
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.locator('select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  await quick.locator("button.blue").click();
  await page.waitForURL(/#\/agent\/\w+$/);
  ada = page.url().split("/").at(-1);
  await page.locator(".composer textarea").fill("hello");
  await page.locator(".composer .send").click();
  await page.locator("main", { hasText: "Test reply" }).waitFor();
  const plugins = await page.evaluate(() => [...document.querySelectorAll('a[href^="#/p/"]')].map((a) => a.getAttribute("href")));
  const pages = ["#/agents", "#/projects", "#/dashboard", "#/chat", "#/debate", "#/race", "#/scores", "#/tasks", "#/keys", "#/local", "#/router", "#/plugins", "#/settings", "#/boxlog", `#/agent/${ada}`, `#/agent/${ada}/changes`, `#/agent/${ada}/replay`, `#/agent/${ada}/log`, ...plugins];
  for (const p of pages) await sweep(p);
  toasts.push(...(await page.evaluate(() => window.seen)));
  assert.deepEqual(toasts.filter((t) => /cannot|undefined|null|not a function|TypeError/i.test(t)), []);
});

test("leaving the replay page before it loads shows no error", async () => {
  await page.evaluate(() => (window.seen = []));
  for (let i = 0; i < 5; i++) {
    await page.evaluate((id) => (location.hash = `#/agent/${id}/replay`), ada);
    await page.evaluate(() => (location.hash = "#/agents"));
  }
  await page.waitForTimeout(1000);
  assert.deepEqual(await page.evaluate(() => window.seen), []);
});

test("the sidebar stays at the smallest window size", async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  await page.waitForTimeout(500);
  await go("#/agents");
  assert.equal(await page.locator("aside.side").isVisible(), true);
  await snap("sweep-smallest-window");
});

test("a small window keeps the newest message in view above the agent's side panel", async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  await page.waitForFunction(() => innerWidth <= 900);
  await go(`#/agent/${ada}`);
  for (const say of ["one", "two", "three", "four", "five", "six"]) {
    const before = await page.locator("#feed .ev-msg").count();
    await page.locator(".composer textarea").fill(say);
    await page.locator(".composer .send").click();
    await page.waitForFunction((n) => document.querySelectorAll("#feed .ev-msg").length >= n + 2, before);
  }
  await page.waitForTimeout(200);
  const at = await page.evaluate(() => ({
    msg: [...document.querySelectorAll("#feed > *")].at(-1).getBoundingClientRect().bottom,
    head: document.querySelector(".head.sticky").getBoundingClientRect().bottom,
    box: document.querySelector(".composer form").getBoundingClientRect().top,
    panel: document.querySelector(".panel").getBoundingClientRect().top,
  }));
  assert.ok(at.panel >= at.msg, JSON.stringify(at));
  assert.ok(at.msg > at.head && at.msg <= at.box, JSON.stringify(at));
});

test("a small window follows the side that is thinking in a debate", async () => {
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const { keyId, model } = (await (await fetch("/api/state", { headers })).json()).agents[0];
    await fetch("/api/agents", { method: "POST", headers, body: JSON.stringify({ keyId, model, name: "Bo" }) });
  });
  await go("#/debate");
  await page.evaluate(() => {
    const m = document.querySelector("main");
    window.gaps = [];
    new MutationObserver(() => {
      if (m.querySelector(".live-steps details") && m.scrollHeight > m.clientHeight) window.gaps.push(m.scrollHeight - m.scrollTop - m.clientHeight);
    }).observe(m, { childList: true, subtree: true, characterData: true });
  });
  const form = page.locator('form[data-form="debate"]');
  await form.locator('[name="question"]').fill("Tabs or spaces?");
  await form.locator("button.blue").click();
  await page.locator("#talk", { hasText: "Debate over" }).waitFor({ timeout: 30000 });
  const gaps = await page.evaluate(() => window.gaps);
  assert.ok(gaps.length > 5, `only ${gaps.length} looks`);
  assert.ok(Math.max(...gaps) < 4, `the page fell ${Math.max(...gaps)}px behind`);
});

test("the chat's Search box isn't squeezed in a narrow window", async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(300, 400);
    win.setSize(420, 700);
  });
  await page.waitForFunction(() => innerWidth < 700);
  await go("#/chat");
  const { width } = await page.locator(".tools .search").boundingBox();
  assert.ok(width >= 190, `Search is ${width} px wide`);
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
