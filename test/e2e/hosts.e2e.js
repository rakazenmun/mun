import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { fakeGitlab } from "../fake-hosts.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-hosts-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-hosts-work-"))), "app");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let gl;
let app;
let page;
let sheet;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();

test.before(async () => {
  gl = await fakeGitlab();
  gl.add("team/web/app", { open: true });
  gl.issues["team/web/app#7"] = { title: "Dates sort in the wrong order", description: "Year first.", author: { username: "bob" } };
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "a.txt"), "one\ntwo\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "first");
  git("push", "-q", gl.dir("team/web/app"), "main");
  git("remote", "add", "origin", `${gl.url}/team/web/app.git`);
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: "http://127.0.0.1:9", MUN_GH_BIN: "" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
  sheet = page.locator("#sheet .sheet");
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const key = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-hosts-e2e-112233" });
    await post("/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  });
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.reload();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  await gl?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test("a link to your own GitLab asks for its address, and you type it", async () => {
  await page.locator('[data-act="issue"]').first().click();
  await sheet.locator('[name="link"]').fill(`${gl.url}/team/web/app/-/issues/7`);
  await sheet.locator(".btn.blue").click();
  await sheet.locator("h2", { hasText: "Add a Git Server" }).waitFor();
  await snap("1-add-server");
  assert.equal(gl.hits.length, 0);
  assert.equal(await sheet.locator('[name="url"]').inputValue(), "");
  assert.equal(await sheet.locator('[name="kind"]').inputValue(), "gitlab");
  await sheet.locator('[name="url"]').fill(gl.url);
  await sheet.locator('[name="token"]').fill("glpat-wrong-token");
  await sheet.locator(".btn.blue").click();
  await sheet.locator(".err", { hasText: "GitLab turned down this token." }).waitFor();
  await snap("2-wrong-token");
  await sheet.locator('[name="token"]').fill(gl.token);
  await sheet.locator(".btn.blue").click();
  await sheet.locator("h2", { hasText: "Issue #7 in team/web/app" }).waitFor();
  await snap("3-issue");
});

test("the agent's page speaks of merge requests, and one opens only on your press", async () => {
  mock.queue.by["Issue 7"] = [[{ tool: "edit_file", input: { path: "a.txt", old: "two", new: "2" } }], [{ tool: "send_message", input: { to: "user", text: "Year first now." } }]];
  await sheet.locator('[name="folder"]').fill(work);
  await sheet.locator('[name="model"]').fill("claude-test");
  await sheet.locator(".btn.blue").click();
  const box = page.locator("#git");
  await box.locator('[data-act="pr"]', { hasText: "Open Merge Request" }).waitFor();
  await page.waitForFunction(() => /answered/i.test(document.querySelector("main, #app, body").textContent));
  await snap("4-branch");
  await box.locator('[data-act="pr"]').click();
  await sheet.locator("h2", { hasText: "Open a Merge Request" }).waitFor();
  await sheet.locator('[name="title"]').waitFor();
  await snap("5-open");
  const text = await sheet.textContent();
  assert.match(text, /This is all that goes to GitLab, and nothing is sent until you press Open Merge Request\./);
  assert.match(text, /team\/web\/app on 127\.0\.0\.1:\d+ · Public, so anyone can see this/);
  assert.doesNotMatch(text, /GitHub|pull request/i);
  assert.equal(gl.pulls.length, 0);
  await page.waitForTimeout(600);
  await sheet.locator('[data-act="pr-send"]').click();
  await box.locator("a", { hasText: "Merge request !1" }).waitFor();
  assert.equal(gl.pulls.length, 1);
  assert.equal(await box.locator("a", { hasText: "Merge request !1" }).getAttribute("href"), `${gl.url}/team/web/app/-/merge_requests/1`);
});

test("a failed job and a comment go to the agent after you read them", async () => {
  const m = gl.pulls[0];
  m.pipe = {};
  gl.jobs = [{ id: 31, name: "unit <b>", status: "failed" }, { id: 32, name: "lint", status: "success" }];
  gl.logs = { 31: "section_start:2:step_script\r\x1b[0K\x1b[32;1m$ npm test\x1b[0;m\nexpected 2024-12-26\nsection_end:3:step_script\r\x1b[0K\nERROR: Job failed: exit code 1\n" };
  m.talks = [{ id: "d1", notes: [{ id: 1, body: "Add a test?", author: { id: 41, username: "ann" }, created_at: "2026-12-20T10:00:00Z" }] }];
  gl.team = [{ id: 41, access_level: 30 }];
  m.updated_at = new Date(Date.now() + 2000).toISOString();
  const box = page.locator("#git");
  await box.locator('[data-act="pr-check"]').click();
  await box.locator("text=1 of 2 checks failed").waitFor();
  await snap("6-now");
  await box.locator('[data-act="pr-fix"]').click();
  await sheet.locator("h2", { hasText: "Fix Merge Request !1" }).waitFor();
  await snap("7-fix");
  await sheet.locator(".btn.blue").click();
  await sheet.locator("pre", { hasText: "expected 2024-12-26" }).waitFor();
  assert.match(await sheet.textContent(), /Nothing goes to GitLab\./);
  await snap("8-read");
  await sheet.locator('[data-act="close"], [data-act="pr-back"]').first().click();
  await page.keyboard.press("Escape");
});

test("Forget Token signs out of that server, and the sheet asks only for a token again", async () => {
  mock.queue.by["Issue 7"] = [[{ tool: "write_file", input: { path: "b.txt", content: "b" } }], [{ text: "ok" }]];
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/chat", { method: "POST", headers, body: JSON.stringify({ to: "Issue 7", text: "go" }) });
  });
  const box = page.locator("#git");
  await box.locator('[data-act="pr"]', { hasText: "Add to Merge Request" }).waitFor();
  await page.waitForTimeout(500);
  await box.locator('[data-act="pr"]').click();
  await sheet.locator('[data-act="pr-out"]').click();
  await sheet.locator("h2", { hasText: "Sign In to GitLab" }).waitFor();
  await snap("9-sign-in");
  assert.equal(await sheet.locator('[name="url"]').getAttribute("type"), "hidden");
  assert.equal(await sheet.locator("a.link").getAttribute("href"), `${gl.url}/-/user_settings/personal_access_tokens`);
  assert.equal(JSON.stringify(fs.readFileSync(path.join(home, "hosts.json"), "utf8")).includes(gl.token), false);
  assert.deepEqual(errors, []);
});

