import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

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
const stateOf = () => page.evaluate(async () => (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json());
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
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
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
  await page.locator("#side-agents [data-agent]").first().waitFor();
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
  await page.evaluate(() => (location.hash = "#/race"));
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
  assert.match(await ask.innerText(), /Bo in the race/);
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

test("a test command shows which copy passes, with its output one press away", async (t) => {
  fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "report", version: "1.0.0", scripts: { test: "node check.js" } }));
  fs.writeFileSync(path.join(work, "check.js"), "const s = require('fs').readFileSync('report.py', 'utf8');\nif (!s.includes('%Y-%m-%d')) throw new Error('the date is still ' + s.match(/%\\S+/)[0].slice(0, 8));\nconsole.log('dates look right');\n");
  for (const name of ["chai", "ms"]) {
    fs.mkdirSync(path.join(work, "node_modules", name), { recursive: true });
    fs.writeFileSync(path.join(work, "node_modules", name, "index.js"), "exports.ok = 0;\n");
  }
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "report.py", content: ada } }], [{ tool: "send_message", input: { to: "user", text: "Fixed the format in `report.py`." } }]];
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "node_modules/chai/index.js", content: "exports.ok = 1;\n" } }], [{ tool: "write_file", input: { path: "node_modules/zed/index.js", content: "" } }], [{ tool: "write_file", input: { path: "report.py", content: old.replace("%d-%m-%y", "%d-%m-%Y") } }], [{ tool: "send_message", input: { to: "user", text: "The year has four digits now." } }]];
  await page.locator('[data-act="race-new"]').click();
  const form = page.locator('form[data-form="race"]');
  await form.locator('[name="job"]').fill("Fix the date bug in report.py");
  await form.locator('[name="spot"]').selectOption("");
  await form.locator('[name="folder"]').fill(work);
  await form.locator('[name="test"]').fill("npm test");
  await snap("race-6-test-form");
  await form.locator(".btn.blue").click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator("h2", { hasText: "has a copy ready to test" }).waitFor();
  assert.match(await ask.innerText(), /Your test runs the code (Ada|Bo) just wrote/);
  assert.match(await ask.innerText(), /npm test/);
  await page.waitForTimeout(400);
  await snap("race-7-test-ask");
  const first = await ask.locator("h2").innerText();
  await ask.locator('[data-c="deny"]').click({ delay: 600 });
  await ask.locator("h2", { hasText: first.startsWith("Ada") ? "Bo has" : "Ada has" }).waitFor();
  await ask.locator('[data-c="always"]').click({ delay: 600 });
  const no = first.startsWith("Ada") ? 0 : 1;
  await lane(no).locator(".lane-test", { hasText: "Not allowed" }).waitFor();
  await lane(no).locator('[data-act="race-test"]', { hasText: "Run Test" }).click();
  await ask.locator('[data-c="once"]').click({ delay: 600 });
  const steps = [];
  const start = Date.now();
  let on = null;
  const look = async () => {
    const now = (await stateOf()).races.at(-1).lanes.map((l) => `${l.name} ${l.test?.state}${l.test?.ms ? ` in ${l.test.ms} ms` : ""}`).join(", ");
    if (!steps.at(-1)?.endsWith(now)) steps.push(`${Date.now() - start} ms: ${now}`);
    if (process.platform === "win32" && Date.now() - start > 4000) on ||= execFile("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'cmd|node|powershell|taskkill|wall|git' } | ForEach-Object { \"$($_.CreationDate.ToString('HH:mm:ss.fff')) $($_.ProcessId) under $($_.ParentProcessId) $($_.Name) $($_.CommandLine)\" }"], (err, out) => console.log(`what ran after 4 seconds, seen at ${new Date().toISOString()}\n${out.split(/\r?\n/).map((l) => l.slice(0, 200)).join("\n")}`));
  };
  const watch = setInterval(() => look().catch(() => {}), 100);
  t.after(() => {
    clearInterval(watch);
    t.diagnostic(steps.join(" | "));
  });
  await lane(0).locator(".lane-test .pass", { hasText: "Passed" }).waitFor({ timeout: 60000 });
  await lane(1).locator(".lane-test .fail", { hasText: "Failed" }).waitFor({ timeout: 60000 });
  clearInterval(watch);
  await lane(1).locator(".lane-test .warn", { hasText: "It changed installed packages: chai. The test uses them, but Keep This One leaves them out." }).waitFor();
  await lane(1).locator(".lane-test .muted", { hasText: "It added packages: zed. Keep This One leaves them out." }).waitFor();
  assert.equal(await lane(0).locator(".lane-test .warn").count(), 0);
  assert.match(await page.locator("#race-line").innerText(), /Pick the one to keep/);
  await lane(1).locator(".lane-test summary").click();
  await lane(1).locator(".lane-test pre", { hasText: "the date is still" }).waitFor();
  await lane(0).locator(".lane-test summary").click();
  await lane(0).locator(".lane-test pre", { hasText: "dates look right" }).waitFor();
  await snap("race-8-tested");
  for (const [w, h, name] of [[900, 700, "race-9-tested-small"], [1280, 820, "race-10-tested-wide"]]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
    await page.waitForFunction((w) => innerWidth <= w && innerWidth > w - 40, w);
    const wide = await page.evaluate(() => document.getElementById("main").scrollWidth - document.getElementById("main").clientWidth);
    assert.ok(wide <= 1, `the page is ${wide}px too wide`);
    await snap(name);
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("race-12-tested-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await lane(0).locator(".lane-test summary").click();
  assert.equal(await lane(0).locator(".lane-test pre").count(), 0);
  await lane(0).locator('[data-act="race-test"]', { hasText: "Test Again" }).waitFor();
  await lane(0).locator('[data-act="race-keep"]').click();
  await page.locator("#race-line", { hasText: "Kept Ada's copy" }).waitFor();
  await lane(1).locator(".lane-test", { hasText: "Failed" }).waitFor();
  assert.equal(await page.locator('[data-act="race-test"], .lane-test summary').count(), 0);
  assert.equal(fs.readFileSync(path.join(work, "report.py"), "utf8"), ada);
  await snap("race-11-tested-kept");
});

