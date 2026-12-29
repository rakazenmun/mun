import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-press-"));
let app;
let page;
let ada;

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);
const role = () => call("PATCH", `/api/agents/${ada}`, { role: `helper ${Date.now()}` });

async function slowly(el) {
  await el.hover();
  await page.mouse.down();
  await role();
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForLoadState("domcontentloaded");
  ada = (await call("POST", "/api/agents", { name: "Ada", keyId: "test", model: "mun-test" })).id;
  await call("POST", "/api/agents", { name: "Bo", keyId: "test", model: "mun-test" });
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a press still counts when an agent's news comes in the middle of it", async () => {
  await go("#/agents");
  await page.locator('#main [data-act="add-agent"]').first().waitFor();
  await slowly(page.locator('#main [data-act="add-agent"]').first());
  await page.locator('form[data-form="agent"]').waitFor();
  await page.keyboard.press("Escape");
  await page.locator('form[data-form="agent"]').waitFor({ state: "detached" });
  await slowly(page.locator(".side-agents a", { hasText: "Bo" }));
  await page.locator(".head h1", { hasText: "Bo" }).waitFor();
});

test("a second press right after the first one counts too", async () => {
  await go("#/agents");
  await page.locator(".side-agents a", { hasText: "Bo" }).waitFor();
  await page.evaluate(() => {
    window.press = (kind) => document.body.dispatchEvent(new PointerEvent(kind, { bubbles: true }));
    window.link = [...document.querySelectorAll(".side-agents a")].find((a) => a.textContent.includes("Bo"));
    window.press("pointerdown");
  });
  await role();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(async () => (window.press("pointerdown"), await new Promise((r) => setTimeout(r, 200)), window.link.isConnected)), true);
  await page.evaluate(() => window.press("pointerup"));
  await page.waitForFunction(() => !window.link.isConnected);
});

test("a project you make is the one you're in, also when you press again right away", async () => {
  await go("#/projects");
  await page.locator('[data-act="add-project"]').first().click();
  await page.locator('#sheet [name="name"]').fill("Shop");
  await page.evaluate(() => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    document.querySelector('form[data-form="project"]').requestSubmit();
  });
  await page.locator(".head .sub", { hasText: "0 agents in Shop" }).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.locator(".head .sub", { hasText: "0 agents in Shop" }).count(), 1);
});

test("news still comes in while the mouse stays down", async () => {
  await go("#/agents");
  await page.locator(".head h1", { hasText: "Agents" }).waitFor();
  await page.mouse.move(700, 600);
  await page.mouse.down();
  await call("POST", "/api/agents", { name: "Cy", keyId: "test", model: "mun-test" });
  await page.locator(".side-agents a", { hasText: "Cy" }).waitFor();
  await page.mouse.up();
});

test("what you picked in a form stays when an agent does something", async () => {
  await go("#/router");
  const key = page.locator('form[data-form="router"] select[name="keyId"]');
  await key.selectOption({ index: 1 });
  const was = await key.inputValue();
  assert.ok(was);
  await role();
  await page.waitForTimeout(300);
  assert.equal(await key.inputValue(), was);
  await go("#/local");
  const cap = page.locator('form[data-form="cap"] input[name="cap"]');
  await cap.fill("7");
  await role();
  await page.waitForTimeout(300);
  assert.equal(await cap.inputValue(), "7");
});