test("a second repo on GitHub keeps GitHub's words beside the GitLab one", async () => {
  const other = path.join(path.dirname(work), "site");
  fs.cpSync(work, other, { recursive: true });
  execFileSync("git", ["-C", other, "remote", "set-url", "origin", "https://github.com/me/site.git"]);
  await page.evaluate(async (folder) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch(`/api/agents/${location.hash.split("/")[2]}/folders`, { method: "POST", headers, body: JSON.stringify({ folder }) });
  }, other);
  await sheet.locator('[data-act="close"]').first().click();
  mock.queue.by["Issue 7"] = [[{ tool: "write_file", input: { path: "site:c.txt", content: "c" } }], [{ text: "ok" }]];
  await page.evaluate(async () => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    await fetch("/api/chat", { method: "POST", headers, body: JSON.stringify({ to: "Issue 7", text: "go" }) });
  });
  await page.reload();
  const site = page.locator('.git[data-repo="site"]');
  await site.locator('[data-act="pr"]', { hasText: "Open Pull Request" }).waitFor();
  await page.locator('.git[data-repo="app"] [data-act="pr"]', { hasText: "Merge Request" }).waitFor();
  await snap("10-two-services");
  await site.locator('[data-act="pr"]').click();
  await sheet.locator("h2", { hasText: "Sign In to GitHub" }).waitFor();
  assert.deepEqual(errors, []);
});
