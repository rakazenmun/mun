import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

process.env.MUN_CLAUDE_BIN = "";
process.env.MUN_CODEX_BIN = "";
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-first-"));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `first-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function audit(where) {
  // colors checked while a sheet still fades in look too pale
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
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
  fs.rmSync(home, { recursive: true, force: true });
});

test("the first page shows three ways to start and how much the free one downloads", async () => {
  const quick = page.locator("form.quick");
  assert.equal(await quick.locator('[name="secret"]').isVisible(), true);
  assert.equal(await quick.locator('[data-act="chatgpt"]').isVisible(), true);
  const arm = process.platform === "win32" && /^ARM/i.test(process.env.PROCESSOR_IDENTIFIER);
  const size = process.platform === "darwin" ? "3.5 GB" : arm ? "3.8 GB" : "5.1 GB";
  assert.match(await quick.locator('.demo:has([data-act="demo"])').innerText(), new RegExp(`downloads about ${size} first`));
  await snap("1-page");
  await audit("first page");
});

test("New Agent with no key can add one and keeps what was typed", async () => {
  await page.locator('.head [data-act="add-agent"]').click();
  const sheet = page.locator("#sheet");
  await sheet.locator('[name="name"]').fill("Sam");
  await sheet.locator('[name="role"]').fill("Writes pages.");
  await sheet.locator(".extra summary").click();
  await sheet.locator('[name="plan"]').check();
  await sheet.locator('[data-act="add-key"]').click();
  await sheet.locator('[data-act="close"]').click();
  assert.equal(await sheet.locator('[name="name"]').inputValue(), "Sam");
  await sheet.locator('[data-act="add-key"]').click();
  await sheet.locator('[name="secret"]').fill("sk-ant-first-key-1");
  await sheet.locator("button.blue").click();
  await sheet.locator('[name="role"]').waitFor();
  assert.equal(await sheet.locator('[name="name"]').inputValue(), "Sam");
  assert.equal(await sheet.locator('[name="role"]').inputValue(), "Writes pages.");
  assert.equal(await sheet.locator('[name="plan"]').isChecked(), true);
  assert.equal(await sheet.locator('[name="keyId"] option:checked').innerText(), "Anthropic");
  assert.equal(await sheet.locator('[name="model"]').inputValue(), "claude-opus-5-5");
  await snap("2-sheet");
  await audit("agent sheet");
  await page.keyboard.press("Escape");
});

test("a team sheet picks up a key added from it", async () => {
  await page.locator("button.team", { hasText: "Dev Team" }).click();
  await page.locator('#sheet [data-act="add-key"]').click();
  await page.locator('#sheet [name="label"]').fill("Work");
  await page.locator('#sheet [name="secret"]').fill("sk-ant-first-key-2");
  await page.locator("#sheet button.blue").click();
  await page.locator("#sheet h2", { hasText: "Dev Team" }).waitFor();
  assert.equal(await page.locator('#sheet [name="keyId"] option:checked').innerText(), "Work · Anthropic");
  assert.ok(await page.locator('#sheet [name="repo"]').isVisible());
  await snap("5-team");
  await page.keyboard.press("Escape");
  await page.locator("button.team", { hasText: "Research Team" }).click();
  await page.locator("#sheet h2", { hasText: "Research Team" }).waitFor();
  assert.equal(await page.locator('#sheet [name="repo"]').count(), 0);
  await page.keyboard.press("Escape");
});

test("New Agent shows six fields, and More options keeps what was set", async () => {
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.locator('.head [data-act="add-agent"]').click();
  const sheet = page.locator("#sheet");
  const shown = () => sheet.locator("form").evaluate((f) => [...f.elements].filter((x) => x.name && x.checkVisibility({ contentVisibilityAuto: true })).map((x) => x.name));
  assert.deepEqual(await shown(), ["task", "repo", "keyId", "name", "model", "role"]);
  const fits = await sheet.locator(".sheet").evaluate((el) => innerHeight < 780 || el.scrollHeight <= el.clientHeight + 1);
  assert.ok(fits, "the short form needs no scrolling");
  const low = await sheet.locator("button.blue").evaluate((b) => b.getBoundingClientRect().bottom <= b.closest(".sheet").getBoundingClientRect().bottom);
  assert.ok(low, "Create Agent is in sight");
  await snap("5-short");
  await audit("short form");

  await sheet.locator('[name="role"]').focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.localName), "summary");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  assert.equal((await shown()).length > 10, true);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.name), "think");
  await snap("6-more");
  await audit("more options");

  await sheet.locator('[name="cap"]').fill("5");
  await sheet.locator('[name="folder"]').fill("~/work");
  await sheet.locator('[name="full"]').check();
  await sheet.locator(".extra summary").click();
  assert.deepEqual(await shown(), ["task", "repo", "keyId", "name", "model", "role"]);
  assert.equal(await sheet.locator(".extra .set").innerText(), "Budget, Folder, Full access");
  await snap("7-closed");
  await audit("closed with things set");
  await sheet.locator(".extra summary").click();
  assert.equal(await sheet.locator('[name="cap"]').inputValue(), "5");
  assert.equal(await sheet.locator('[name="folder"]').inputValue(), "~/work");
  assert.equal(await sheet.locator('[name="full"]').isChecked(), true);

  await sheet.locator('[name="cap"]').fill("0.3");
  await sheet.locator(".extra summary").click();
  await sheet.locator('[name="name"]').fill("Pip");
  await sheet.locator("button.blue").click();
  await sheet.locator(".extra[open]").waitFor();
  await page.waitForFunction(() => document.activeElement.name === "cap");
  await page.keyboard.press("Escape");
});

