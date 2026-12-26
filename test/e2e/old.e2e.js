import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launch } from "./launch.js";
import { claude, claudeAt, codex, codexAt, ids, put } from "../old-files.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-old-")));
const shots = process.env.MUN_E2E_SHOTS;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `old-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

async function audit(where, name) {
  await page.evaluate(axe);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(250);
    await snap(`${name}-${colorScheme}`);
    const bad = await page.evaluate(async (where) => (await window.axe.run(where, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)}`)), where);
    assert.deepEqual(bad, [], `${where} ${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

const parser = path.join(fs.realpathSync.native(home), "parser");
const long = Array.from({ length: 700 }, (_, i) => (i % 2 ? { it: `Answer ${i} about the parser.` } : { you: `Question ${i} about the parser.` }));

test.before(async () => {
  put(claudeAt(home, ids(1)), claude({
    talk: [{ you: "The cart total ignores the count, fix it" }, { it: "I'll read the cart." }, { tool: "Read", input: { file_path: "/work/shop/cart.js" }, out: "export const total = 1;" }, { it: "The total now counts how many of each. **Done.**" }],
    more: [{ type: "ai-title", aiTitle: "Fix the cart total", sessionId: ids(1) }],
  }), Date.parse("2026-03-02T11:00:00Z"));
  put(claudeAt(home, ids(3)), claude({ id: ids(3), cwd: parser, talk: long }), Date.parse("2026-02-01T11:00:00Z"));
  put(codexAt(home, ids(2)), codex({ talk: [{ you: "<img src=x onerror=boom()> add a health check" }, { tool: "exec_command", input: { cmd: "curl localhost/health" }, out: "ok" }, { it: "The health check answers now." }] }), Date.parse("2026-04-05T11:00:00Z"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), MUN_HOME: path.join(home, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
  for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[k];
  app = await launch({ env });
  page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForSelector("main h1");
});

test.after(async () => {
  await app?.close();
});

test("old chats come in only after someone picks them", async () => {
  await page.click('[data-nav="chat"]');
  await page.click('a[href="#/old"]');
  await page.waitForSelector("#old-list .empty");
  assert.equal(await page.locator('[data-nav="chat"]').getAttribute("aria-current"), "page");
  assert.equal(fs.existsSync(path.join(home, ".mun", "old")), false);
  await page.click('[data-act="old-look"]');
  await page.waitForSelector("#old-picks");
  assert.deepEqual(await page.$$eval("#old-picks b", (all) => all.map((b) => b.textContent)), ["<img src=x onerror=boom()> add a health check", "Fix the cart total", "Question 0 about the parser."]);
  assert.equal(await page.locator("#sheet img").count(), 0);
  assert.equal(await page.locator('#sheet [name="pick"]:checked').count(), 0);
  await audit("#sheet", "import");
  await page.fill("#old-q", "shop");
  assert.equal(await page.locator("#old-picks b").count(), 1);
  await page.fill("#old-q", "");
  await page.locator('#sheet [name="all"]').check();
  assert.equal(await page.innerText("#sheet .btn.blue"), "Import 3 Chats");
  await page.click("#sheet .btn.blue");
  await page.waitForFunction(() => document.querySelectorAll("#old-list .row").length === 3);
  await page.waitForFunction(() => document.getElementById("toast").textContent === "Imported 3 chats.");
  await audit("#main", "list");
  await page.click('[data-act="old-look"]');
  await page.waitForSelector("#old-picks");
  assert.equal(await page.locator("#old-picks input:enabled").count(), 0);
  assert.match(await page.innerText("#sheet"), /There's nothing new to import/);
  await page.keyboard.press("Escape");
});

test("one search finds a message in any project and opens the chat at it, by keyboard alone", async () => {
  const a = await api("POST", "/api/agents", { keyId: "test", name: "Ada", model: "test" });
  assert.ok(a.id, JSON.stringify(a));
  for (let i = 0; i < 340; i++) if (i % 40 === 0) await page.evaluate(async ([from, to]) => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    for (let i = from; i < to; i++) await fetch("/api/chat", { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: JSON.stringify({ to: "user", text: i === 3 ? "the walrus is in the main project" : `line ${i}` }) });
  }, [i, i + 40]);
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("New Project");
  await page.keyboard.press("Enter");
  await page.fill('#sheet [name="name"]', "Website");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.getElementById("side-project").textContent === "Website");
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("walrus project");
  await page.waitForSelector(".pal-row.found");
  assert.equal(await page.locator(".pal-row.found").count(), 1);
  assert.match(await page.innerText(".pal-row.found"), /You to You · Main/);
  assert.deepEqual(await page.$$eval(".pal-row.found mark", (all) => all.map((m) => m.textContent)), ["walrus", "project"]);
  await audit("#sheet", "search");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#room .hit");
  assert.match(await page.innerText("#room .hit"), /the walrus is in the main project/);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("hit")), true);
  assert.equal(await page.innerText("#side-project"), "Main");
  const seen = await page.evaluate(() => {
    const [b, m] = [document.querySelector(".hit").getBoundingClientRect(), document.getElementById("main").getBoundingClientRect()];
    return b.top >= m.top && b.bottom <= m.bottom;
  });
  assert.ok(seen, "the message is on screen");
  await page.waitForTimeout(400);
  assert.equal(await page.locator("#room .hit").count(), 1);
});

test("a result from an old chat opens it at that message", async () => {
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("answer 351 parser");
  await page.waitForSelector(".pal-row.found");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#old-room .hit");
  assert.match(await page.innerText("#old-room .hit"), /Answer 351 about the parser\./);
  await page.click('[data-act="old-part"][data-up]');
  await page.waitForSelector('#old-room [data-m="0"]');
  await page.locator('[data-act="old-part"]').click();
  await page.waitForSelector('#old-room [data-m="699"]');
  assert.deepEqual(await page.$$eval("#old-room > [data-m]", (all) => [all.length, new Set(all.map((x) => x.dataset.m)).size]), [700, 700]);
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("curl health");
  await page.waitForSelector(".pal-row.found");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#old-room .hit")?.matches(".ev-tool"));
  assert.equal(await page.locator("#old-room img").count(), 0);
  await audit("#main", "chat");
});

test("an agent can go on from an old chat", async () => {
  await page.evaluate(() => (location.hash = "#/old"));
  await page.locator("#old-list .row", { hasText: "Fix the cart total" }).click();
  await page.waitForSelector("#old-room .msg");
  await page.click('[data-act="old-go"]');
  await audit("#sheet", "go");
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet .err:visible");
  await page.fill('#sheet [name="text"]', "Add a test for it");
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#feed .ev-msg.mine");
  assert.match(await page.innerText("#feed .ev-msg.mine"), /Add a test for it\s+old-chat-2026-03-02\.md/);
});

test("an agent on its own branch of the old chat's repo comes first", async () => {
  fs.mkdirSync(parser);
  for (const args of [["init", "-q", "-b", "main"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first"]]) execFileSync("git", ["-C", parser, ...args]);
  const zoe = await api("POST", "/api/agents", { name: "Zoe", keyId: "test", model: "mun-test", repo: parser });
  assert.equal(path.normalize(zoe.git.repo), parser);
  await page.evaluate(() => (location.hash = "#/old"));
  await page.locator("#old-list .row", { hasText: "Question 0" }).click();
  await page.waitForSelector("#old-room .msg");
  await page.click('[data-act="old-go"]');
  assert.match(await page.locator('#sheet [name="agentId"] option').first().innerText(), /^Zoe/);
  assert.equal(await page.locator("#sheet .hint").count(), 0);
  await page.click('#sheet [data-act="close"]');
});

test("deleting an old chat takes it out of the search and leaves the original", async () => {
  const before = fs.readFileSync(claudeAt(home, ids(1)));
  await page.evaluate(() => (location.hash = "#/old"));
  await page.locator("#old-list .row", { hasText: "Fix the cart total" }).click();
  await page.waitForSelector("#old-room .msg");
  await page.click('[data-act="old-drop"]');
  await page.waitForFunction(() => document.querySelectorAll("#old-list .row").length === 2);
  assert.equal((await api("POST", "/api/search", { q: "counts how many" })).hits.length, 0);
  await page.click('[data-act="old-clear"]');
  await page.waitForSelector("#old-list .empty");
  assert.deepEqual(fs.readFileSync(claudeAt(home, ids(1))), before);
  assert.deepEqual(errors, []);
});
