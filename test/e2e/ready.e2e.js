import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-ready-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-ready-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const KEY = "q7Zk2mXw9RtY4bNc8LpV";
const errors = [];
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
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => (await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json(), [method, url, data]);

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

const visit = (a) => page.evaluate((id) => (location.hash = `#/agent/${id}`), a.id);

test.before(async () => {
  gh = await fakeGithub();
  gh.add("me/shop", { private: false });
  gh.issues["me/shop#7"] = { title: "The total is wrong", body: "It adds tax twice.", user: { login: "bob" } };
  fs.mkdirSync(work, { recursive: true });
  for (const [f, text] of Object.entries({ "total.js": "exports.total = 1\n", ".gitignore": ".env*\nnode_modules/\n", "package-lock.json": '{ "name": "shop", "version": "1.0.0", "lockfileVersion": 3, "requires": true, "packages": { "": { "name": "shop", "version": "1.0.0" } } }\n', "package.json": '{ "name": "shop", "version": "1.0.0" }\n' })) fs.writeFileSync(path.join(work, f), text);
  git(work, "init", "-q", "-b", "main");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "first");
  git(work, "push", "-q", gh.dir("me/shop"), "main");
  git(work, "remote", "add", "origin", "https://github.com/me/shop.git");
  git(work, "branch", "fix/total");
  fs.writeFileSync(path.join(work, ".env"), `STRIPE_KEY=${KEY}\nPORT=3000\n`);
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  sheet = page.locator("#sheet .sheet");
  await page.waitForLoadState("domcontentloaded");
  await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-ready-e2e-112233" });
  await page.evaluate(() => (location.hash = "#/agents"));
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

test("a new agent with no repo shows nothing about branches or files", async () => {
  await page.locator('#main [data-act="add-agent"]').first().click();
  await sheet.locator(".extra summary").click();
  assert.equal(await sheet.locator(".ready").isVisible(), false);
  await snap("ready-0-no-repo");
});

test("a repo brings up the branch, its hidden files and a setup command", async () => {
  await sheet.locator('input[name="name"]').fill("Ada");
  await sheet.locator('input[name="model"]').fill("claude-test");
  await sheet.locator('input[name="repo"]').fill(work);
  const tick = sheet.getByRole("checkbox", { name: ".env", exact: true });
  await tick.waitFor();
  assert.equal(await tick.isChecked(), false);
  assert.equal(await sheet.locator('input[name="branch"]').getAttribute("placeholder"), "mun/ada");
  await sheet.locator('input[name="branch"]').fill("fix/total");
  await sheet.getByText("fix/total-2").waitFor();
  await tick.check();
  await sheet.getByRole("button", { name: "Use npm ci" }).click();
  assert.equal(await sheet.locator(".ready-setup").inputValue(), "npm ci");
  await sheet.locator('input[name="branch"]').scrollIntoViewIfNeeded();
  await sheet.locator(".ready-setup").scrollIntoViewIfNeeded();
  await snap("ready-1-form");
  await sheet.locator(".extra summary").click();
  await sheet.getByText("fix/total, Copies .env, Runs npm ci").waitFor();
  await snap("ready-2-closed");
});

test("the agent starts with the files there and the setup done", async () => {
  mock.queue.by.Ada = [[{ tool: "read_file", input: { path: ".env" } }], [{ tool: "write_file", input: { path: "total.js", content: "exports.total = 2\n" } }], [{ text: "Fixed." }]];
  await sheet.getByRole("button", { name: "Create Agent" }).click();
  await page.locator(".git-setup").getByText("done").waitFor({ timeout: 60000 });
  await page.locator('form[data-form="say"] textarea').fill("Fix the total");
  await page.locator('form[data-form="say"] textarea').press("Enter");
  await page.getByText("Fixed.").first().waitFor();
  await page.locator(".ev-tool", { hasText: ".env" }).first().locator("summary").click();
  await page.getByText("STRIPE_KEY=[key hidden]").waitFor();
  assert.equal((await page.content()).includes(KEY), false);
  assert.equal(JSON.stringify(mock.seen).includes(KEY), false);
  await page.locator(".commit").getByText("edit total.js").or(page.locator(".commit").getByText("write total.js")).first().waitFor();
  await snap("ready-3-agent");
  const { agents } = await api("GET", "/api/state");
  const a = agents.find((a) => a.name === "Ada");
  assert.equal(a.git.branch, "fix/total-2");
  assert.equal(git(work, "diff", "--name-only", "main...fix/total-2"), "total.js");
  assert.equal(git(work, "status", "--porcelain"), "");
});

test("an issue link remembers it all and takes a branch name", async () => {
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.getByRole("button", { name: "Fix an Issue" }).click();
  await sheet.locator('input[name="link"]').fill("https://github.com/me/shop/issues/7");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.getByText("Copies .env, Runs npm ci").waitFor();
  await snap("ready-4-issue");
  await sheet.locator(".extra summary").click();
  assert.equal(await sheet.locator('input[name="branch"]').getAttribute("placeholder"), "mun/issue-7");
  assert.equal(await sheet.getByRole("checkbox", { name: ".env", exact: true }).isChecked(), true);
  await sheet.locator('input[name="branch"]').fill("tax bug");
  await sheet.getByText("tax-bug").waitFor();
  await sheet.locator('input[name="model"]').fill("claude-test");
  mock.queue.by["Issue 7"] = [[{ text: "Nothing to change." }]];
  await sheet.getByRole("button", { name: "Start Agent" }).click();
  await page.getByText("Nothing to change.").first().waitFor({ timeout: 60000 });
  const a = (await api("GET", "/api/state")).agents.find((a) => a.name === "Issue 7");
  assert.deepEqual([a.git.branch, a.ready[0].state, a.ready[0].files], ["tax-bug", "ok", [".env"]]);
});

test("a setup that fails says why and can run again", async () => {
  const repo = path.join(path.dirname(work), "broken");
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, "setup.js"), "console.error('left-pad is gone'); process.exit(1)\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "first");
  const keyId = (await api("GET", "/api/state")).keys.find((k) => k.label === "mine").id;
  const a = await api("POST", "/api/agents", { keyId, name: "Bob", model: "claude-test", repo, ready: [{ folder: repo, setup: "node setup.js" }] });
  await visit(a);
  await page.locator(".git-setup").getByText("failed").waitFor();
  await page.getByText("The setup command failed, so Bob's folder may be missing something").waitFor();
  await page.locator(".ev-tool", { hasText: "node setup.js" }).locator("summary").click();
  await page.getByText("left-pad is gone").waitFor();
  await snap("ready-5-failed");
  fs.writeFileSync(path.join(a.folder, "setup.js"), "console.log('fine')\n");
  await page.locator(".git-setup").getByRole("button", { name: "Run Again" }).click();
  const ask = page.frameLocator("#ask");
  await ask.getByText("Bob wants to run your setup command again, because the repo changed what it does").waitFor();
  await snap("ready-6-ask");
  assert.equal(await ask.getByRole("button", { name: "Allow Always" }).count(), 0);
  await ask.getByRole("button", { name: "Allow", exact: true }).click();
  await page.locator(".git-setup").getByText("done").waitFor();
});

