import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fakeApps } from "../apps/setup.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-left-")));
const shots = process.env.MUN_E2E_SHOTS;
const fake = fakeApps();
const errors = [];
const HOUR = 36e5;
const at = (h) => new Date(Date.now() + h * HOUR);
const secs = (h) => Math.round(at(h) / 1000);
let app;
let page;

const claude = (five, week) => ({ limits: [{ kind: "session", percent: five, resets_at: at(2).toISOString() }, { kind: "weekly_all", percent: week, resets_at: at(70).toISOString() }, { kind: "weekly_scoped", percent: 95, resets_at: at(70).toISOString(), scope: { model: { display_name: "Opus" } } }] });
const codex = (five) => ({ limits: { rateLimits: { limitId: "codex", primary: { usedPercent: five, windowDurationMins: 300, resetsAt: secs(3) }, secondary: { usedPercent: 44, windowDurationMins: 10080, resetsAt: secs(90) } } } });
const agent = (id, keyId, name, model) => ({ id, keyId, name, model, cheap: "", role: "", folder: path.join(home, id), full: false, think: "medium", cap: 0, screen: false, plan: false, mcp: [], project: "main", added: Date.now() });
const put = (file, data) => fs.writeFileSync(path.join(home, file), JSON.stringify(data));
const job = (n, five) => ({ id: `j${n}`, agent: "clo", at: Date.now() - n * HOUR, end: Date.now() - n * HOUR + 9e4, state: "done", ms: 9e4, since: 0, changed: true, by: [{ provider: "claudecode", host: "", model: "sonnet", helper: "", input: 9000, output: 900, cost: 0, pay: "plan" }], plan: "claudecode", left: { five, week: 2 } });

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `left-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

async function audit(where) {
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  for (const id of ["clo", "cody"]) fs.mkdirSync(path.join(home, id));
  put("agents.json", [{ ...agent("clo", "claudecode", "Clo", "sonnet"), cap: 5 }, agent("cody", "codex", "Cody", "gpt-6.2-sol")]);
  put("jobs.json", [job(3, 11), job(2, 14), job(1, 12)]);
  fake.set("claude", [], claude(91, 30));
  fake.set("codex", [], codex(35));
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_LEFT_MS: "300", MUN_LOOK_MS: "100", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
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

test("the dashboard says what's left of each plan and when it's back", async () => {
  await go("#/dashboard");
  const row = (name) => page.locator("#dash-limits .row", { hasText: name });
  await row("Claude Code").getByText("5-hour limit 9% left").waitFor();
  await row("Codex").getByText("Weekly limit 56% left").waitFor();
  assert.match(await row("Claude Code").innerText(), /Read \d.*Resets (?:\w+ )?\d/s);
  assert.doesNotMatch(await row("Claude Code").innerText(), /Opus/, "nobody here uses Opus");
  assert.equal(await row("Claude Code").locator(".plan-row.low").count(), 1);
  await snap("1-dashboard");
  await audit("dashboard");
});

test("the message box warns before a job that likely won't fit", async () => {
  await page.locator(".side-agents a", { hasText: "Clo" }).click();
  await page.locator("#fits", { hasText: /You have 9% of your Claude Code 5-hour limit left\. Jobs like this use about 12%, so this one may stop partway and go on after/ }).waitFor();
  await page.locator('.panel [data-left="claudecode"]', { hasText: "Weekly limit 70% left" }).waitFor();
  await snap("2-warning");
  await audit("agent");
  await page.locator(".side-agents a", { hasText: "Cody" }).click();
  await page.locator('.panel [data-left="codex"]', { hasText: "5-hour limit 65% left" }).waitFor();
  assert.equal(await page.locator("#fits").isVisible(), false);
});

test("the chat warns for the agent you write to and a race counts each one", async () => {
  await go("#/chat");
  await page.locator("#fits", { hasText: "Claude Code 5-hour limit" }).waitFor();
  await page.locator('.composer select[name="to"]').selectOption("Cody");
  await page.locator("#fits").waitFor({ state: "hidden" });
  await page.locator('.composer select[name="to"]').selectOption("Clo");
  await page.locator("#fits", { hasText: "Jobs like this" }).waitFor();
  await go("#/race");
  await page.locator("#fits", { hasText: "Claude Code 5-hour limit" }).waitFor();
  await snap("3-race");
  await page.locator('.racers input[value="clo"]').uncheck();
  await page.locator("#fits").waitFor({ state: "hidden" });
});

test("API Keys shows it next to the app", async () => {
  await go("#/keys");
  await page.locator(".list .row", { hasText: "Claude Code" }).getByText("Weekly limit 70% left").waitFor();
  await snap("4-keys");
  await audit("keys");
});

test("a used-up plan says when it's back and the agent goes on by itself", async () => {
  const reset = Math.round(Date.now() / 1000) + 6;
  fake.set("claude", [[{ event: { status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.97, resetsAt: secs(2) } }, { tool: "write_file", input: { path: "half.txt", content: "x" } }], { error: "rate_limit", text: "limit", reset }, [{ text: "All done now." }]], claude(100, 31));
  await page.locator(".side-agents a", { hasText: "Clo" }).click();
  await page.locator(".composer textarea").fill("make the page");
  await page.locator(".composer .send").click();
  await page.locator(".ev-error b", { hasText: "Your Claude Code usage limit is reached." }).waitFor();
  await page.locator(".ev-error", { hasText: /Waiting \d+s, then it tries again/ }).waitFor();
  await page.locator("#fits", { hasText: "You've used up your Claude Code 5-hour limit until" }).waitFor();
  await snap("5-limit");
  fake.set("claude", [[{ text: "All done now." }]], claude(2, 31));
  await page.getByText("All done now.").first().waitFor({ timeout: 20000 });
  await page.locator("#fits").waitFor({ state: "hidden" });
  await go("#/dashboard");
  await page.locator("#dash-limits", { hasText: "5-hour limit 98% left" }).waitFor();
  await snap("6-back");
  assert.deepEqual(errors, []);
});

test("a budget on a plan says what the tokens would cost", async () => {
  await page.locator(".side-agents a", { hasText: "Clo" }).click();
  await page.locator("#spend", { hasText: /[~<]\$0\.01 of \$5\.00 budget/ }).waitFor();
  await page.locator("#spend", { hasText: "You're on a plan, so this is what the tokens would cost with an API key." }).waitFor();
  await snap("7-budget");
  await audit("budget");
  await go("#/dashboard");
  await page.getByText(/In your plan · [~<]\$0\.01 of \$5\.00/).first().waitFor();
});
