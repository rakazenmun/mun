import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { fakeApps } from "../apps/setup.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-apps-"));
const shots = process.env.MUN_E2E_SHOTS;
const fake = fakeApps();
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `apps-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

async function audit(where) {
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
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
  fs.rmSync(home, { recursive: true, force: true });
});

test("a person with Claude Code signed in can start with it right away", async () => {
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.locator('option[value="claudecode"]').waitFor({ state: "attached" });
  assert.equal(await quick.locator("option").count(), 2);
  await snap("1-first-run");
  await audit("first run");
});

test("API Keys lists both apps and says when one isn't ready", async () => {
  await go("#/keys");
  const row = (name) => page.locator(".list .row", { hasText: name });
  await row("Claude Code").getByText("Ready. Uses its own sign-in and plan.").waitFor();
  await snap("2-keys");
  await audit("keys");
  fake.set("codex", [], { account: { account: null } });
  await page.locator('main [data-act="check-apps"]').click();
  await row("Codex").getByText("Codex isn't signed in.").waitFor();
  await snap("3-signed-out");
});

test("the agent sheet explains the app and rechecks it", async () => {
  await page.locator('[data-act="add-agent"][data-key="codex"]').click();
  const note = page.locator("#app-note");
  await note.getByText("Codex isn't signed in. Run codex in a terminal").waitFor();
  await page.waitForTimeout(400);
  await snap("4-sheet-signed-out");
  await audit("sheet");
  fake.set("codex");
  await note.locator("button").click();
  await note.getByText("Runs the Codex you have").waitFor();
  assert.equal(await page.locator("#cheap").isVisible(), false);
  await page.locator("#sheet .extra summary").click();
  await page.locator('#sheet select[name="keyId"]').selectOption("local");
  assert.equal(await note.isVisible(), false);
  assert.equal(await page.locator("#cheap").isVisible(), true);
  await page.locator('#sheet select[name="keyId"]').selectOption("claudecode");
  assert.equal(await page.locator('#sheet input[name="model"]').inputValue(), "default");
  await snap("5-sheet");
  await page.locator('#sheet input[name="name"]').fill("Clo");
  await page.locator('#sheet form[data-form="agent"] button.blue').click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
});

test("it thinks, works and asks in mun like any agent", async () => {
  fake.set("claude", [[{ think: "They want a hello page. I'll look at the folder first." }, { tool: "list_files", input: {} }], [{ text: "It's empty, so I'll write the page." }, { tool: "write_file", input: { path: "index.html", content: "<h1>hi</h1>\n" } }], [{ tool: "run_command", input: { command: "echo hi", reason: "Check the page." } }], [{ text: "The page is ready." }]]);
  await page.locator(".side-agents a", { hasText: "Clo" }).click();
  await page.locator("main h1", { hasText: "Clo" }).waitFor();
  await page.locator(".composer textarea").fill("make a hello page");
  await page.locator(".composer .send").click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator("h2", { hasText: "Clo wants to run a command" }).waitFor();
  await page.waitForTimeout(400);
  await snap("6-ask");
  await ask.locator('[data-act="answer"][data-c="once"]').click();
  await page.getByText("The page is ready.").first().waitFor();
  await snap("7-done");
  await page.locator("#spend", { hasText: "Plan" }).waitFor();
  assert.deepEqual(errors, []);
});
