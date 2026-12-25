import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-details-"));
const mock = await mockServer();
const errors = [];
let app;
let page;
let ada;

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("It never came.");
}

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", TZ: "Pacific/Kiritimati" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  ada = (await call("POST", "/api/agents", { name: "Ada", keyId: "test", model: "mun-test" })).id;
  await call("POST", "/api/agents", { name: "Bo", keyId: "test", model: "mun-test" });
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("Enter that picks a word on a Vietnamese or Japanese keyboard doesn't send", async () => {
  await go("#/chat");
  const box = page.locator('form[data-form="post"] textarea');
  await box.fill("xin chào");
  const press = (isComposing) => box.evaluate((el, on) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: on })), isComposing);
  await press(true);
  assert.equal(await box.inputValue(), "xin chào");
  await press(false);
  assert.equal(await box.inputValue(), "");
});

test("a message that couldn't be sent goes back in the box", async () => {
  await go(`#/agent/${ada}`);
  const box = page.locator('form[data-form="say"] textarea');
  await page.route("**/api/chat", (r) => r.abort());
  await box.fill("a long message I don't want to type again");
  await box.press("Enter");
  await page.locator("#toast:not([hidden])").waitFor();
  assert.equal(await box.inputValue(), "a long message I don't want to type again");
  await page.unroute("**/api/chat");
  await box.press("Enter");
  assert.equal(await box.inputValue(), "");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
