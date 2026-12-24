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
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-rules-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;
let ada;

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

async function tell(text) {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
  const card = page.locator('.rule-card[data-state="open"]').last();
  await card.waitFor();
  await page.locator("main", { hasText: "It's not a rule until you add it" }).waitFor();
  return card;
}

const on = () => page.evaluate(() => {
  const el = document.activeElement.contentDocument?.activeElement || document.activeElement;
  return { cls: el.className, text: el.textContent.trim().slice(0, 40), tag: el.localName };
});

test.before(async () => {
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
  ada = (await api("POST", "/api/agents", { keyId: "test", name: "Ada", model: "mun-test", role: "Writes code" })).id;
  await api("POST", "/api/agents", { keyId: "test", name: "Bo", model: "mun-test", role: "Tester", full: true });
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

test("a card shows up in the agent's chat and adds the rule with the keyboard", async () => {
  await go(`#/agent/${ada}`);
  const card = await tell("Never touch the main branch");
  assert.equal(await card.locator("input").count(), 0);
  await both("card");
  assert.equal((await api("GET", "/api/rules")).rules.length, 0);
  await card.locator("select").focus();
  await page.keyboard.press("Tab");
  assert.equal((await on()).text, "Don't Add");
  await page.keyboard.press("Tab");
  assert.equal((await on()).text, "Add Rule");
  await page.keyboard.press("Enter");
  await page.locator('.rule-card[data-state="added"]').waitFor();
  assert.match((await on()).cls, /rule-card/);
  await both("added");
  assert.equal((await api("GET", "/api/rules")).rules[0].text, "Touch the main branch");
  await page.locator("#said", { hasText: "Touch the main branch" }).waitFor();
  await page.locator('.rule-card [data-act="said-drop"]').click();
  await page.locator(".rule-card").waitFor({ state: "detached" });
  assert.equal((await api("GET", "/api/rules")).rules.length, 0);
});

test("a tick shows the exact command in the ask frame, and Cancel and Escape add nothing", async () => {
  await go("#/chat");
  await page.locator(".to select").selectOption("Ada");
  await page.locator(".composer textarea").fill("Don't ask me before `npm test`");
  await page.locator(".composer .send").click();
  const card = page.locator('.rule-card[data-state="open"]');
  await card.waitFor();
  assert.equal(await card.locator('[name="open"]').isChecked(), false);
  await card.locator('[name="open"]').check();
  await both("card-tick");
  const theme = await page.addStyleTag({ content: ".rule-open span, .rule-note { opacity: 0 !important; } dd { display: none !important; }" });
  const frame = page.frameLocator("#ask");
  for (const leave of [() => frame.locator('[data-c="no"]').click(), () => page.keyboard.press("Escape")]) {
    await page.waitForTimeout(550);
    await card.locator('[data-add="1"]').click();
    await frame.locator("dd.mono", { hasText: "npm test" }).waitFor();
    await page.waitForTimeout(550);
    await snap("sure");
    await leave();
    await page.locator("#ask").waitFor({ state: "detached" });
    assert.equal((await api("GET", "/api/rules")).rules.length, 0);
  }
  await card.locator('[data-add="1"]').click();
  await page.waitForTimeout(550);
  await frame.locator('[data-c="yes"]').click();
  await page.locator('.rule-card[data-state="added"]').waitFor();
  await theme.evaluate((el) => el.remove());
  const { allowed } = await api("GET", "/api/rules");
  assert.deepEqual(allowed[ada].map((r) => [r.kind, r.target]), [["command", "npm test"]]);
});

test("the Rules page adds, shows and removes rules of every kind", async () => {
  await go("#/rules");
  await page.locator('[data-act="add-rule"]').click();
  const form = page.locator('form[data-form="rule"]');
  await form.locator('[data-v="never"]').click();
  await form.locator('[name="text"]').fill("Push to git");
  await form.locator('[name="kind"]').selectOption("command");
  await form.locator('[name="target"]').fill("git push");
  await page.locator("#rule-note", { hasText: "stops any command with git push in it" }).waitFor();
  await both("sheet");
  await form.locator(".btn.blue").click();
  await page.locator("#said-list", { hasText: "Push to git" }).waitFor();
  await api("POST", "/api/rules", { how: "ask", text: "Delete anything" });
  await api("POST", "/api/rules", { how: "go", text: "Pick names for files", agentId: ada });
  await api("POST", `/api/agents/${ada}/schedules`, { text: "x", repeat: "day", time: "09:00" });
  await page.locator("#said-list", { hasText: "Pick names for files" }).waitFor();
  await page.locator("#allowed", { hasText: "npm test" }).waitFor();
  await both("page");
  await page.setViewportSize({ width: 760, height: 800 });
  const wide = await page.evaluate(() => document.querySelector("main").scrollWidth - document.querySelector("main").clientWidth);
  assert.ok(wide <= 1, `${wide}px too wide`);
  await snap("page-small");
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.locator("#said-list .row", { hasText: "Run" }).count();
  const row = page.locator("#said-list .rule-row", { hasText: "npm test" });
  await row.locator("button").click();
  await row.waitFor({ state: "detached" });
  assert.deepEqual((await api("GET", "/api/rules")).allowed[ada], []);
  await page.locator('#said-list .rule-row [data-act="said-drop"]').first().focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  assert.notEqual((await on()).tag, "body");
});

test("a rule's words are shown as text, and a fast click on a new card does nothing", async () => {
  await go(`#/agent/${ada}`);
  await page.locator(".composer textarea").fill("Never open <img src=x onerror=window.bad=1><button data-act=offer data-add=1>");
  await page.evaluate(() => {
    window.early = 0;
    new MutationObserver(() => {
      const b = [...document.querySelectorAll('.rule-card[data-state="open"] [data-add="1"]')].at(-1);
      if (!b || window.early) return;
      window.early = 1;
      b.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    }).observe(document.getElementById("feed"), { childList: true });
  });
  const before = (await api("GET", "/api/rules")).rules.length;
  await page.locator(".composer .send").click();
  const card = page.locator('.rule-card[data-state="open"]').last();
  await card.locator(".rule-text", { hasText: "<img src=x onerror=window.bad=1>" }).waitFor();
  assert.equal(await card.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.bad), undefined);
  assert.equal(await page.evaluate(() => window.early), 1);
  await page.waitForTimeout(600);
  assert.equal((await api("GET", "/api/rules")).rules.length, before);
  await card.locator('[data-act="offer"]').first().click();
  await card.waitFor({ state: "detached" });
});

test("an ask first rule shows on the ask, without Allow Always", async () => {
  await go(`#/agent/${ada}`);
  const card = await tell("Ask me before `echo hello`");
  assert.equal(await card.locator('[name="exact"]').isChecked(), true);
  await both("card-ask");
  await card.locator('[data-add="1"]').click();
  await page.locator('.rule-card[data-state="added"]').last().waitFor();
  const { id } = (await api("GET", "/api/rules")).rules.at(-1);
  await page.locator(".composer textarea").fill("run the command");
  await page.locator(".composer .send").click();
  const frame = page.frameLocator("#ask");
  await frame.locator("dd", { hasText: "Ask first: echo hello" }).waitFor();
  assert.deepEqual(await frame.locator(".actions .btn").allTextContents(), ["Deny", "Allow Once"]);
  await page.waitForTimeout(550);
  await snap("ask-first");
  await frame.locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  await api("DELETE", `/api/rules/${id}`);
});

test("no errors in the window", () => assert.deepEqual(errors, []));