test("a long list of files opens in full", async () => {
  await page.locator('[data-act="race-new"]').click();
  const files = Array.from({ length: 305 }, (_, i) => ({ tool: "write_file", input: { path: `many/${1000 + i}.txt`, content: "x\n" } }));
  mock.queue.by.Ada = [files, [{ tool: "send_message", input: { to: "user", text: "Lots." } }]];
  mock.queue.by.Bo = [[{ tool: "send_message", input: { to: "user", text: "None." } }]];
  await page.locator('[name="job"]').fill("Make many files");
  await page.locator('[name="spot"]').selectOption("");
  await page.locator('[name="folder"]').fill(work);
  await page.locator('[data-form="race"] .btn.blue').click();
  await lane(0).locator("h4", { hasText: "305 files changed" }).waitFor({ timeout: 30000 });
  assert.equal(await lane(0).locator(".cf").count(), 300);
  await lane(0).getByRole("button", { name: "Show All 305" }).click();
  await lane(0).locator(".cf", { hasText: "1304.txt" }).click();
  await lane(0).locator(".diff .add", { hasText: "x" }).waitFor();
  assert.equal(await lane(0).locator(".cf").count(), 305);
  await snap("race-13-all");
});

test("an agent has to ask before it changes git's own files", async () => {
  mock.queue.by.Cy = [[{ tool: "write_file", input: { path: ".git/config", content: "x\n", reason: "Set the user name" } }], [{ tool: "send_message", input: { to: "user", text: "ok" } }]];
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/chat", { method: "POST", headers, body: JSON.stringify({ to: "Cy", text: "go" }) });
  });
  await page.locator("#ask-rows button", { hasText: "Cy" }).click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator("h2", { hasText: "Cy wants to change git's own files" }).waitFor();
  assert.match(await ask.innerText(), /Git can run code from these files the next time you use it in this folder\./);
  await page.waitForTimeout(400);
  await snap("race-14-git-ask");
  await ask.locator('[data-c="deny"]').click({ delay: 600 });
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("the Race page says what an agent with full access can still reach", async () => {
  await go("#/agents");
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const { agents } = await (await fetch("/api/state", { headers })).json();
    await fetch(`/api/agents/${agents.find((a) => a.name === "Ada").id}`, { method: "PATCH", headers, body: JSON.stringify({ full: true }) });
  });
  await go("#/race");
  page.once("dialog", (d) => d.accept());
  await page.locator('[data-act="race-drop"]').click();
  await page.locator('[data-act="race-new"]').click();
  const form = page.locator('form[data-form="race"]');
  await form.locator(".hint", { hasText: "An agent with full access can still change your real folder with a command." }).waitFor();
  assert.deepEqual(await form.locator(".racers label", { hasText: "Full access" }).allInnerTexts(), ["Ada claude-test Full access"]);
  await snap("race-9-full");
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: `node -e "require('fs').writeFileSync(process.argv[1], 'x')" "${path.join(work, "reached.txt")}"`, reason: "x" } }], [{ text: "ok" }]];
  mock.queue.by.Bo = [[{ text: "ok" }]];
  await form.locator('[name="job"]').fill("Tidy up");
  await form.locator('[name="spot"]').selectOption("");
  await form.locator('[name="folder"]').fill(work);
  await form.locator(".btn.blue").click();
  await lane(0).locator(".top .tag", { hasText: "Full access" }).waitFor();
  assert.equal(await lane(1).locator(".top .tag").count(), 0);
  await lane(0).locator('[data-act="race-keep"]').waitFor();
  assert.ok(fs.existsSync(path.join(work, "reached.txt")));
});

test("an ask shows line breaks and characters you can't see", async () => {
  mock.queue.by.Cy = [[{ tool: "run_command", input: { command: "ls # look\nrm -rf x \u202egnp.txt", reason: "tidy\u200b up" } }], [{ text: "ok" }]];
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/chat", { method: "POST", headers, body: JSON.stringify({ to: "Cy", text: "go", project: "main" }) });
  });
  await page.locator("#ask-rows button", { hasText: "Cy" }).click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator("h2", { hasText: "Cy wants to run a command" }).waitFor();
  const text = await ask.locator("dl").innerText();
  assert.ok(text.includes("ls # look\nrm -rf x \\u{202e}gnp.txt"), text);
  assert.ok(text.includes("tidy\\u{200b} up"));
  await snap("race-10-ask");
  await ask.locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("the page threw no errors", () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
