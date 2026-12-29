import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-merge-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-merge-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;
let ada;

async function snap(name, more = {}) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), ...more }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  return (await fetch(url, { method, headers, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const put = (dir, files) => {
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
  git(dir, "add", "-A");
};
const press = async (el) => {
  await el.waitFor();
  await page.waitForTimeout(600);
  await el.click();
};

const price = (more = {}) => `import { rates } from "./rates.js";

export const version = "${more.version || "1.4.0"}";

export function total(items${more.args || ""}) {
${more.total || `  let sum = 0;
  for (const i of items) sum += i.price * i.count;
  return sum;`}
}

export function tax(sum, place) {
  return sum * rates[place];
}
${more.end || ""}`;
const check = `import { total } from "./price.js";
const got = total([{ price: 10, count: 2 }], 5);
if (got !== 15) {
  console.log("total is " + got + ", not 15");
  process.exit(1);
}
console.log("1 test passed");
`;
const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test.before(async () => {
  fs.mkdirSync(work, { recursive: true });
  git(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) git(work, "config", k, v);
  put(work, { "price.js": price(), "rates.js": "export const rates = { ca: 0.0725 };\n", "logo.png": dot, "old.md": "# Old notes\n", "test.js": "console.log('1 test passed');\n", "package.json": '{ "name": "shop", "type": "module", "scripts": { "test": "node test.js" } }\n' });
  git(work, "commit", "-qm", "first");
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  const { id } = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-merge-e2e-1" });
  ada = await api("POST", "/api/agents", { keyId: id, name: "Ada", model: "claude-test", repo: work, full: true });
  await api("POST", "/api/agents", { keyId: id, name: "Bo", model: "claude-test" });
  fs.renameSync(path.join(ada.folder, "old.md"), path.join(ada.folder, "shipping.txt"));
  put(ada.folder, { "price.js": price({ version: "1.5.0", args: ", off = 0", total: "  return items.reduce((n, i) => n + i.price * i.count, 0) - off;", end: "\nexport const cents = (n) => Math.round(n * 100);\n" }), "test.js": check, "shipping.txt": "Orders leave on Mondays.\n", "logo.png": Buffer.concat([dot, Buffer.from([1])]) });
  git(ada.folder, "commit", "-qm", "Add a discount");
  put(work, { "price.js": price({ version: "2.0.0", total: "  let sum = 0;\n  for (const i of items) if (!i.gift) sum += i.price * i.count;\n  return sum;", end: "\nexport const dollars = (n) => `$${n.toFixed(2)}`;\n" }), "old.md": "# Old notes\n\nStill true.\n", "logo.png": Buffer.concat([dot, Buffer.from([2])]) });
  git(work, "commit", "-qm", "Skip gifts in the total");
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
});

const answer = (...conflicts) => [{ text: JSON.stringify({ conflicts: conflicts.map((c, i) => ({ n: i + 1, a: "x", b: "y", text: "", ...c })) }) }];

test("the git box names the files that clash and one press starts the fix", async () => {
  const said = answer({ take: "unsure", why: "Both raised the version, to 1.5.0 and to 2.0.0. I can't tell which one you want." }, { take: "mix", text: "export function total(items, off = 0) {\n  return items.reduce((n, i) => (i.gift ? n : n + i.price * i.count), 0) - off;", why: "Kept the shorter sum with the discount, and gifts are skipped in it." }, { take: "B then A", why: "Two new helpers that don't touch each other, so both stay." });
  mock.queue.anthropic = [said, said];
  await go(`#/agent/${ada.id}`);
  const box = page.locator(".git");
  await box.getByText("It conflicts with main in logo.png, old.md, and price.js").waitFor();
  assert.equal(await box.locator('[data-act="merge"]').count(), 0);
  await snap("1-git-box");
  await press(box.locator('[data-act="mg-fix"]'));
  await page.waitForURL(/#\/merge\/\w+$/);
  await page.locator("#mg-line", { hasText: "4 of 5 conflicts left for you to look at." }).waitFor();
  await page.locator(".mg-clash").first().waitFor();
  await snap("2-page");
  for (const n of [1, 2, 3, 4]) {
    await page.locator(".mg-clash").nth(n).scrollIntoViewIfNeeded();
    await snap(`2-page-${n}`);
  }
});

test("you pick what mun leaves to you, and the test runs once nothing is left", async () => {
  assert.equal(await page.locator('[data-act="mg-keep"]').isDisabled(), true);
  const picks = page.locator(".mg-file");
  await press(picks.locator('[data-file="logo.png"][data-pick="theirs"]'));
  await press(picks.locator('[data-file="old.md"][data-pick="theirs"]'));
  await page.locator("#mg-line", { hasText: "2 of 5" }).waitFor();
  await press(picks.getByRole("button", { name: "Looks Right" }));
  await page.locator("#mg-line", { hasText: "1 of 5" }).waitFor();
  await press(picks.locator('[data-file="price.js"][data-n="1"][data-act="mg-edit"]'));
  await page.locator('.sheet textarea[name="text"]').fill('export const version = "2.1.0";');
  await page.waitForTimeout(500);
  await snap("3-edit");
  await page.locator(".sheet .btn.blue").click();
  await page.locator("#mg-test", { hasText: "Passed" }).waitFor();
  await page.locator("#mg-line", { hasText: "All 5 conflicts are settled" }).waitFor();
  await page.locator("h1").scrollIntoViewIfNeeded();
  await snap("4-ready");
  await go("#/dashboard");
  await page.locator(".needs", { hasText: "Look at them and merge" }).waitFor();
  await page.goBack();
});

test("a page that can't load its files says so and tries again when you ask", async () => {
  await page.locator(".mg-clash").first().waitFor();
  await page.waitForTimeout(1500);
  const hash = await page.evaluate(() => location.hash);
  await page.evaluate(() => {
    window.real = window.fetch;
    window.fetch = (url, o) => (/merges\/\w+$/.test(url) ? new Promise((done, no) => setTimeout(() => no(new TypeError("gone")), 4500)) : window.real(url, o));
  });
  await go("#/agents");
  await page.locator("h1", { hasText: "Agents" }).waitFor();
  await go(hash);
  await page.locator("#mg-files", { hasText: "Still reading both sides of 3 files" }).waitFor();
  await page.locator("#mg-files", { hasText: "Couldn't reach mun" }).waitFor();
  await page.evaluate(() => (window.fetch = window.real));
  await page.locator('[data-act="mg-load"]').click();
  await page.locator(".mg-clash").first().waitFor();
});

test("nothing is merged until you say so, and then all of it is", async () => {
  assert.equal(git(work, "log", "-1", "--format=%s"), "Skip gifts in the total");
  const own = "**/api/merges/*/keep";
  await page.route(own, async (r) => (await new Promise((done) => setTimeout(done, 1000)), r.continue()));
  await press(page.locator('[data-act="mg-keep"]'));
  await go("#/chat");
  await page.locator(".toast", { hasText: "Merged into main" }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), "#/chat", "it stays where you went");
  await page.unroute(own);
  await go(`#/agent/${ada.id}`);
  await page.locator(".git", { hasText: "nothing new since main" }).waitFor();
  const now = fs.readFileSync(path.join(work, "price.js"), "utf8");
  assert.match(now, /version = "2\.1\.0"/);
  assert.match(now, /i\.gift \? n : n \+ i\.price \* i\.count\), 0\) - off/);
  assert.ok(now.indexOf("dollars") < now.indexOf("cents"));
  assert.equal(fs.existsSync(path.join(work, "old.md")), true);
  assert.equal(execFileSync("node", ["test.js"], { cwd: work, encoding: "utf8" }), "1 test passed\n");
});

test("a branch that is behind updates with one press, and dropping a merge changes nothing", async () => {
  put(work, { "rates.js": "export const rates = { ca: 0.0725, ny: 0.04 };\n" });
  git(work, "commit", "-qm", "New York");
  await go("#/agents");
  await page.locator("h1", { hasText: "Agents" }).waitFor();
  await go(`#/agent/${ada.id}`);
  await press(page.locator('.git [data-how="update"]'));
  await page.locator('.git [data-how="update"]').waitFor({ state: "detached" });
  assert.match(fs.readFileSync(path.join(ada.folder, "rates.js"), "utf8"), /ny/);

  put(ada.folder, { "rates.js": "export const rates = { ca: 0.08, ny: 0.04 };\n" });
  git(ada.folder, "commit", "-qm", "ada");
  put(work, { "rates.js": "export const rates = { ca: 0.09, ny: 0.04 };\n" });
  git(work, "commit", "-qm", "me");
  const was = [git(work, "rev-parse", "main"), git(work, "rev-parse", ada.git.branch)];
  mock.queue.anthropic = [answer({ take: "unsure", why: "Two tax rates." })];
  await go("#/agents");
  await page.locator("h1", { hasText: "Agents" }).waitFor();
  await go(`#/agent/${ada.id}`);
  await press(page.locator('.git [data-act="mg-fix"]'));
  await page.locator("#mg-line", { hasText: "left for you to look at" }).waitFor();
  page.once("dialog", (d) => d.accept());
  await press(page.locator('[data-act="mg-drop"]'));
  await page.locator("#mg-line", { hasText: "Dropped." }).waitFor();
  assert.deepEqual([git(work, "rev-parse", "main"), git(work, "rev-parse", ada.git.branch)], was);
});

test("several branches go in one after another with the test between them", async () => {
  const { keyId } = (await api("GET", "/api/state")).agents.find((a) => a.name === "Ada");
  for (const [name, files] of [["Cy", { "cy.js": "export const cy = 1;\n" }], ["Di", { "di.js": "export const di = 1;\n" }]]) {
    const a = await api("POST", "/api/agents", { keyId, name, model: "claude-test", repo: work });
    put(a.folder, files);
    git(a.folder, "commit", "-qm", `Add ${name.toLowerCase()}.js`);
  }
  await go("#/agents");
  await page.locator('main [data-act="more-agents"]').click();
  await page.locator("#menu").getByText("Merge Branches").click();
  const form = page.locator('form[data-form="merges"]');
  await form.waitFor();
  assert.deepEqual(await form.locator('[name="at"]').evaluateAll((l) => l.map((x) => x.checked)), [false, true, true]);
  assert.equal(await form.locator('[name="command"]').inputValue(), "npm test");
  await snap("5-several");
  await form.locator(".btn.blue").click();
  await page.locator("#merges .row", { hasText: "Di" }).getByText("Merged").waitFor({ timeout: 40000 });
  await snap("6-several-done");
  assert.deepEqual(["cy.js", "di.js"].map((f) => fs.existsSync(path.join(work, f))), [true, true]);
});

test("nothing on the page threw", () => assert.deepEqual(errors, []));
