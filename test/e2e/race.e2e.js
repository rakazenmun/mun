import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-race-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-race-work-"))), "report");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const lane = (i) => page.locator(`.lane[data-lane="${i}"]`);
const old = "import datetime\n\ndef today():\n    return datetime.date.today().strftime('%d-%m-%y')\n";
const ada = old.replace("%d-%m-%y", "%Y-%m-%d");
const bo = `${ada}\nif __name__ == '__main__':\n    print(today())\n`;

test.before(async () => {
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "report.py"), old);
  fs.writeFileSync(path.join(work, "README.md"), "# Report\n");
  const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args]);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "first");
  mock = await mockServer();
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const { id } = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-race-e2e-112233" });
    for (const name of ["Ada", "Bo", "Cy"]) await post("/api/agents", { keyId: id, name, model: "claude-test" });
  });
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(path.dirname(work), { recursive: true, force: true });
});

test("a race starts from the Race page and shows each agent side by side", async () => {
  mock.queue.by.Ada = [[{ thinking: "The year is two digits and comes last. I'll use the ISO order." }, { tool: "write_file", input: { path: "report.py", content: ada } }], [{ tool: "send_message", input: { to: "user", text: "Fixed the format in `report.py`. Dates now look like 2026-12-23." } }]];
  mock.queue.by.Bo = [[{ thinking: "I should be able to run this file to check it." }, { tool: "run_command", input: { command: "python3 report.py", reason: "Check the date it prints" } }], [{ tool: "write_file", input: { path: "report.py", content: bo } }], [{ tool: "send_message", input: { to: "user", text: "Fixed the format, and `report.py` prints the date when you run it." } }]];
  await page.locator('[data-nav="race"]').click();
  const form = page.locator('form[data-form="race"]');
  await form.locator('[name="job"]').fill("Fix the date bug in report.py");
  assert.equal(await form.locator('[name="ids"]:checked').count(), 2);
  await form.locator('[name="spot"]').selectOption("");
  await form.locator('[name="folder"]').fill(path.join(work, "nope"));
  await snap("race-1-form");
  await form.locator(".btn.blue").click();
  await form.locator(".err", { hasText: "no folder" }).waitFor();
  await form.locator('[name="folder"]').fill(work);
  await form.locator(".btn.blue").click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator("h2", { hasText: "Bo wants to run a command" }).waitFor();
  assert.match(await ask.innerText(), /Bo, in the race/);
  await ask.locator('[data-c="deny"]').click();
  await lane(0).locator('[data-act="race-keep"]').waitFor();
  await lane(1).locator('[data-act="race-keep"]').waitFor();
  await lane(1).locator(".cf .plus", { hasText: "+4" }).waitFor();
  assert.match(await lane(0).innerText(), /1 file changed/);
  assert.match(await page.locator("#race-line").innerText(), /Pick the one to keep/);
  assert.deepEqual(await page.locator(".side-agents a > span:first-child").allInnerTexts(), ["Ada", "Bo", "Cy"]);
  await lane(1).locator(".cf").click();
  await lane(1).locator(".diff .add").first().waitFor();
  await snap("race-2-done");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 700));
  await page.waitForFunction(() => innerWidth <= 900);
  const wide = await page.evaluate(() => document.getElementById("main").scrollWidth - document.getElementById("main").clientWidth);
  assert.ok(wide <= 1, `the page is ${wide}px too wide`);
  await snap("race-3-small");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  assert.equal(fs.readFileSync(path.join(work, "report.py"), "utf8"), old);
});

test("the steps are still there after you leave the page and come back", async () => {
  await go("#/dashboard");
  await page.locator(".needs", { hasText: "Pick the copy to keep" }).waitFor();
  await page.locator('.needs a[href="#/race"]').click();
  await lane(0).locator(".lane-feed", { hasText: "report.py" }).waitFor();
});

test("keeping one lands its files and Undo puts them back", async () => {
  await lane(1).locator('[data-act="race-keep"]').click();
  await page.locator("#race-line", { hasText: "Kept Bo's copy" }).waitFor();
  assert.equal(fs.readFileSync(path.join(work, "report.py"), "utf8"), bo);
  await page.locator(".lane.won .tag", { hasText: "Kept" }).waitFor();
  for (let i = 0; i < 50 && fs.readdirSync(path.join(home, "races")).length; i++) await page.waitForTimeout(100);
  assert.deepEqual(fs.readdirSync(path.join(home, "races")), []);
  await snap("race-4-kept");
  await page.locator('[data-act="race-undo"]').click();
  await page.locator("#race-line", { hasText: "Undone" }).waitFor();
  assert.equal(fs.readFileSync(path.join(work, "report.py"), "utf8"), old);
  assert.equal(await page.locator('[data-act="race-undo"]').count(), 0);
});

test("a new race can end with none of them kept", async () => {
  mock.queue.by.Ada = [[{ tool: "send_message", input: { to: "user", text: "Nothing to do." } }]];
  mock.queue.by.Cy = [{ fail: "bad request" }];
  await page.locator('[data-act="race-new"]').click();
  const form = page.locator('form[data-form="race"]');
  await form.locator('[name="job"]').fill("Look around");
  await form.locator('[name="ids"]').nth(1).uncheck();
  await form.locator('[name="ids"]').nth(2).check();
  await form.locator(".btn.blue").click();
  await lane(1).locator('[data-act="race-retry"]').waitFor();
  await lane(0).locator(".bubble", { hasText: "Nothing to do." }).waitFor();
  await snap("race-5-error");
  page.once("dialog", (d) => d.accept());
  await page.locator('[data-act="race-drop"]').click();
  await page.locator("#race-line", { hasText: "You kept none of them" }).waitFor();
});

test("the page threw no errors", () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
