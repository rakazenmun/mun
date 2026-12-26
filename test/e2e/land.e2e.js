import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-land-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-land-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;
let ada;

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

test.before(async () => {
  fs.mkdirSync(work, { recursive: true });
  git(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) git(work, "config", k, v);
  fs.writeFileSync(path.join(work, "price.js"), "export const total = (items) => items.length;\n");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "feat: first prices");
  mock = await mockServer();
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  const { id } = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-land-e2e-1" });
  ada = await api("POST", "/api/agents", { keyId: id, name: "Ada", model: "claude-test", repo: work, full: true });
  mock.queue.anthropic = [
    [{ tool: "edit_file", input: { path: "price.js", old: "items.length", new: "items.reduce((n, i) => n + i.price, 0)" } }],
    [{ tool: "write_file", input: { path: "price.test.js", content: "// test\n" } }],
    [{ tool: "write_file", input: { path: "scratch.txt", content: "notes to self\n" } }],
    [{ text: "The total adds up the prices now." }],
  ];
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate((h) => (location.hash = h), `#/agent/${ada.id}`);
  const say = page.locator('.composer textarea[name="text"]');
  await say.fill("Could you fix the total so it adds up the prices? It counts items.");
  await say.press("Enter");
  await page.getByText("The total adds up the prices now.").first().waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
});

const sheet = () => page.locator("#sheet .sheet");
const box = () => page.locator(".git");

test("merging asks once, as one commit with a title from what you asked", async () => {
  await box().getByText("3 commits ahead of main").waitFor();
  await box().locator('[data-act="merge"]').click();
  await sheet().getByText("Merge into main").waitFor();
  assert.equal(await sheet().locator('input[name="title"]').inputValue(), "fix: the total so it adds up the prices");
  assert.equal(await page.evaluate(() => document.activeElement.name), "title");
  assert.equal(git(work, "rev-list", "--count", "main"), "1");
  await snap("land-1-sheet");
  await sheet().locator(".seg button", { hasText: "All 3 Commits" }).click();
  assert.equal(await sheet().locator('input[name="title"]').isVisible(), false);
  assert.equal(await sheet().locator('input[name="in"]').first().isDisabled(), true);
  await snap("land-2-all");
  await sheet().locator(".seg button", { hasText: "One Commit" }).click();
  await sheet().locator("label", { hasText: "scratch.txt" }).locator("input").uncheck();
  await sheet().locator('input[name="title"]').fill("fix: add up the prices");
  await sheet().locator('input[name="title"]').press("Enter");
  await sheet().waitFor({ state: "detached" });
  assert.equal(git(work, "log", "--format=%an %s"), "Me fix: add up the prices\nMe feat: first prices");
  assert.deepEqual(fs.readdirSync(work).sort(), [".git", "price.js", "price.test.js"]);
  await box().getByText("1 commit ahead of main").waitFor();
  assert.ok(fs.existsSync(path.join(ada.folder, "scratch.txt")));
});

test("undo puts main and the branch back", async () => {
  await box().getByText(/Merged into main as/).waitFor();
  await snap("land-3-merged");
  await box().locator('[data-act="unmerge"]').click();
  await box().getByText("3 commits ahead of main").waitFor();
  assert.equal(git(work, "rev-list", "--count", "main"), "1");
  assert.deepEqual(fs.readdirSync(work).sort(), [".git", "price.js"]);
});

test("the choice between one commit and all of them sticks", async () => {
  await box().locator('[data-act="merge"]').click();
  await sheet().locator(".seg button", { hasText: "All 3 Commits" }).click();
  await sheet().getByRole("button", { name: "Cancel" }).click();
  await box().locator('[data-act="merge"]').click();
  assert.equal(await sheet().locator(".seg button.on").innerText(), "All 3 Commits");
  await sheet().getByRole("button", { name: "Merge", exact: true }).click();
  await sheet().waitFor({ state: "detached" });
  assert.equal(git(work, "rev-list", "--count", "main"), "5");
  assert.deepEqual(errors, []);
});

test("the page for conflicts opens after a merge in the same window", async () => {
  mock.queue.anthropic = [[{ tool: "edit_file", input: { path: "price.js", old: "n + i.price", new: "n + i.price * i.count" } }], [{ text: "It counts them too now." }]];
  const say = page.locator('.composer textarea[name="text"]');
  await say.fill("Count how many there are of each");
  await say.press("Enter");
  await page.getByText("It counts them too now.").first().waitFor();
  fs.writeFileSync(path.join(work, "price.js"), fs.readFileSync(path.join(work, "price.js"), "utf8").replace("n + i.price", "n + i.cost"));
  git(work, "commit", "-qam", "cost");
  mock.queue.anthropic = [[{ text: "I don't know which one is right." }]];
  await page.evaluate(() => (location.hash = "#/dashboard"));
  await page.evaluate((h) => (location.hash = h), `#/agent/${ada.id}`);
  await page.locator('[data-act="mg-fix"]').first().click({ timeout: 30000 });
  await page.locator("#mg-files .mg-clash").first().waitFor({ timeout: 30000 });
  await snap("land-4-conflict");
  assert.deepEqual(errors, []);
});
