import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-repos-"));
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repos-work-")));
const [shop, server, docs] = ["shop", "server", "docs"].map((n) => path.join(work, n));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let gh;
let app;
let page;
let sheet;
let ada;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const main = (sel, opt) => page.locator("#main").locator(sel, opt);
const box = (name) => page.locator(`.git[data-repo="${name}"]`);
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const call = (method, url, data) => page.evaluate(async ([method, url, data]) => (await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json(), [method, url, data]);
const until = async (fn) => {
  for (let n = 0; n < 200 && !fn(); n++) await new Promise((r) => setTimeout(r, 50));
};
const idle = () => page.waitForFunction(() => !/Working|Thinking|Waiting/i.test(document.querySelector("#live-pill")?.textContent || "Working"));

async function check(at) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity));
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8"));
  assert.deepEqual(await page.evaluate(async (at) => (await window.axe.run(at, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)}`)), at), []);
}

function repo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
  git(dir, "push", "-q", gh.dir(`me/${path.basename(dir)}`), "main");
  git(dir, "remote", "add", "origin", `https://github.com/me/${path.basename(dir)}.git`);
}

test.before(async () => {
  gh = await fakeGithub();
  for (const name of ["me/shop", "me/server"]) gh.add(name);
  repo(shop, { "cart.js": "export const total = (items) => items.length;\n", "index.js": "import './cart.js';\n" });
  repo(server, { "price.js": "exports.price = (id) => 5;\n", "index.js": "require('./price.js');\n" });
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, "shop.md"), "# Shop\n");
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(process.env.CI ? 20000 : 5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  sheet = page.locator("#sheet .sheet");
  await page.waitForLoadState("domcontentloaded");
  await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-repos-112233" });
  await call("POST", "/api/github", { token: gh.token });
  await page.reload();
  await page.locator("#side-agents").waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  gh?.close();
  for (const dir of [home, work]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test("a new agent takes more folders, and a wrong one keeps the form", async () => {
  await go("#/agents");
  await page.locator('[data-act="add-agent"]').first().click();
  await sheet.locator('[name="name"]').fill("Ada");
  await sheet.locator('[name="model"]').fill("claude-test");
  await sheet.locator("details.extra summary").click();
  await sheet.locator('[name="repo"]').fill(shop);
  await sheet.locator('[name="more"]').fill(`${server}\n${path.join(shop, "nope")}`);
  await sheet.locator('[name="more"]').scrollIntoViewIfNeeded();
  await sheet.getByRole("button", { name: "Create Agent" }).click();
  await sheet.locator(".err", { hasText: "There's no folder at" }).waitFor();
  assert.deepEqual((await call("GET", "/api/state")).agents, []);
  await sheet.locator('[name="more"]').fill(server);
  await snap("repos-1-new");
  await sheet.getByRole("button", { name: "Create Agent" }).click();
  await sheet.waitFor({ state: "hidden" });
  await box("server").getByText("nothing new since main").waitFor();
  await box("shop").getByText("nothing new since main").waitFor();
  ada = (await page.evaluate(() => location.hash)).split("/")[2];
  await main("#files", { hasText: "price.js" }).waitFor();
});

test("a job in both shows which one each path is in", async () => {
  mock.queue.by.Ada = [
    [{ tool: "write_file", input: { path: "shop:cart.js", content: "export const total = (items) => items.reduce((sum, i) => sum + i.price, 0);\n" } }],
    [{ tool: "write_file", input: { path: "server:price.js", content: "exports.price = (id) => 7;\n" } }],
    [{ tool: "run_command", input: { command: "echo ok> done.txt", repo: "server", reason: "Checks the server" } }],
    [{ text: "The cart adds up prices now, and the server sends them." }],
  ];
  await main('.composer [name="text"]').fill("Add up the prices");
  await main(".composer .send").click();
  const ask = page.frameLocator("#ask").locator("body");
  await ask.getByText("Ada wants to run a command in server").waitFor();
  await snap("repos-2-ask");
  await ask.getByRole("button", { name: "Allow Always" }).click();
  await main("#feed", { hasText: "the server sends them" }).waitFor();
  await idle();
  await box("server").getByText("2 commits ahead").waitFor();
  await box("shop").getByText("1 commit ahead").waitFor();
  const feed = await main("#feed").innerText();
  for (const t of ["shop:cart.js", "server:price.js", "server: echo ok> done.txt"]) assert.ok(feed.includes(t), t);
  assert.match(await main("#rules").innerText(), /in server/);
  await snap("repos-3-panel");
  await check(".panel");
});

test("each repo gets its own pull request", async () => {
  await box("server").getByRole("button", { name: "Open Pull Request" }).click();
  await sheet.locator('[data-act="pr-send"]').waitFor();
  const text = await sheet.innerText();
  assert.match(text, /me\/server/);
  assert.match(text, /server:price\.js/);
  assert.doesNotMatch(text, /cart\.js/);
  await sheet.locator('[data-file="server:price.js"]').click();
  await sheet.locator(".diff .add", { hasText: "=> 7" }).waitFor();
  await snap("repos-4-pr");
  await sheet.locator('[data-act="pr-send"]').click();
  await sheet.waitFor({ state: "hidden" });
  await box("server").getByText("Pull request #1").waitFor();
  assert.equal(await box("shop").getByText("Pull request #").count(), 0);
  await box("shop").getByRole("button", { name: "Open Pull Request" }).click();
  await sheet.locator('[data-act="pr-send"]').click();
  await sheet.waitFor({ state: "hidden" });
  await box("shop").getByText("Pull request #").waitFor();
  assert.deepEqual(gh.pulls.map((p) => p.repo), ["me/server", "me/shop"]);
  for (const [name, dir] of [["me/server", server], ["me/shop", shop]]) assert.equal(git(gh.dir(name), "rev-parse", "mun/ada"), git(dir, "rev-parse", "mun/ada"));
});

test("a comment on a branch line says its repo", async () => {
  await box("server").getByRole("link", { name: "See Changes" }).click();
  await main("#branch-line", { hasText: "in server" }).waitFor();
  await main("mun-lines .ln .txt", { hasText: "=> 7" }).click();
  await main("mun-lines form textarea, mun-lines textarea").first().fill("Read it from the database");
  await main("mun-lines").getByRole("button", { name: "Add Comment" }).click();
  await main("mun-lines .note", { hasText: "Read it from the database" }).waitFor();
  await snap("repos-5-branch");
  await go(`#/agent/${ada}/changes`);
  await main(".notes .note, .notes li, mun-notes", { hasText: "server:price.js" }).first().waitFor();
  await call("DELETE", `/api/agents/${ada}/comments/${(await call("GET", `/api/agents/${ada}/comments`)).comments[0].id}`);
});

test("one undo puts back the job in both repos", async () => {
  await go(`#/agent/${ada}/changes`);
  await main(".change", { hasText: "server:price.js" }).first().waitFor();
  await snap("repos-6-changes");
  let asked = "";
  page.once("dialog", (d) => ((asked = d.message()), d.accept()));
  await main('[data-act="undo-job"]').click();
  await main(".change .tag", { hasText: "Undone" }).nth(2).waitFor();
  assert.equal(asked, 'Undo 3 changes in shop and server? That\'s everything since "Add up the prices".');
  await until(() => [shop, server].every((d) => git(d, "log", "-1", "--format=%s", "mun/ada") === "undo"));
  assert.equal(git(shop, "show", "mun/ada:cart.js"), "export const total = (items) => items.length;");
  assert.equal(git(server, "show", "mun/ada:price.js"), "exports.price = (id) => 5;");
  assert.throws(() => git(server, "show", "mun/ada:done.txt"));
  await main('[data-act="undo-job"]').click();
  await page.locator("#toast, .toast", { hasText: "nothing left to undo" }).first().waitFor();
});

test("a folder without git goes in and out", async () => {
  await go(`#/agent/${ada}`);
  await main('[data-act="add-folder"]').click();
  await sheet.locator('[name="folder"]').fill(shop);
  await sheet.getByRole("button", { name: "Add Folder" }).click();
  await sheet.locator(".err", { hasText: "already works in" }).waitFor();
  await sheet.locator('[name="folder"]').fill(docs);
  await snap("repos-7-add");
  await check("#sheet");
  await sheet.getByRole("button", { name: "Add Folder" }).click();
  await sheet.waitFor({ state: "hidden" });
  await main("#files", { hasText: "shop.md" }).waitFor();
  assert.equal(await box("docs").count(), 0);
  for (const name of ["docs", "server"]) {
    page.once("dialog", (d) => d.accept());
    await main(`[data-act="drop-folder"][data-repo="${name}"]`).click();
    await main(`[data-act="drop-folder"][data-repo="${name}"]`).waitFor({ state: "detached" });
  }
  await main("#git").waitFor();
  assert.equal(fs.readFileSync(path.join(docs, "shop.md"), "utf8"), "# Shop\n");
  assert.ok(git(server, "branch").includes("mun/ada"));
  assert.equal((await call("GET", "/api/state")).agents[0].more, undefined);
  assert.deepEqual(errors.filter((e) => !/400/.test(e)), []);
});
