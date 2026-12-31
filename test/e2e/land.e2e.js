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
let answer = () => {};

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
    [{ text: "The total adds up the prices now." }],
  ];
  mock.queue.check = () => new Promise((done) => (answer = done));
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate((h) => (location.hash = h), `#/agent/${ada.id}`);
  const say = page.locator('.composer textarea[name="text"]');
  await say.fill("Could you fix the total so it adds up the prices? It counts items.");
  await say.press("Enter");
  await page.getByText("The total adds up the prices now.").first().waitFor();
  // git keeps whole seconds, and that's how mun tells which commit belongs to which message
  await new Promise((r) => setTimeout(r, 1100));
  mock.queue.anthropic = [[{ tool: "write_file", input: { path: "scratch.txt", content: "notes to self\n" } }], [{ tool: "run_command", input: { command: "node -e \"require('fs').writeFileSync('shop.db', Buffer.from([0, 1, 2]))\"", reason: "try it" } }], [{ text: "I wrote some notes." }]];
  await say.fill("Keep some notes about the prices too");
  await say.press("Enter");
  await page.getByText("I wrote some notes.").first().waitFor();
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

const row = (name) => sheet().locator("label.fix", { hasText: name });
const titles = () => sheet().locator('input[name="titles"]').evaluateAll((all) => all.map((i) => i.value));

test("the title is there at once, and better words take its place until you type", async () => {
  await box().getByText("4 commits ahead of main").waitFor();
  await box().locator('[data-act="merge"]').click();
  const title = sheet().locator('input[name="title"]');
  await title.waitFor();
  assert.equal(await title.inputValue(), "fix: the total so it adds up the prices");
  assert.equal(await page.evaluate(() => document.activeElement.name), "title");
  await sheet().getByText("Writing the title from the change").waitFor();
  assert.deepEqual([await row("shop.db").locator("input").isChecked(), await row("price.js").locator("input").isChecked()], [false, true]);
  await row("it's a database").waitFor();
  await snap("land-1-sheet");
  assert.equal(git(work, "rev-list", "--count", "main"), "1");
  await sheet().locator('[name="text"]').fill("My own words.");
  answer(JSON.stringify({ title: "fix: add up prices, not items", text: "The total counted items.", titles: ["fix: add up prices, not items", "docs: keep notes about the prices"] }));
  await sheet().getByText("claude-test wrote this from the change").waitFor();
  assert.deepEqual([await title.inputValue(), await sheet().locator('[name="text"]').inputValue()], ["fix: add up prices, not items", "My own words."]);
  await snap("land-2-words");
});

test("merging puts one commit of yours on main and leaves out what has no tick", async () => {
  await row("scratch.txt").locator("input").uncheck();
  await sheet().locator('input[name="title"]').fill("fix: add up the prices");
  await sheet().locator('input[name="title"]').press("Enter");
  await sheet().waitFor({ state: "detached" });
  assert.equal(git(work, "log", "--format=%an %s%n%b"), "Me fix: add up the prices\nMy own words.\n\nMe feat: first prices");
  assert.deepEqual(fs.readdirSync(work).sort(), [".git", "price.js", "price.test.js"]);
  await box().getByText("You left scratch.txt and shop.db out, so only this branch has them.").waitFor();
  assert.ok(fs.existsSync(path.join(ada.folder, "scratch.txt")));
  await snap("land-3-merged");
});

test("undo puts main and the branch back, and your ticks stay", async () => {
  await box().getByText(/Merged into main as/).waitFor();
  await box().locator('[data-act="unmerge"]').click();
  await box().getByText("4 commits ahead of main").waitFor();
  assert.equal(git(work, "rev-list", "--count", "main"), "1");
  assert.deepEqual(fs.readdirSync(work).sort(), [".git", "price.js"]);
  await box().locator('[data-act="merge"]').click();
  await row("you left it out before").first().waitFor();
  assert.equal(await row("scratch.txt").locator("input").isChecked(), false);
  answer("no words");
});

test("it can be one commit for each thing you asked, with a title you can change", async () => {
  await row("scratch.txt").locator("input").check();
  await sheet().locator(".seg button", { hasText: "2 Commits" }).click();
  assert.equal(await sheet().locator('input[name="title"]').isVisible(), false);
  assert.deepEqual(await titles(), ["fix: the total so it adds up the prices", "chore: keep some notes about the prices too"]);
  await snap("land-4-steps");
  await sheet().getByRole("button", { name: "Cancel" }).click();
  await box().locator('[data-act="merge"]').click();
  assert.equal(await sheet().locator(".seg button.on").innerText(), "2 Commits");
  answer("no words");
  await row("scratch.txt").locator("input").check();
  await sheet().locator('input[name="titles"]').nth(1).fill("docs: notes about the prices");
  await sheet().getByRole("button", { name: "Merge", exact: true }).click();
  await sheet().waitFor({ state: "detached" });
  assert.equal(git(work, "log", "--format=%an %s"), "Me docs: notes about the prices\nMe fix: the total so it adds up the prices\nMe feat: first prices");
  assert.equal(git(work, "show", "--format=", "--name-only", "main~1"), "price.js\nprice.test.js");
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
  const was = await page.evaluate(() => [innerWidth, innerHeight]);
  await page.setViewportSize({ width: 735, height: 811 });
  const wide = await page.locator("#mg-files .mg-sides .diff").first().evaluate((el) => el.clientWidth);
  assert.ok(wide > 300, `${wide} to read each version in`);
  await page.setViewportSize({ width: was[0], height: was[1] });
  assert.deepEqual(errors, []);
});
