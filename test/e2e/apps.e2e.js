import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeApps } from "../apps/setup.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-apps-"));
const shots = process.env.MUN_E2E_SHOTS;
const fake = fakeApps(["claude", "codex", "copilot", "opencode", "pi"]);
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
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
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
  assert.equal(await quick.locator("option").count(), 5);
  await snap("1-first-run");
  await audit("first run");
});

test("API Keys lists every app and says when one isn't ready", async () => {
  await go("#/keys");
  const row = (name) => page.locator(".list .row", { hasText: name });
  await row("Claude Code").getByText("Ready. Uses its own sign-in and plan.").waitFor();
  await row("GitHub Copilot").getByText("Ready. Uses its own sign-in and plan.").waitFor();
  for (const name of ["OpenCode", "Pi"]) await page.locator(".list .row", { has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) }).getByText("Ready. Uses the accounts and keys you set up in it.").waitFor();
  await snap("2-keys");
  await audit("keys");
  fake.set("codex", [], { account: { account: null } });
  await page.locator('main [data-act="check-apps"]').click();
  await row("Codex").getByText("Codex isn't signed in.").waitFor();
  for (const id of ["copilot", "opencode", "pi"]) fake.set(id, [], { auth: false });
  await page.locator('main [data-act="check-apps"]').click();
  for (const text of ["Run copilot login in a terminal, sign in there, then", "Run opencode auth login in a terminal, sign in there, then", "Run pi in a terminal, sign in there with /login, then"]) await page.getByText(text).waitFor();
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

test("another agent can be added by its command and removed again", async () => {
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-extra-"));
  const steps = path.join(own, "extra.json");
  fs.writeFileSync(steps, "[]");
  const js = fileURLToPath(new URL("../apps/plug.mjs", import.meta.url));
  await go("#/keys");
  await page.locator('[data-act="add-app"]').click();
  const form = page.locator('#sheet form[data-form="app"]');
  await form.locator('input[name="name"]').fill("Extra");
  await form.locator('input[name="command"]').fill(`"${process.execPath}" "${js}" "${steps}"`);
  const walled = await form.locator('input[name="wall"]').count();
  if (walled) {
    await form.locator('input[name="wall"]').uncheck();
    await form.getByText("but that can be too late").waitFor();
    await form.locator('input[name="wall"]').check();
    await form.locator('input[name="homes"]').fill(own);
  }
  await page.waitForTimeout(400);
  await snap("8-add-app");
  await audit("add app");
  await form.locator("button.blue").click();
  const row = page.locator(".list .row", { hasText: "Extra" });
  await row.getByText(walled ? "Ready. Runs inside mun's wall." : "Ready. mun can't turn off its own tools.").waitFor();
  await page.waitForTimeout(400);
  await snap("9-added");
  await row.locator('[data-act="add-agent"]').click();
  await page.locator("#app-note").getByText("Extra gets mun's tools, but mun can't switch off the ones it came with").waitFor();
  await page.waitForTimeout(400);
  await snap("10-extra-sheet");
  await audit("extra sheet");
  await page.locator('#sheet [data-act="close"]').click();
  page.once("dialog", (d) => d.accept());
  await row.locator('[data-act="del-app"]').click();
  await row.waitFor({ state: "detached" });
  fs.rmSync(own, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});
