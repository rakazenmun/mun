import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fakeApps } from "../apps/setup.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-accounts-")));
const user = path.join(root, "ben");
const home = path.join(user, ".mun");
const dir = path.join(user, ".claude-work");
const shots = process.env.MUN_E2E_SHOTS;
const fake = fakeApps();
const errors = [];
const HOUR = 36e5;
const at = (h) => new Date(Date.now() + h * HOUR).toISOString();
const plan = (five, week) => ({ limits: [{ kind: "session", percent: five, resets_at: at(2) }, { kind: "weekly_all", percent: week, resets_at: at(70) }] });
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `accounts-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

async function audit(where) {
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  const [roam, local] = ["Roaming", "Local"].map((n) => path.join(user, "AppData", n));
  for (const d of [home, roam, local]) fs.mkdirSync(d, { recursive: true });
  fake.set("claude", [], { homes: { ".claude-work": { auth: { loggedIn: false } } } });
  const env = { ...process.env, HOME: user, USERPROFILE: user, APPDATA: roam, LOCALAPPDATA: local, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || path.join(user, ".config"), MUN_HOME: home, MUN_LEFT_MS: "300", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
  for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[k];
  app = await launch({ env });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(axe);
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const row = (name) => page.locator(".row", { has: page.locator(`b:text-is("${name}")`) });

test("a second account is added and says how to sign in", async () => {
  await go("#/keys");
  await page.click('[data-act="add-account"]');
  await page.click('.seg [data-v="codex"]');
  assert.equal(await page.getAttribute('input[name="dir"]', "placeholder"), "~/.codex-work");
  await page.click('.seg [data-v="claudecode"]');
  await page.fill('input[name="name"]', "Work");
  await audit("the sheet");
  await snap("1-add");
  await page.click('.sheet button:text-is("Add Account")');
  await row("Claude Code Work").locator("code").waitFor();
  const text = await row("Claude Code Work").innerText();
  assert.match(text, /Not signed in yet\. Run this in a terminal/);
  assert.ok(text.includes(dir) && /claude auth login/.test(text));
  await page.waitForFunction(() => !document.querySelector(".toast.on"), null, { timeout: 8000 }).catch(() => {});
  await audit("API Keys");
  await snap("2-signin");
});

test("once it's signed in an agent can be put on it", async () => {
  fake.set("claude", [], { ...plan(91, 40), homes: { ".claude-work": plan(12, 5) } });
  await page.click('[data-act="check-apps"]');
  await row("Claude Code Work").locator("text=Ready.").waitFor();
  for (const [name, on] of [["Clo", "Claude Code"], ["Wes", "Claude Code Work"]]) {
    await go("#/keys");
    await row(on).locator('[data-act="add-agent"]').click();
    assert.equal(await page.$eval('select[name="keyId"]', (s) => s.selectedOptions[0].textContent), on);
    if (on === "Claude Code Work") {
      await page.locator("#app-note", { hasText: "Runs the Claude Code Work you have" }).waitFor();
      await page.waitForTimeout(400);
      await snap("3-agent");
    }
    await page.fill('.sheet input[name="name"]', name);
    await page.click('.sheet button:text-is("Create Agent")');
    await page.waitForFunction(() => location.hash.startsWith("#/agent/"));
  }
});

test("each account shows its own limits", async () => {
  await go("#/dashboard");
  const card = (name) => page.locator("#dash-limits .row", { has: page.locator(`b:text-is("${name}")`) });
  await card("Claude Code").locator("text=9% left").waitFor();
  await card("Claude Code Work").locator("text=88% left").waitFor();
  await audit("the dashboard");
  await snap("4-limits");
});

test("removing it leaves its folder alone", async () => {
  page.on("dialog", (d) => d.accept());
  await go("#/keys");
  await row("Claude Code Work").locator('[data-act="del-key"]').click();
  await page.locator("text=Remove or move this account's agents first.").first().waitFor();
  assert.ok(fs.existsSync(dir));
  assert.deepEqual(errors, []);
});
