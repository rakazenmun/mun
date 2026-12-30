import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-chat-e2e-"));
const mock = await mockServer();
const errors = [];
let app;
let page;

const at = Date.now() - 1e8;
const chat = Array.from({ length: 1990 }, (_, i) => ({ id: `m${i}`, from: i % 2 ? "Ada" : "user", to: i % 2 ? "user" : "Ada", text: `Message ${i} about **the plan** in \`src/file${i}.js\`.`, hop: 0, at: at + i * 1000, room: false, project: "main" }));
Object.assign(chat[4], { to: "everyone", all: true, ask: ["Ada"], text: "Each of you, an old question." });
Object.assign(chat[5], { re: "m4", text: "An old answer in the grid." });
fs.writeFileSync(path.join(home, "chat.json"), JSON.stringify(chat));

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const rows = () => page.locator("#room > .msg");
const older = () => page.locator('#room [data-act="older"]');
const topOf = (text) => page.locator("#room > .msg", { hasText: text }).first().evaluate((el) => el.getBoundingClientRect().top);

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("main h1").first().waitFor();
  const key = await api("POST", "/api/keys", { provider: "anthropic", secret: "sk-ant-first-key-1" });
  await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", full: true });
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a long chat opens at the end on its last 300 messages", async () => {
  const ms = await page.evaluate(async () => {
    const start = performance.now();
    location.hash = "#/chat";
    await new Promise((go) => addEventListener("hashchange", go, { once: true }));
    document.querySelector("#room").offsetHeight;
    return performance.now() - start;
  });
  console.log(`# opened in ${Math.round(ms)} ms`);
  assert.equal(await rows().count(), 300);
  const last = await page.locator("#room > .msg").last().boundingBox();
  assert.ok(last.y > 0 && last.y < (await page.evaluate(() => innerHeight)));
  assert.equal(await page.locator("#room", { hasText: "Message 1689 " }).count(), 0);
});

test("the button adds older messages and the one you were reading stays put", async () => {
  await page.locator("main").evaluate((el) => (el.scrollTop = 0));
  const was = await topOf("Message 1690 ");
  await older().click();
  assert.equal(await rows().count(), 600);
  assert.ok(Math.abs((await topOf("Message 1690 ")) - was) < 3);
  for (let i = 0; i < 5; i++) await older().click();
  assert.equal(await older().count(), 0);
  assert.equal(await rows().count(), 1989);
  assert.ok(await page.locator("#room .cmp", { hasText: "An old answer in the grid." }).count());
});

test("search finds a message from the very start, and many matches keep the button", async () => {
  const search = page.locator('[data-search="chat"]');
  await search.fill("file7.js");
  await page.locator("#room > .msg", { hasText: "Message 7 " }).waitFor();
  assert.equal(await rows().count(), 1);
  await search.fill("the plan");
  assert.equal(await rows().count(), 300);
  await older().click();
  assert.equal(await rows().count(), 600);
  await search.fill("");
  assert.equal(await rows().count(), 300);
});

test("a new message lands at the end, and leaving the page goes back to 300", async () => {
  mock.queue.anthropic.push([{ tool: "send_message", input: { to: "user", text: "Fresh answer." } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "one more" });
  await page.locator("#room > .msg", { hasText: "Fresh answer." }).waitFor();
  assert.equal(await rows().count(), 302);
  await older().click();
  await page.evaluate(() => (location.hash = "#/keys"));
  await page.locator("main h1", { hasText: "API Keys" }).waitFor();
  await page.evaluate(() => (location.hash = "#/chat"));
  await older().waitFor();
  assert.equal(await rows().count(), 300);
  assert.deepEqual(errors, []);
});

test("odd text in a message shows and the window keeps going", async () => {
  mock.queue.anthropic.push([{ tool: "send_message", input: { to: "user", text: `${">".repeat(30000)} deep` } }], [{ tool: "send_message", input: { to: "user", text: "# Title\r\nWindows lines.\r\n" } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "odd one" });
  await page.locator("#room > .msg", { hasText: "deep" }).waitFor();
  await api("POST", "/api/chat", { to: "Ada", text: "next one" });
  await page.locator("#room > .msg h3", { hasText: "Title" }).waitFor();
  await page.locator("#room > .msg p", { hasText: "Windows lines." }).waitFor();
  assert.deepEqual(errors, []);
});

test("what you typed in Chat stays with its project", async () => {
  const box = page.locator(".composer textarea");
  await box.fill("only for this one");
  const move = (method, url, data) => page.evaluate(async (a) => (await import("./state.js")).api(...a), [method, url, data]);
  await move("POST", "/api/projects", { name: "Other" });
  await page.locator(".side", { hasText: "Other" }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await box.inputValue(), "");
  await move("PATCH", "/api/projects/main", { current: true });
  await page.waitForFunction(() => document.querySelector(".composer textarea").value === "only for this one");
  await box.fill("");
});
