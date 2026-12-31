import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-review-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-review-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;
let key;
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
const go = (h) => page.evaluate((h) => (location.hash = h), h);
const file = (name) => page.locator(`#branch .rv[data-k="${name}"] mun-lines`);
const spot = () => page.evaluate(() => document.activeElement.closest(".ln")?.innerText.replace(/\s+/g, " ") || document.activeElement.outerHTML.slice(0, 120));
const until = async (check) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
};

test.before(async () => {
  fs.mkdirSync(work, { recursive: true });
  git(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) git(work, "config", k, v);
  fs.writeFileSync(path.join(work, "long.js"), Array.from({ length: 300 }, (_, i) => `const n${i + 1} = ${i + 1};`).join("\n") + "\n");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "feat: numbers");
  mock = await mockServer();
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  key = (await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-review-e2e-1" })).id;
  ada = await api("POST", "/api/agents", { keyId: key, name: "Ada", model: "claude-test", repo: work, full: true });
  mock.queue.anthropic = [
    [{ tool: "edit_file", input: { path: "long.js", old: "const n100 = 100;", new: "const n100 = 1000;" } }],
    [{ tool: "edit_file", input: { path: "long.js", old: "const n200 = 200;", new: "const n200 = 2000;" } }],
    [{ tool: "send_message", input: { to: "user", text: "Two numbers are bigger now." } }],
  ];
  await api("POST", "/api/chat", { to: "Ada", text: "make some numbers bigger" });
  await until(async () => (await api("GET", `/api/agents/${ada.id}/git`)).ahead === 2);
  await go(`#/agent/${ada.id}/branch`);
  await file("long.js").waitFor();
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  for (const d of [home, path.dirname(work)]) fs.rmSync(d, { recursive: true, force: true });
});

test("a diff shows more lines around a change, and the line you're at stays put", async () => {
  const box = file("long.js");
  const has = (n) => box.locator(".ln:not(.add):not(.del)", { hasText: `const n${n} = ` }).count();
  assert.deepEqual([await has(97), await has(96), await has(150)], [1, 0, 0]);
  const more = box.locator('[data-note-act="more"]');
  assert.equal(await more.count(), 3);
  await more.nth(1).click();
  await box.locator(".ln", { hasText: "const n175 = " }).waitFor();
  assert.deepEqual([await has(75), await has(74), await has(150)], [1, 0, 0]);
  await snap("review-more");
  await more.first().focus();
  await page.keyboard.press("Enter");
  await box.locator(".ln", { hasText: "const n150 = " }).waitFor({ state: "attached" });
  await until(async () => (await more.count()) === 0);
  assert.match(await spot(), /const n75 = /);
});

test("the keys keep working in a diff while other agents ask and this one commits", async () => {
  await page.keyboard.press("ArrowDown");
  assert.match(await spot(), /const n76 = /);
  const bo = await api("POST", "/api/agents", { keyId: key, name: "Bo", model: "claude-test" });
  mock.queue.anthropic = [[{ tool: "run_command", input: { command: "echo hi > a.txt", reason: "try" } }], [{ tool: "send_message", input: { to: "user", text: "Done, is that ok?" } }]];
  await api("POST", "/api/chat", { to: "Bo", text: "go" });
  await page.locator("#req-pill", { hasText: "1 request waiting" }).waitFor();
  assert.equal(await page.locator("#ask").count(), 0);
  await api("POST", `/api/requests/${(await api("GET", "/api/state")).requests[0].id}`, { choice: "deny" });
  await until(async () => (await api("GET", "/api/state")).agents.find((a) => a.id === bo.id).status === "idle");
  await page.keyboard.press("ArrowDown");
  assert.match(await spot(), /const n77 = /);
  mock.queue.anthropic = [[{ tool: "write_file", input: { path: "a.js", content: "// first\n" } }], [{ tool: "send_message", input: { to: "user", text: "Added a file." } }]];
  await api("POST", "/api/chat", { to: "Ada", text: "add a file" });
  await page.locator('#branch .cf[data-file="a.js"]').waitFor();
  await page.keyboard.press("ArrowDown");
  assert.match(await spot(), /const n78 = /);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Why this one?");
  await page.keyboard.press("Control+Enter");
  await file("long.js").locator(".note", { hasText: "Why this one?" }).waitFor();
});

test("an older list that comes in late doesn't hide a comment you just saved", async () => {
  let free;
  const held = new Promise((r) => (free = r));
  let asked = false;
  await page.route("**/comments", async (route) => {
    if (route.request().method() !== "GET" || asked) return route.continue();
    asked = true;
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.evaluate(async (id) => (await import("/lines.js")).stale(id), ada.id);
  await until(() => asked);
  await file("long.js").locator(".ln", { hasText: "const n80 = " }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("And this one?");
  await page.keyboard.press("Control+Enter");
  const note = file("long.js").locator(".note:not(.write)", { hasText: "And this one?" });
  await note.waitFor();
  const late = page.waitForResponse((r) => r.url().endsWith("/comments") && r.request().method() === "GET");
  free();
  await late;
  await page.waitForTimeout(300);
  assert.equal(await note.count(), 1);
  await page.unroute("**/comments");
});

test("the branch page can merge, and a report you read leaves Needs You", async () => {
  await go("#/dashboard");
  const needs = page.locator("#dash-needs");
  await needs.getByText("Added a file.").waitFor();
  await needs.getByText("Done, is that ok?").waitFor();
  await go("#/chat");
  await page.locator("#room", { hasText: "Added a file." }).waitFor();
  await go("#/dashboard");
  await needs.getByText("Done, is that ok?").waitFor();
  assert.equal(await needs.getByText("Added a file.").count(), 0);
  await api("DELETE", `/api/agents/${(await api("GET", "/api/state")).agents.find((a) => a.name === "Bo").id}`);
  await until(async () => !(await needs.locator('a:not([href="#/settings/walls"])').count()));
  const spent = await page.locator("#dash-stats").textContent();
  assert.ok(!/ 0 tokens/.test(spent), spent);
  await go(`#/agent/${ada.id}/branch`);
  await snap("review-merge");
  await page.locator('#branch-do [data-act="merge"]').click();
  await page.locator('.sheet input[name="title"]').fill("feat: bigger numbers");
  await page.locator(".sheet .btn.blue").click();
  await page.getByText("Nothing new since main.").waitFor();
  assert.equal(git(work, "log", "-1", "--format=%s", "main"), "feat: bigger numbers");
  await page.locator('#branch-do [data-act="merge"]').waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
