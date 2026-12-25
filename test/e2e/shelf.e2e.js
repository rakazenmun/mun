import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-shelf-"));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-shelf-repo-"));
const repo = "https://github.com/ann/tools";
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const { plugins: real } = JSON.parse(fs.readFileSync(path.join(root, "plugins", "list.json"), "utf8"));
let rows = null;
let hits = 0;
const site = http.createServer((req, res) => (hits++, rows ? res.end(JSON.stringify({ plugins: rows })) : res.destroy())).listen(0, "127.0.0.1");
await new Promise((done) => site.once("listening", done));
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `shelf-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const card = (name) => page.locator(".shelf-card").filter({ has: page.locator("h2", { hasText: new RegExp(`^${name}$`) }) });
const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
const entry = (commit, more) => ({ id: "note", name: "Note", author: "Ann", about: "Keeps notes for your agents.", access: ["code", "tools"], repo, folder: "note", commit, ...more });

function save(version, access = ["tools"]) {
  fs.mkdirSync(path.join(work, "note"), { recursive: true });
  fs.writeFileSync(path.join(work, "note", "mun-plugin.json"), JSON.stringify({ id: "note", name: "Note", version, author: "Ann", description: "Keeps notes for your agents.", main: "main.js", access }));
  fs.writeFileSync(path.join(work, "note", "main.js"), "export function activate() {}");
  git("add", "-A");
  git("commit", "-q", "-m", version);
  return git("rev-parse", "HEAD");
}

async function show(list) {
  rows = list;
  await go("#/agents");
  await page.locator("h1", { hasText: "Agents" }).waitFor();
  const n = hits;
  await go("#/plugins");
  while (hits === n) await page.waitForTimeout(20);
}

async function size(w, h) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(300, 400);
    win.setSize(w, h);
  }, [w, h]);
  await page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, w);
}

test.before(async () => {
  git("init", "-q");
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: {
      ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: `http://127.0.0.1:${site.address().port}/`,
      GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${pathToFileURL(work).href}.insteadOf`, GIT_CONFIG_VALUE_0: repo,
    },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  site.close();
  for (const d of [home, work]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the page lists what comes with mun when there's no internet, and Midnight adds with a press", async () => {
  await page.locator("h1").first().waitFor();
  assert.equal(hits, 0);
  await page.locator('.side [data-nav="plugins"]').click();
  await page.locator(".shelf-old").waitFor();
  assert.deepEqual(await page.locator(".shelf-card h2").allInnerTexts(), real.map((p) => p.name));
  assert.match(await card("Theme Studio").innerText(), /Came with mun/);
  assert.match(await card("Chat Log").innerText(), /Read and write files on your computer/);
  await snap("offline");
  await card("Midnight").getByRole("button", { name: "Add Midnight" }).click();
  const sheet = page.locator("#sheet .sheet");
  await sheet.locator("h2", { hasText: "Add Midnight?" }).waitFor();
  assert.match(await sheet.innerText(), /Change how mun looks/);
  assert.equal(await card("Midnight").locator("[data-plug]").count(), 0);
  await sheet.locator('[data-act="plug-install"]').click();
  await card("Midnight").locator("[data-plug]").waitFor();
  await go("#/settings");
  await page.locator('#plugins').locator("xpath=..").locator('a[href="#/plugins"]').scrollIntoViewIfNeeded();
  await snap("settings");
  await page.locator('#plugins').locator("xpath=..").locator('a[href="#/plugins"]').click();
  await card("Midnight").waitFor();
  assert.equal(await card("Midnight").locator("[data-plug]").isChecked(), true);
  assert.equal(await card("Midnight").locator("button").count(), 0);
  assert.match(await card("Midnight").innerText(), /Pick it in Settings, under Appearance/);
});

test("a plugin from another repo adds, updates and shows when it wants more", async () => {
  const one = save("1");
  await show([...real, entry(one)]);
  await card("Note").getByRole("button", { name: "Add Note" }).click();
  await page.locator('#sheet [data-act="plug-install"]').click();
  await card("Note").locator("[data-plug]").waitFor();
  await show([...real, entry(save("2"))]);
  await card("Note").getByText("There's an update.").waitFor();
  await snap("update");
  await card("Note").getByRole("button", { name: "Update Note" }).click();
  await page.locator("#toast", { hasText: "Note is on" }).waitFor();
  await card("Note").getByText("There's an update.").waitFor({ state: "detached" });
  assert.equal(await page.locator("#sheet").isVisible(), false);
  await show([...real, entry(save("3", ["tools", "commands"]))]);
  await card("Note").getByRole("button", { name: "Update Note" }).click();
  const sheet = page.locator("#sheet .sheet");
  await sheet.getByText("The list says something different.").waitFor();
  assert.match(await sheet.locator(".can .row", { hasText: "Run programs on your computer" }).innerText(), /Not in the list/);
  await page.waitForTimeout(400);
  await snap("differs");
  await sheet.locator('[data-act="plug-cancel"]').click();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.id), "note");
  await card("Note").getByText("There's an update.").waitFor();
});

test("turning one off and on works from the page", async () => {
  const on = card("Midnight").locator("[data-plug]");
  await on.uncheck();
  await page.waitForFunction(async () => {
    const s = await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json();
    return !s.plugins.find((p) => p.id === "midnight").on;
  });
  await page.waitForTimeout(300);
  assert.equal(await on.isChecked(), false);
  await on.check();
});

test("text in the list stays text", async () => {
  const bad = `<img src=x onerror="window.ran=1">`;
  await show([entry("a".repeat(40), { name: bad.slice(0, 40), author: "<b>mun</b>", about: `"><script>window.ran=1</script>${bad}`.slice(0, 160) }), entry("a".repeat(40), { id: "long", name: "W".repeat(40), author: "W".repeat(40), about: "W".repeat(160), access: ["code", "page", "read", "talk", "control", "asks", "tools", "models", "ui", "theme", "network", "files", "commands"] })]);
  await page.locator(".shelf-card").nth(1).waitFor();
  assert.equal(await page.locator(".shelf-card img, .shelf-card script, .shelf-card b").count(), 0);
  assert.equal(await page.evaluate(() => window.ran), undefined);
  await snap("hostile");
});

test("the page passes the accessibility checker and fits every window", async () => {
  const bad = [];
  const long = entry("a".repeat(40), { id: "long", name: "W".repeat(40), author: "W".repeat(40), about: "W".repeat(160) });
  await show([...real, entry("a".repeat(40)), long]);
  await card("Note").waitFor();
  await page.evaluate(axe);
  for (const [w, h] of [[1400, 900], [900, 700], [480, 700]]) {
    await size(w, h);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(250);
      await snap(`${w}-${colorScheme}`);
      const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
      bad.push(...found.map((f) => `${w} ${colorScheme} ${f}`));
    }
    const over = await page.evaluate(() => document.getElementById("main").scrollWidth - document.getElementById("main").clientWidth);
    if (over > 0) bad.push(`${w} wide spills ${over}px`);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(errors, []);
});
