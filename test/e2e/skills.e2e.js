import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-skills-")));
const work = path.join(home, "app");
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

function put(file, text) {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
}

const ask = () => page.frameLocator("#ask").locator(".sheet");
const box = () => page.locator(".composer textarea");
const rows = () => page.locator(".mention-row");
const names = () => page.locator(".mention-row b").allTextContents();

async function press(choice, more) {
  await page.waitForTimeout(550);
  await ask().locator(`[data-c="${choice}"]`).click();
  if (!more) await page.locator("#ask").waitFor({ state: "detached" });
}

test.before(async () => {
  put("app/.claude/commands/fix.md", "---\ndescription: Fix an issue from GitHub\nargument-hint: \"[number]\"\nallowed-tools: Bash(git:*)\n---\nFix issue $0.\n<b onclick=\"alert(1)\">Keep it small.</b>");
  put("app/.claude/skills/release-notes/SKILL.md", "---\ndescription: Write release notes. Use when a release is close.\n---\nList what changed.");
  put("app/.claude/skills/release-notes/example.md", "An example.");
  put(".claude/skills/review/SKILL.md", "---\nname: review\ndescription: <img src=x onerror=alert(1)> Review a change before it goes out\n---\nRead the diff.");
  app = await launch({
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: "", CODEX_HOME: "", MUN_HOME: path.join(home, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(process.env.CI ? 15000 : 5000);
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
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test("typing / lists every command with its description, and the keyboard is enough", async () => {
  await go(`#/agent/${ada}`);
  await page.locator("#skills", { hasText: "Asks you first" }).waitFor();
  await box().focus();
  await page.keyboard.type("/");
  await rows().first().waitFor();
  assert.deepEqual(await names(), ["/review", "/release-notes", "/fix"]);
  assert.match(await rows().nth(2).textContent(), /\/fix\[number\]ProjectFix an issue from GitHub/);
  assert.match(await rows().first().textContent(), /Yours<img src=x onerror=alert\(1\)> Review/);
  assert.equal(await page.locator(".mention").getAttribute("aria-label"), "Commands");
  assert.equal(await box().getAttribute("aria-activedescendant"), "mention-0");
  await both("skills-menu");
  await page.keyboard.press("ArrowUp");
  assert.equal(await box().getAttribute("aria-activedescendant"), "mention-2");
  await page.keyboard.press("Escape");
  await page.locator(".mention").waitFor({ state: "detached" });
  await page.keyboard.type("re");
  assert.deepEqual(await names(), ["/review", "/release-notes"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  assert.equal(await box().inputValue(), "/release-notes ");
  await box().fill("");
  await page.keyboard.type("/git");
  assert.deepEqual(await names(), ["/fix"]);
  await page.keyboard.press("Enter");
  assert.equal(await box().inputValue(), "/fix ");
  await page.locator(".mention").waitFor({ state: "detached" });
});

test("the asks show plain text, and the command runs with what was typed", async () => {
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await ask().waitFor();
  assert.equal(await ask().locator("h2").textContent(), "Ada wants to use /fix");
  assert.equal(await ask().locator(".guide b").count(), 0);
  assert.match(await ask().locator(".warn").textContent(), /mun ignores that/);
  await both("skills-text");
  await press("once");
  await page.locator("#feed", { hasText: "Runs /fix." }).waitFor();
  await page.locator("#skills", { hasText: "Allowed" }).waitFor();
  await both("skills-box");
});

test("the next message asks once about yours and once about the project's", async () => {
  await box().fill("hello");
  await page.keyboard.press("Enter");
  await ask().waitFor();
  assert.equal(await ask().locator("h2").textContent(), "Ada wants to see your skill");
  assert.equal(await ask().locator(".guide img").count(), 0);
  await both("skills-yours");
  await press("once", true);
  await ask().locator("h2", { hasText: "Ada wants to see this project's skills" }).waitFor();
  await both("skills-list");
  await press("once");
});

test("a whole name sends with one Enter, and a path stays text", async () => {
  await box().fill("");
  await box().focus();
  await page.keyboard.type("/fix");
  await rows().first().waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await box().inputValue(), "");
  await page.keyboard.type("/etc/hosts");
  assert.equal(await page.locator(".mention").count(), 0);
  await box().fill("");
});

test("the chat page lists them too, and a click picks one", async () => {
  await go("#/chat");
  await box().focus();
  await page.keyboard.type("/");
  await rows().nth(1).click();
  assert.equal(await box().inputValue(), "/release-notes ");
  await box().fill("hi /");
  assert.equal(await page.locator(".mention").count(), 0);
  await box().fill("");
});

test("the Rules page turns them off and back on", async () => {
  await go("#/rules");
  const card = page.locator("#skill-list .card", { hasText: "fix.md" });
  await card.waitFor();
  await both("skills-rules");
  await card.locator('[data-act="skill-turn"]').click();
  await page.locator("#skill-list", { hasText: "/ doesn't show them" }).waitFor();
  await go(`#/agent/${ada}`);
  await page.locator("#skills", { hasText: "This project's are off" }).waitFor();
  await box().focus();
  await page.waitForTimeout(100);
  await page.keyboard.type("/");
  await rows().first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".mention-row").length === 1);
  await box().fill("");
  await page.locator('#skills [data-act="skill-turn"]').click();
  await page.locator("#skills", { hasText: "are off" }).waitFor({ state: "detached" });
});

test("nothing broke on the page", () => assert.deepEqual(errors, []));
