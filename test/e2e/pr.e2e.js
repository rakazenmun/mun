import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-pr-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-pr-work-"))), "report");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const old = "import datetime\n\ndef today():\n    return datetime.date.today().strftime('%d-%m-%y')\n";
let mock;
let gh;
let app;
let page;
let sheet;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const press = (name) => page.locator("#git").getByRole("button", { name }).click();

test.before(async () => {
  gh = await fakeGithub();
  gh.add("them/report");
  gh.add("me/report", { private: false, parent: { full_name: "them/report", owner: { login: "them" }, private: false } });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "report.py"), old);
  git(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) git(work, "config", k, v);
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  for (const name of ["me/report", "them/report"]) git(work, "push", "-q", gh.dir(name), "main");
  git(work, "remote", "add", "origin", "https://github.com/me/report.git");
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  sheet = page.locator("#sheet .sheet");
  await page.waitForLoadState("domcontentloaded");
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "report.py", content: old.replace("%d-%m-%y", "%Y-%m-%d") } }], [{ tool: "write_file", input: { path: "test_report.py", content: "from report import today\n\ndef test_year_first():\n    assert today()[:2] == '20'\n" } }], [{ tool: "send_message", input: { to: "user", text: "Dates in `report.py` now start with the year, like 2026-12-24.\n\nI added a test for it." } }]];
  const id = await page.evaluate(async (repo) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const key = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-pr-e2e-112233" });
    const a = await post("/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", repo });
    await post("/api/chat", { to: "Ada", text: "Put the year first in the report's dates" });
    return a.id;
  }, work);
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await page.reload();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  gh?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(path.dirname(work), { recursive: true, force: true, maxRetries: 5 });
});

test("the first press asks for a GitHub token", async () => {
  await page.locator("#git", { hasText: "2 commits ahead" }).waitFor();
  await page.locator(".bubble", { hasText: "I added a test" }).waitFor();
  await snap("pr-1-panel");
  await page.waitForFunction(() => !/Working|Thinking/i.test(document.querySelector("#live-pill").textContent));
  await press("Open Pull Request");
  await sheet.locator("h2", { hasText: "Sign In to GitHub" }).waitFor();
  await snap("pr-2-token");
  await sheet.locator('[name="token"]').fill("ghp_wrongwrongwrongwrong");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator(".err", { hasText: "turned down this token" }).waitFor();
  await sheet.locator('[name="token"]').fill(gh.token);
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.locator('[data-act="pr-send"]').waitFor();
});

test("it goes as one commit, with a tick on each file", async () => {
  await snap("pr-3-one");
  assert.equal(await sheet.locator(".seg").count(), 0);
  assert.equal(await sheet.locator(".commit").count(), 0);
  const boxes = sheet.locator("[data-pr-in]");
  assert.deepEqual(await boxes.evaluateAll((all) => all.map((b) => b.checked)), [true, true]);
  await sheet.locator('[name="title"]').fill("Mine");
  for (const n of [0, 1]) await boxes.nth(n).uncheck();
  await sheet.locator('[data-act="pr-send"]').click();
  await sheet.locator(".err", { hasText: "Tick at least one file." }).waitFor();
  await boxes.nth(1).check();
  assert.equal(await sheet.locator('[name="title"]').inputValue(), "Mine");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await press("Open Pull Request");
  await sheet.locator('[name="title"]').waitFor();
});

test("the sheet shows what goes out, and Enter or Cancel sends nothing", async () => {
  const text = await sheet.innerText();
  for (const t of [/me\/report/, /Public/, /mun\/ada into main/, /2 files changed/, /test_report\.py/]) assert.match(text, t);
  assert.equal(text.includes(gh.token), false);
  assert.equal(await sheet.locator('[name="title"]').inputValue(), "Put the year first in the report's dates");
  assert.match(await sheet.locator('[name="text"]').inputValue(), /I added a test for it/);
  await sheet.locator('[data-act="pr-diff"]').first().click();
  await sheet.locator(".diff .add", { hasText: "%Y-%m-%d" }).waitFor();
  await snap("pr-3-sheet");
  await sheet.locator('[name="title"]').press("Enter");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await sheet.waitFor({ state: "hidden" });
  assert.deepEqual(gh.sent(), []);
});

test("everything else that goes to GitHub is said before you send", async () => {
  await page.route("**/api/agents/*/pr", async (r) => {
    const p = await (await r.fetch()).json();
    await r.fulfill({ json: { ...p, open: true, yours: 2, past: ["old/key.txt"], runs: [".github/workflows/go.yml"], loose: 1, count: p.commits.length + 3 } });
  });
  await press("Open Pull Request");
  await sheet.locator('[name="title"]').waitFor();
  const warn = (await sheet.locator(".warn").allInnerTexts()).join("\n");
  assert.match(warn, /2 of these are from your own main and not on GitHub yet/);
  assert.match(warn, /still in the commits, so GitHub gets it too/);
  assert.match(warn, /GitHub can run this file as soon as it's sent, with the repo's secrets.*go\.yml/);
  assert.match(warn, /1 changed file in Ada's folder isn't committed yet, so it stays here/);
  assert.match(await sheet.innerText(), /old\/key\.txt/);
  assert.match(await sheet.innerText(), /and 3 more/);
  assert.match(await sheet.innerText(), /Public, so anyone can see this/);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.unroute("**/api/agents/*/pr");
});

