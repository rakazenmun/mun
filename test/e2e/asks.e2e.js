import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-asks-"));
const names = ["Ada", "Bo"];
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

const ask = () => page.frameLocator("#ask");
const waiting = async () => (await api("GET", "/api/state")).requests;
const tell = (to) => api("POST", "/api/chat", { to, text: "run a command", project: "main" });
const live = () => ask().locator(".actions:not([inert])").waitFor();

async function until(check) {
  for (let i = 0; i < 200; i++) {
    const out = await check();
    if (out) return out;
    await page.waitForTimeout(50);
  }
  throw new Error("timed out");
}

async function open(...who) {
  for (const n of who) {
    const had = (await waiting()).length;
    await tell(n);
    await until(async () => (await waiting()).length > had);
  }
  await live();
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(process.env.CI ? 15000 : 5000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.locator('form.quick[data-form="try"] select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  for (const name of names) await api("POST", "/api/agents", { keyId: "test", name, model: "mun-test" });
  await page.reload();
});

test.afterEach(async () => {
  for (const r of await waiting()) await api("POST", `/api/requests/${r.id}`, { choice: "deny" });
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("the click that brings mun to the front can't answer an ask", async () => {
  await open("Ada");
  await page.evaluate(() => {
    const doc = document.getElementById("ask").contentDocument;
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
    setTimeout(() => {
      document.hasFocus = () => true;
      const b = doc.querySelector('[data-c="once"]').getBoundingClientRect();
      window.spot = [b.x + b.width / 2, b.y + b.height / 2];
      window.dispatchEvent(new Event("focus"));
      window.back = true;
    }, 50);
  });
  await page.waitForFunction(() => window.back);
  const [x, y] = await page.evaluate(() => window.spot);
  await page.mouse.click(x, y);
  await page.waitForTimeout(100);
  assert.equal((await waiting()).length, 1);
  await live();
  await page.mouse.click(x, y);
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("a click from the page behind into the ask still answers it", async () => {
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), (await api("GET", "/api/state")).agents[0].id);
  const box = page.locator(".composer textarea");
  await box.pressSequentially("half a thought");
  await open("Bo");
  assert.equal(await page.evaluate(() => document.activeElement.localName), "textarea");
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
