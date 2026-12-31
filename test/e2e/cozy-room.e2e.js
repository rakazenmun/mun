import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-cozy-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async (args) => (await import("/state.js")).api(...args), [method, url, data]);
const guy = (name) => page.locator(`.cozy-guy:has([title="${name}"])`);
const is = (name, pose) => page.locator(`.cozy-guy:has([title="${name}"])[data-pose="${pose}"]`).waitFor({ state: "attached" });
const hears = () => page.evaluate(async () => (await import("/plug.js")).plug.hears.filter((h) => h.plugin === "cozy-room").length);
const say = (to, text) => api("POST", "/api/chat", { to, text });

async function open() {
  await page.evaluate(() => (location.hash = "#/p/cozy-room/room"));
  await page.locator(".cozy-stage > *").first().waitFor();
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("h1").first().waitFor();
  const look = await page.evaluate(async (from) => {
    const { token } = await import("/state.js");
    const res = await fetch("/api/plugins/inspect", { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: JSON.stringify({ from }) });
    return res.json();
  }, path.join(root, "examples", "plugins", "cozy-room"));
  await api("POST", "/api/plugins/install", { stage: look.stage });
  await page.locator('.side a[href="#/p/cozy-room/room"]').waitFor();
});

test.afterEach(async (t) => {
  if (!shots || !page) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `cozy-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an empty room says so", async () => {
  await open();
  await page.locator(".cozy-none").waitFor();
});

test("agents sleep, talk on the couch and wave at the door", async () => {
  for (const name of ["Ada", "Bo"]) await api("POST", "/api/agents", { keyId: "test", name, model: "test", role: "" });
  await is("Ada", "nap");
  await say("Ada", "Tell Bo <b>hi</b>");
  await is("Ada", "couch");
  await is("Bo", "couch");
  await guy("Ada").locator(".cozy-text", { hasText: "<b>hi</b>" }).waitFor();
  assert.equal(await page.locator(".cozy-text *").count(), 0);
  await say("Ada", "Run a command");
  await is("Ada", "door");
  const ask = page.frameLocator("#ask").locator(".sheet");
  await guy("Ada").locator("button").click();
  await ask.waitFor();
  await ask.getByRole("button", { name: "Allow Once" }).click();
  await is("Ada", "desk");
  await is("Ada", "nap");
});

test("the room reads well to a screen reader", async () => {
  await page.evaluate(axe);
  assert.deepEqual((await page.evaluate(() => window.axe.run(".cozy"))).violations.map((v) => v.id), []);
});

test("a click opens the chat and nothing keeps listening", async () => {
  assert(await hears());
  await guy("Bo").locator("button").click();
  await page.locator(".composer").waitFor();
  assert.match(await page.evaluate(() => location.hash), /^#\/agent\//);
  assert.equal(await hears(), 0);
});

test("less motion means no walking", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open();
  await is("Bo", "nap");
  await say("Bo", "Tell Ada hello");
  await is("Bo", "couch");
  assert.equal(await page.locator(".cozy-guy[data-walk]").count(), 0);
  assert.deepEqual(errors, []);
});