test("edits and the picked repo are what get sent", async () => {
  await press("Open Pull Request");
  await sheet.locator('[name="title"]').fill("Put the year first");
  await sheet.locator('[name="into"]').selectOption("them/report");
  await sheet.locator('[name="into"]', { has: page.locator("option:checked", { hasText: "them/report" }) }).waitFor();
  await page.waitForFunction(() => document.querySelector('#sheet [name="title"]')?.value === "Put the year first");
  gh.fail = { code: 422, data: { message: "Validation Failed" } };
  await sheet.locator('[data-act="pr-send"]').click();
  await sheet.locator(".err", { hasText: "the pull request didn't open" }).waitFor();
  await snap("pr-4-error");
  gh.fail = null;
  await sheet.locator('[data-act="pr-send"]').click();
  await sheet.waitFor({ state: "hidden" });
  await page.locator("#git a.link", { hasText: "Pull request #1" }).waitFor();
  assert.equal(await page.locator("#git a.link").getAttribute("href"), "https://github.com/them/report/pull/1");
  const [p] = gh.pulls;
  assert.deepEqual([p.repo, p.title, p.head, p.base.ref], ["them/report", "Put the year first", "me:mun/ada", "main"]);
  assert.match(p.body, /^Dates in `report\.py`/);
  assert.equal(git(gh.dir("me/report"), "rev-parse", "mun/ada"), git(work, "rev-parse", "mun/ada"));
  await snap("pr-5-done");
});

test("an open pull request gets new commits instead of a second one", async () => {
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "notes.md", content: "# Dates\n" } }], [{ text: "Added notes." }]];
  await page.locator('.composer [name="text"]').fill("Write it down");
  await page.locator(".composer .send").click();
  await page.locator("#git", { hasText: "2 commits ahead" }).waitFor();
  await page.locator(".ev-text, .bubble", { hasText: "Added notes." }).waitFor();
  await page.waitForFunction(() => !/Working|Thinking/i.test(document.querySelector("#live-pill").textContent));
  await press("Add to Pull Request");
  await sheet.locator("h2", { hasText: "Pull Request #1" }).waitFor();
  assert.match(await sheet.innerText(), /adds 1 commit to it/);
  await snap("pr-6-more");
  await sheet.getByRole("button", { name: "Add Commits" }).click();
  await sheet.waitFor({ state: "hidden" });
  assert.equal(gh.pulls.length, 1);
  assert.equal(git(gh.dir("me/report"), "rev-parse", "mun/ada"), git(work, "rev-parse", "mun/ada"));
});

test("a long list opens in full, and so do lines that were taken out again", async () => {
  const turn = async (steps) => {
    mock.queue.by.Ada = [...steps.map(([path, content]) => [{ tool: "write_file", input: { path, content } }]), [{ text: "All in." }]];
    const had = await page.locator(".ev-text, .bubble", { hasText: "All in." }).count();
    await page.locator('.composer [name="text"]').fill("Go on");
    await page.locator(".composer .send").click();
    await page.waitForFunction((n) => [...document.querySelectorAll("main .ev-text, main .bubble")].filter((e) => /All in\./.test(e.textContent)).length > n && !/Working|Thinking/i.test(document.querySelector("#live-pill").textContent), had);
  };
  const folder = await page.evaluate(async (id) => (await (await fetch(`/api/agents/${id}`, { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).agent.folder, page.url().split("/").at(-1));
  for (let i = 0; i < 210; i++) fs.writeFileSync(path.join(folder, `f${String(i).padStart(3, "0")}.txt`), "x");
  await turn([["conf.md", "key: hunter2\n"]]);
  await turn([["conf.md", "key: from the keychain\n"]]);
  await press("Add to Pull Request");
  await sheet.locator('[data-act="pr-send"]').waitFor();
  assert.equal(await sheet.locator('[data-act="pr-old"]').count(), 0);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  // with a merge in it the branch goes as it is, older lines too
  for (const args of [["checkout", "-qb", "side"], ["commit", "-q", "--allow-empty", "-m", "side"], ["checkout", "-q", "mun/ada"], ["merge", "-q", "--no-ff", "-m", "bring side in", "side"], ["branch", "-qd", "side"]]) git(folder, ...args);
  await press("Add to Pull Request");
  await sheet.locator('[data-act="pr-old"]', { hasText: "conf.md" }).click();
  await sheet.locator(".diff .add", { hasText: "hunter2" }).waitFor();
  await sheet.locator('[data-act="pr-old"]').scrollIntoViewIfNeeded();
  await snap("pr-7-older");
  await sheet.getByRole("button", { name: "Show All 211" }).focus();
  await snap("pr-8-long");
  await page.keyboard.press("Enter");
  await sheet.locator('[data-act="pr-files"]').waitFor({ state: "detached" });
  assert.equal(await sheet.locator('[data-act="pr-diff"]').count(), 211);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.n), "200");
  await page.keyboard.press("Enter");
  await sheet.locator(".diff .add").nth(1).waitFor();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  // closed before the rest of the files came
  await page.route("**/pr/*/files", async (r) => {
    await new Promise((done) => setTimeout(done, 500));
    await r.continue();
  });
  await press("Add to Pull Request");
  const came = page.waitForResponse("**/pr/*/files");
  await sheet.getByRole("button", { name: "Show All 211" }).click();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await came;
  await page.waitForTimeout(100);
  assert.doesNotMatch(await page.innerText("#toast"), /null/);
});

test("the page threw no errors", () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
