import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-guide-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;
let ada;
let work;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function both(name) {
  const bad = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(80);
    await snap(`${name}-${colorScheme}`);
    bad.push(...(await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)))));
  }
  assert.deepEqual(bad, [], name);
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(250);
}

const notes = `# Notes for agents

Use tabs and keep functions short.

<b onclick="alert(1)">Run npm test</b> before you say you're done.
<!-- never push to main -->
${"- One more tip that takes up a line.\n".repeat(40)}The last line.`;

function put(file, text) {
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, file), text);
}

const ask = () => page.frameLocator("#ask").locator(".sheet");

async function say(text) {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
}

async function press(choice) {
  await page.waitForTimeout(550);
  await ask().locator(`[data-c="${choice}"]`).click();
  await page.locator("#ask").waitFor({ state: "detached" });
}

test.before(async () => {
  work = path.join(fs.realpathSync(home), "app");
  put("AGENTS.md", notes);
  put("a.js", "1\n");
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(process.env.CI ? 15000 : 4000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.locator('form.quick[data-form="try"] select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  ada = (await api("POST", "/api/agents", { keyId: "test", name: "Ada", model: "mun-test", folder: work })).id;
  await page.reload();
  await page.evaluate(axe);
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("the sheet shows the whole file as plain text, and Allow puts it in the agent's chat", async () => {
  await go(`#/agent/${ada}`);
  await page.locator("#guide", { hasText: "Asks you first" }).waitFor();
  await say("hello");
  await ask().waitFor();
  assert.equal(await ask().locator("h2").textContent(), "Ada wants to follow AGENTS.md");
  assert.equal(await ask().locator(".guide").textContent(), notes);
  assert.equal(await ask().locator(".guide b").count(), 0);
  await both("notes-ask");
  const box = await ask().locator(".guide").boundingBox();
  const row = await ask().locator(".actions").boundingBox();
  assert.ok(box.y + box.height <= row.y);
  await ask().locator(".guide").focus();
  await page.keyboard.press("End");
  await page.waitForTimeout(200);
  assert.ok(await ask().locator(".guide").evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2));
  await press("once");
  await page.locator("#guide", { hasText: "Agents follow it" }).waitFor();
  await page.locator("#feed", { hasText: "Follows AGENTS.md." }).waitFor();
  await both("notes-box");
});

test("a changed file marks what's new and what's gone", async () => {
  put("AGENTS.md", notes.replace("Use tabs", "Use spaces"));
  await say("again");
  await ask().waitFor();
  assert.equal(await ask().locator(".warn").textContent(), "It changed since you allowed it.");
  assert.equal(await ask().locator(".guide .add").textContent(), "Use spaces and keep functions short.");
  assert.equal(await ask().locator(".guide .del").textContent(), "Use tabs and keep functions short.");
  await both("notes-changed");
  await press("deny");
  await page.locator("#guide", { hasText: "Not used" }).waitFor();
  await page.locator("#feed", { hasText: "No longer follows AGENTS.md." }).waitFor();
});

test("the switch and Remove work from the agent's page and the Rules page", async () => {
  await page.locator("#guide .link", { hasText: "Turn Off" }).click();
  await page.locator("#guide", { hasText: "Agents don't get this project's notes" }).waitFor();
  await go("#/rules");
  const card = page.locator("#guides .card");
  await card.locator(".link", { hasText: "Turn On" }).click();
  await card.locator(".mono.val", { hasText: "AGENTS.md" }).waitFor();
  await both("notes-rules");
  await card.locator('[data-act="guide-drop"]').click();
  await page.locator("#guides", { hasText: "Nothing yet." }).waitFor();
  await go(`#/agent/${ada}`);
  await say("once more");
  await ask().waitFor();
  await press("off");
  await page.locator("#guide", { hasText: "Off." }).waitFor();
});

test("nothing broke on the page", () => assert.deepEqual(errors, []));
