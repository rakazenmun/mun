import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-rough-"));
const mock = await mockServer();
const errors = [];
let app;
let page;
let ada;
let bo;

fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));

const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);
const go = async (a) => {
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), a.id);
  await page.locator(`[data-agent="${a.id}"]`).first().waitFor();
  await page.locator("#feed", { hasNotText: "Loading" }).waitFor();
};
async function until(check) {
  for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(50)) if (await check()) return;
  throw new Error(`waited too long for ${check}`);
}
const rest = () => until(async () => (await call("GET", "/api/state")).agents.every((a) => a.status === "idle"));
async function say(a, text, ...steps) {
  mock.queue.by[a.name] = steps;
  await call("POST", "/api/chat", { to: a.name, text });
  await until(() => !mock.queue.by[a.name].length);
  await rest();
}
const typed = async (a) => (await call("GET", `/api/agents/${a.id}`)).events.filter((e) => e.type === "msg" && e.dir === "in").map((e) => e.text);

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await page.evaluate(() => (location.hash = "#/tasks"));
  await page.locator(".sub", { hasText: "Add an agent first, then you can give it tasks." }).waitFor();
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator(".composer textarea").fill("hello?");
  await page.locator(".composer textarea").press("Enter");
  await page.locator("#toast", { hasText: "This project has no agents yet." }).waitFor();
  await until(async () => (await page.locator(".composer textarea").inputValue()) === "hello?");
  await page.locator(".composer textarea").fill("");
  ada = await call("POST", "/api/agents", { keyId: "k1", name: "Ada", model: "claude-test", full: true });
  bo = await call("POST", "/api/agents", { keyId: "k1", name: "Bo", model: "claude-test", full: true });
});

test.after(async () => {
  await app?.close();
  mock.server.close();
});

test("a sheet stays with the agent you opened it for", async () => {
  await say(ada, "first for Ada", [{ text: "ok" }]);
  await say(bo, "first for Bo", [{ text: "ok" }]);
  await go(ada);
  await page.locator('#feed [data-act="edit-msg"]').first().click({ force: true });
  await page.locator("#sheet textarea").fill("changed for Ada");
  await go(bo);
  mock.queue.by.Ada = [[{ text: "again" }]];
  await page.locator("#sheet .btn.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await until(() => !mock.queue.by.Ada.length);
  await rest();
  assert.deepEqual(await typed(ada), ["changed for Ada"]);
  assert.deepEqual(await typed(bo), ["first for Bo"]);
});

test("a press and a message while an agent's page is still loading go to that agent", async () => {
  await go(ada);
  let free;
  const held = new Promise((r) => (free = r));
  const slow = (url) => url.pathname === `/api/agents/${bo.id}`;
  await page.route(slow, async (route) => (await held, route.continue()));
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), bo.id);
  await page.locator('[data-act="add-schedule"]').click();
  await page.locator("#sheet", { hasText: "Bo gets this message on a timer" }).waitFor();
  await page.locator('#sheet [data-act="close"]').click();
  mock.queue.by.Bo = [[{ text: "hi" }]];
  await page.locator(".composer textarea").fill("quick one");
  await page.locator(".composer textarea").press("Enter");
  await until(() => !mock.queue.by.Bo.length);
  free();
  await rest();
  assert.equal((await typed(bo)).at(-1), "quick one");
});

test("files that are still coming in stay with their message when you look at another agent", async () => {
  await go(ada);
  await page.evaluate(() => {
    const input = document.querySelector(".composer input[type=file]");
    const d = new DataTransfer();
    for (let i = 0; i < 3; i++) d.items.add(new File(["x".repeat(6e6)], `big ${i}.txt`, { type: "text/plain" }));
    input.files = d.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await go(bo);
  await until(async () => ((await call("GET", "/api/state")).drafts?.[`agent/${ada.id}`]?.files || []).length === 3);
  assert.equal(await page.locator(".composer .tray").innerText(), "");
  await go(ada);
  const tray = await page.locator(".composer .tray").innerText();
  for (let i = 0; i < 3; i++) assert.equal(tray.split(`big ${i}.txt`).length, 2, tray);
  for (let i = 0; i < 3; i++) await page.locator('.composer [data-act="unpaste"]').first().click();
  await page.evaluate(() => {
    const input = document.querySelector(".composer input[type=file]");
    const d = new DataTransfer();
    for (let i = 0; i < 80; i++) d.items.add(new File(["x"], `small ${i}.txt`, { type: "text/plain" }));
    input.files = d.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator(".composer .tray", { hasText: "small 79.txt" }).waitFor();
  assert.ok((await page.locator(".composer .tray").evaluate((el) => el.offsetHeight)) < 200);
  await page.evaluate(() => [...document.querySelectorAll('.composer [data-act="unpaste"]')].forEach(() => document.querySelector('.composer [data-act="unpaste"]').click()));
});

test("a paste too long to send says so and stays by the box", async () => {
  await go(bo);
  await page.evaluate((text) => {
    const el = document.querySelector(".composer textarea");
    const d = new DataTransfer();
    d.setData("text/plain", text);
    el.focus();
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  }, "line of a log\n".repeat(200000));
  const chip = page.locator('.composer [data-act="unpaste"]');
  await chip.waitFor();
  await page.keyboard.press("Enter");
  await page.locator("#toast", { hasText: "That's too long for mun to take at once." }).waitFor();
  await chip.click();
});

test("Arabic starts on the right, in the box too", async () => {
  await say(bo, "مرحبا، كيف حالك؟", [{ text: "مرحبا بالعالم.\n\n- بند أول\n\nEnglish line." }]);
  await go(bo);
  await page.locator("#feed", { hasText: "English line." }).waitFor();
  const side = (text) => page.evaluate((t) => {
    const walk = document.createTreeWalker(document.getElementById("feed"), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      if (!walk.currentNode.data.includes(t)) continue;
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      const a = range.getBoundingClientRect();
      const b = walk.currentNode.parentElement.getBoundingClientRect();
      return Math.round(b.right - a.right) < Math.round(a.left - b.left) ? "right" : "left";
    }
  }, text);
  assert.equal(await side("مرحبا بالعالم"), "right");
  assert.equal(await side("English line"), "left");
  const dot = await page.locator("#feed .md ul").last().evaluate((el) => getComputedStyle(el).direction);
  assert.equal(dot, "rtl");
  const box = page.locator(".composer textarea");
  assert.equal(await box.evaluate((el) => getComputedStyle(el).unicodeBidi), "plaintext");
});

test("the start of a long job is one button away", async () => {
  const steps = Array.from({ length: 35 }, (_, k) => Array.from({ length: 20 }, (_, i) => ({ tool: "write_file", input: { path: `f${k}-${i}.txt`, content: "a\n" } })));
  await say(ada, "a long job", ...steps, [{ text: "all done" }]);
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator("#room").waitFor();
  await go(ada);
  const more = page.locator('[data-act="older-feed"]');
  await more.waitFor();
  assert.ok(!(await page.locator("#feed").innerText()).includes("changed for Ada"));
  await more.click();
  await page.locator("#feed", { hasText: "changed for Ada" }).waitFor();
  await more.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});