test("what the wall stops shows on the page, and runs without it on a press", async (t) => {
  const { wall, keys } = await api("GET", "/api/state");
  if (wall.status !== "ready") return t.skip("no wall here");
  const out = fs.mkdtempSync(path.join(os.homedir(), ".mun-out-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const repo = path.join(path.dirname(work), "broken");
  const a = await api("POST", "/api/agents", { keyId: keys.find((k) => k.label === "mine").id, name: "Cat", model: "claude-test", repo, ready: [{ folder: repo, setup: `echo x > ${path.join(out, "made")}` }] });
  await visit(a);
  const box = page.locator(".git-setup");
  await box.getByText("mun's wall stopped this command from changing").waitFor();
  await snap("ready-9-wall");
  await box.getByRole("button", { name: "Run without the wall once" }).click();
  await box.getByText("done").waitFor();
  assert.equal(await box.getByRole("button", { name: "Run without the wall once" }).count(), 0);
  assert.ok(fs.existsSync(path.join(out, "made")));
});

test("an agent's page opened too early catches up, and keeps what was typed", async () => {
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Bob");
  await visit(a);
  await page.locator(".git-setup").waitFor({ state: "attached" });
  const early = (id, gone) => page.evaluate(async ([id, gone]) => {
    const [{ app }, { render }] = await Promise.all([import("/state.js"), import("/draw.js")]);
    if (gone) app.agents = app.agents.filter((x) => x.id !== id);
    else for (const r of [app.agents.find((x) => x.id === id)]) app.agents[app.agents.indexOf(r)] = { ...r, git: null, repos: null };
    render();
  }, [id, gone]);
  await early(a.id, true);
  await page.locator("h2", { hasText: "That agent is gone" }).waitFor();
  await api("PATCH", `/api/agents/${a.id}`, { role: "one" });
  await page.locator(".git-setup").waitFor({ state: "attached" });
  await early(a.id, false);
  assert.equal(await page.locator(".git").count(), 0);
  await page.locator(".composer textarea").fill("half a thought");
  await api("PATCH", `/api/agents/${a.id}`, { role: "two" });
  await page.locator(".git-setup").waitFor({ state: "attached" });
  assert.equal(await page.locator(".composer textarea").inputValue(), "half a thought");
  assert.equal(await page.evaluate(() => document.activeElement.name), "text");
  await page.locator(".composer textarea").fill("");
});

test("a race takes a setup command too", async () => {
  await page.evaluate(() => (location.hash = "#/race"));
  await page.locator('select[name="spot"]').selectOption("");
  await page.locator('form[data-form="race"] input[name="folder"]').fill(work);
  await page.locator('form[data-form="race"] .extra summary').click();
  await until(async () => (await page.locator(".ready-setup").inputValue().catch(() => "")) === "npm ci");
  await page.locator('form[data-form="race"] textarea[name="job"]').fill("Say hi");
  await snap("ready-7-race");
  for (const n of ["Ada", "Issue 7"]) mock.queue.by[n] = [[{ text: "hi" }]];
  await page.getByRole("button", { name: "Start Race" }).click();
  const race = await until(async () => (await api("GET", "/api/state")).races.find((r) => r.setup === "npm ci" && r.lanes.every((l) => l.state === "done")), 60000);
  assert.equal(race.lanes.length, 2);
  await page.locator(".lane-feed").getByText("npm ci").first().waitFor();
  await snap("ready-8-race");
});

test("nothing went wrong on the page", () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
