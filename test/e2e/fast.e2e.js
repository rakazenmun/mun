import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-fast-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-fast-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const errors = [];
let mock;
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  return (await fetch(url, { method, headers, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const press = (key) => page.keyboard.press(key);
const sheet = () => page.locator("#sheet .sheet");
const box = () => page.locator(".composer textarea");
const title = (name) => page.locator("main h1", { hasText: name }).waitFor();
const agents = async () => (await api("GET", "/api/state")).agents;
const idle = async (name) => {
  for (let i = 0; i < 200 && (await agents()).find((a) => a.name === name)?.status !== "idle"; i++) await page.waitForTimeout(50);
};

test.before(async () => {
  fs.mkdirSync(path.join(work, "src"), { recursive: true });
  git(work, "init", "-q", "-b", "main");
  for (const f of ["src/price.js", "src/pricelist.js", "readme.md"]) fs.writeFileSync(path.join(work, f), "x\n");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  mock = await mockServer();
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-fast-e2e-1" });
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await page.locator('[data-act="add-agent"]').first().waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
});

test("one key, a task and Enter make an agent that is at work, and it picks its own name", async () => {
  mock.queue.anthropic = [[{ text: "The price is right now." }]];
  await press(`${mod}+n`);
  await sheet().locator("h2", { hasText: "New Agent" }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.name), "task");
  await page.keyboard.type("Fix the price rounding in the shop");
  await sheet().locator('input[name="repo"]').fill(work);
  await sheet().locator('input[name="model"]').fill("claude-test");
  await sheet().locator('textarea[name="task"]').press("Enter");
  await title("price-rounding");
  await page.getByText("The price is right now.").first().waitFor();
  await page.locator(".bubble", { hasText: "Fix the price rounding in the shop" }).waitFor();
  assert.equal(git(work, "branch", "--list", "mun/*").replace(/^[+* ]+/, ""), "mun/price-rounding");
});

test("the next one starts in the same repo", async () => {
  mock.queue.anthropic = [[{ text: "Read it." }]];
  await press(`${mod}+n`);
  assert.match(await sheet().locator('input[name="repo"]').inputValue(), /shop$/);
  await snap("fast-1-new");
  await sheet().locator('input[name="model"]').fill("claude-test");
  await sheet().locator('textarea[name="task"]').fill("Read the readme");
  await sheet().locator('textarea[name="task"]').press("Enter");
  await title("readme");
  await page.getByText("Read it.").first().waitFor();
});

test("keys go to an agent, its changes and back, and the message box", async () => {
  await press(`${mod}+1`);
  await title("price-rounding");
  await press(`${mod}+2`);
  await title("readme");
  await press(`${mod}+Shift+D`);
  await page.waitForFunction(() => /\/branch$/.test(location.hash));
  await press(`${mod}+Shift+D`);
  // its branch page has the same name on top
  await page.locator(".composer textarea").waitFor();
  await page.evaluate(() => document.activeElement.blur());
  await press(`${mod}+l`);
  assert.equal(await page.evaluate(() => document.activeElement.matches(".composer textarea")), true);
  await press(`${mod}+/`);
  await sheet().locator("h2", { hasText: "Keyboard Shortcuts" }).waitFor();
  await snap("fast-2-keys");
  await press("Escape");
  await sheet().waitFor({ state: "detached" });
});

test("Up brings back what you said, and Down goes back to an empty box", async () => {
  await box().fill("");
  await press("ArrowUp");
  assert.equal(await box().inputValue(), "Read the readme");
  await press("ArrowDown");
  assert.equal(await box().inputValue(), "");
  mock.queue.anthropic = [[{ text: "Two words." }]];
  await box().fill("Say two words");
  await press("Enter");
  await page.locator("#feed", { hasText: "Two words." }).waitFor();
  await press("ArrowUp");
  assert.equal(await box().inputValue(), "Say two words");
  await box().fill("half a thought");
  await press("ArrowUp");
  assert.equal(await box().inputValue(), "half a thought");
  await box().fill("");
});

test("@ finds files of the agent's folder", async () => {
  await box().fill("Look at @pri");
  await page.locator(".mention-row", { hasText: "price.js" }).waitFor();
  await snap("fast-3-files");
  await press("ArrowDown");
  await press("ArrowUp");
  const rows = await page.locator(".mention-row .mono:first-child").allInnerTexts();
  assert.deepEqual(rows.filter((r) => /\.js$/.test(r)), ["price.js", "pricelist.js"]);
  while (!/price\.js/.test(await page.locator(".mention-row.on").innerText())) await press("ArrowDown");
  await press("Enter");
  assert.equal(await box().inputValue(), "Look at src/price.js ");
  await box().fill("");
});

test("an ask takes keys, and what you type while it comes up lands in the message box", async () => {
  mock.queue.anthropic = [[{ tool: "run_command", input: { command: "echo hi > hi.txt", reason: "try" } }], [{ text: "ok" }], [{ tool: "run_command", input: { command: "echo no > no.txt", reason: "try" } }], [{ text: "fine" }]];
  await box().fill("go");
  await press("Enter");
  const ask = page.frameLocator("#ask");
  await ask.locator('[data-c="once"]').waitFor();
  await page.waitForTimeout(2200);
  await page.locator("#ask").evaluate((f) => f.contentDocument.querySelector(".sheet").focus());
  await page.keyboard.type("and then");
  assert.equal(await box().inputValue(), "and then");
  await ask.getByText("Press Tab to answer").waitFor();
  await snap("fast-4-ask");
  await press("Tab");
  await ask.locator(".actions:not([inert])").waitFor();
  await press(`${mod}+Enter`);
  await page.locator("#ask").waitFor({ state: "detached" });
  await idle("readme");
  assert.equal(await page.evaluate(() => document.activeElement.matches(".composer textarea")), true);
  assert.equal(await box().inputValue(), "and then");
  const { folder } = (await agents()).find((a) => a.name === "readme");
  assert.ok(fs.existsSync(path.join(folder, "hi.txt")));
  await box().fill("again");
  await press("Enter");
  await ask.locator(".actions:not([inert])").waitFor();
  await page.waitForTimeout(100);
  if (await page.evaluate(() => document.activeElement.id !== "ask")) await press("Tab");
  await press(`${mod}+Backspace`);
  await page.locator("#ask").waitFor({ state: "detached" });
  await idle("readme");
  assert.equal(fs.existsSync(path.join(folder, "no.txt")), false);
});

test("Esc twice stops the agent, once only says so", async () => {
  await api("PATCH", `/api/agents/${(await agents()).find((a) => a.name === "readme").id}`, { full: true });
  fs.writeFileSync(path.join((await agents()).find((a) => a.name === "readme").folder, "slow.cjs"), "setTimeout(() => {}, 20000);\n");
  mock.queue.anthropic = [[{ tool: "run_command", input: { command: "node slow.cjs", reason: "try" } }]];
  await box().fill("wait for me");
  await press("Enter");
  await page.locator(".ev-tool", { hasText: "node slow.cjs" }).waitFor();
  await press("Escape");
  await page.locator("#toast", { hasText: "Press Esc again to stop readme" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal((await agents()).find((a) => a.name === "readme").status, "working");
  await press("Escape");
  await idle("readme");
  await page.locator("#live-pill .pill.idle").waitFor();
});

test("the palette knows the agent you're on", async () => {
  await press(`${mod}+k`);
  await page.locator("#pal-q").fill("merge");
  await page.locator(".pal-row", { hasText: "Merge readme's Branch" }).waitFor();
  await page.locator("#pal-q").fill("new agent");
  assert.match(await page.locator(".pal-row.on").innerText(), /New Agent/);
  await page.locator("#pal-q").fill("codex");
  await page.locator(".pal-row", { hasText: "MCP Servers" }).waitFor();
  await page.locator("#pal-q").fill("cost");
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".pal-row", { hasText: "Import" }).count(), 0);
  await press("Escape");
  assert.deepEqual(errors, []);
});