test("finding a word on the page opens More options", async () => {
  await page.locator('.head [data-act="add-agent"]').click();
  assert.equal(await page.locator("#sheet .extra[open]").count(), 0);
  await app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0].webContents.findInPage("Plan first"));
  await page.locator("#sheet .extra[open]").waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.stopFindInPage("clearSelection"));
  await page.keyboard.press("Escape");
});

test("Edit Agent opens with everything in view", async () => {
  await page.evaluate(async () => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    const call = (method, url, data) => fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) }).then((r) => r.json());
    const { keys } = await call("GET", "/api/state");
    await call("POST", "/api/agents", { keyId: keys.find((k) => k.provider === "anthropic").id, name: "Eve", model: "claude-test", cap: 4 });
  });
  await page.locator(".side-agents a", { hasText: "Eve" }).click();
  await page.locator('[data-act="edit-agent"]').first().click();
  await page.locator("#sheet .extra[open]").waitFor();
  assert.equal(await page.locator('#sheet [name="cap"]').inputValue(), "4");
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    await fetch(`/api/agents/${location.hash.split("/")[2]}`, { method: "DELETE", headers: { "x-mun-token": token } });
    location.hash = "#/agents";
  });
  await page.locator("form.quick").waitFor();
});

test("signing in with ChatGPT from New Agent picks that key", async () => {
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
  });
  await page.locator('.head [data-act="add-agent"]').click();
  await page.locator('#sheet [name="name"]').fill("Kit");
  await page.locator('#sheet [data-act="chatgpt"]').click();
  let url;
  for (let i = 0; !url && i < 100; i++) {
    url = await app.evaluate(() => globalThis.opened[0]);
    await page.waitForTimeout(50);
  }
  const q = new URL(url).searchParams;
  const scope = q.get("scope");
  mock.queue.siwc = { nonce: q.get("nonce"), scope };
  const back = await fetch(`${q.get("redirect_uri")}?code=abc&scope=${encodeURIComponent(scope)}&state=${q.get("state")}&client_id=oaiapp_test`);
  assert.equal(back.status, 200);
  await page.waitForFunction(() => /ChatGPT/.test(document.querySelector('#sheet [name="keyId"]')?.selectedOptions[0].text));
  assert.equal(await page.locator('#sheet [name="name"]').inputValue(), "Kit");
  await page.waitForFunction(() => document.querySelector('#sheet [name="model"]').value === "gpt-6.2-sol");
  await page.keyboard.press("Escape");
});

test("a first idea fills the box, and the page it makes opens in mun", async () => {
  await page.locator('form.quick [name="keyId"]').selectOption({ label: "Anthropic" });
  await page.locator("form.quick button.blue").click();
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  await page.locator(".ideas button").first().waitFor();
  await snap("3-ideas");
  await audit("new agent");
  await page.locator(".ideas button").first().click();
  assert.match(await page.locator(".composer textarea").inputValue(), /todo\.html/);
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "todo.html", content: "<h1>Todo</h1>\n" } }], [{ tool: "send_message", input: { to: "user", text: "Made todo.html." } }]];
  await page.locator(".composer .send").click();
  const file = page.locator('#files [data-path="todo.html"]');
  await file.waitFor();
  assert.equal(await page.locator(".ideas").count(), 0);
  await app.evaluate(({ shell }) => {
    globalThis.shown = [];
    shell.showItemInFolder = (p) => globalThis.shown.push(p);
  });
  await file.click();
  await page.waitForFunction(() => document.querySelector("mun-page")?.state.page === "todo.html" && document.querySelector("mun-page").drawn);
  await page.locator('mun-page [data-pv="close"]').click();
  await page.locator('[data-act="show"]').first().click();
  await page.waitForTimeout(300);
  const shown = await app.evaluate(() => globalThis.shown.map((p) => p.replaceAll("\\", "/")));
  assert.equal(shown.length, 1);
  assert.match(shown[0], /sandboxes\/ada\/todo\.html$/);
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "list.txt", content: "2 onions\n" } }], [{ tool: "send_message", input: { to: "user", text: "Here's the list.", files: ["list.txt"] } }]];
  await page.locator(".composer textarea").fill("And a list");
  await page.locator(".composer .send").click();
  await page.locator('#feed [data-act="open-doc"]').click();
  assert.equal(await page.locator("#sheet pre").innerText(), "2 onions\n");
  await page.keyboard.press("Escape");
  await snap("4-done");
  await audit("after a job");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
