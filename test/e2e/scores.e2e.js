import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-scores-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const mock = await mockServer();
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

async function open() {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
}

async function size(w, h) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(300, 400);
    win.setSize(w, h);
  }, [w, h]);
  await page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, w);
}

async function audit(where) {
  await page.evaluate(axe);
  const bad = [];
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await snap(`scores-${where}-${colorScheme}`);
    const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
    bad.push(...found.map((f) => `${where} ${colorScheme} ${f}`));
  }
  await page.emulateMedia({ colorScheme: "light" });
  return bad;
}

test.before(open);

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a finished job shows up while the page is open and an undo changes it", async () => {
  await page.locator('[data-nav="scores"]').click();
  await page.locator("#scores", { hasText: "No jobs yet" }).waitFor();
  const { id } = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-scores-112233" });
  const ada = await api("POST", "/api/agents", { keyId: id, name: "Ada", model: "claude-sonnet-5-5" });
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "a.txt", content: "one" } }], [{ tool: "send_message", input: { to: "user", text: "Done." } }]];
  await api("POST", "/api/chat", { to: "Ada", text: "go" });
  const kept = page.locator('.scores td[data-label="Kept"]');
  await kept.filter({ hasText: "1 of 1" }).waitFor();
  assert.match(await page.locator(".score-top").innerText(), /Too early to pick one/);
  const { changes } = await api("GET", `/api/agents/${ada.id}/changes`);
  await api("POST", `/api/agents/${ada.id}/undo`, { change: changes[0].id });
  await kept.filter({ hasText: "0 of 1" }).waitFor();
});

test("the page names the best model and the one that isn't worth its price", async () => {
  await app.close();
  const by = (model, cost, more) => [{ provider: "anthropic", host: "", model, helper: "", input: 40000, output: 900, cost, pay: "paid", ...more }];
  const jobs = [];
  const add = (n, bad, setup, more) => {
    for (let i = 0; i < n; i++) jobs.push({ id: `${jobs.length}`, agent: "gone", at: 1, end: 2, state: "done", ms: 65000, changed: true, undone: i < bad, by: setup, ...more });
  };
  add(19, 1, by("claude-sonnet-5-5", 0.08), { test: "pass" });
  add(18, 9, by("claude-opus-5-5", 0.55, { helper: "claude-haiku-5-5" }), { test: "fail" });
  add(14, 6, by("gpt-6.2-sol", 0, { provider: "chatgpt", pay: "plan" }));
  add(3, 1, by("a-model-with-quite-a-long-name-instruct-q4_K_M", 0, { provider: "custom", host: "llm.example.com", pay: "unknown" }));
  fs.writeFileSync(path.join(home, "jobs.json"), JSON.stringify(jobs));
  await open();
  await go("#/scores");
  await page.locator(".score-top", { hasText: "claude-sonnet-5-5 is doing best on your jobs" }).waitFor();
  const text = await page.locator(".scores").innerText();
  assert.match(text, /Costs more than claude-sonnet-5-5 and does worse\./);
  assert.match(text, /In your plan/);
  assert.match(text, /Price unknown/);
  assert.doesNotMatch(text, /\$0(?!\.)/);
});

test("the page passes the accessibility checker and fits every window", async () => {
  const bad = [];
  for (const [w, h] of [[1400, 900], [900, 700], [480, 700]]) {
    await size(w, h);
    bad.push(...(await audit(w)));
    const over = await page.evaluate(() => document.getElementById("main").scrollWidth - document.getElementById("main").clientWidth);
    if (over > 0) bad.push(`${w} wide spills ${over}px`);
  }
  assert.deepEqual(bad, []);
  await size(480, 400);
  await page.waitForFunction(() => innerHeight < 420);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0);
  await size(1240, 820);
});

test("picking a model shows how it did", async () => {
  await go("#/agents");
  await page.locator('main [data-act="add-agent"]').first().click();
  const line = page.locator("#model-score");
  await page.locator('form[data-form="agent"] [name="model"]').fill("claude-sonnet-5-5");
  await line.filter({ hasText: "On your 19 jobs: kept 18 of 19, passed 19 of 19 tests, $0.08 a job." }).waitFor();
  await snap("scores-new-agent");
  await page.locator('form[data-form="agent"] [name="model"]').fill("claude-opus-5-5");
  await line.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});
