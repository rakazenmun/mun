import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-fights-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async (args) => (await import("/state.js")).api(...args), [method, url, data]);
const arena = (name) => page.locator(".bf-arena").filter({ has: page.locator(".bf-me b", { hasText: name }) });
const says = (name, text) => arena(name).locator(".bf-log span", { hasText: text }).waitFor();
const hears = () => page.evaluate(async () => (await import("/plug.js")).plug.hears.filter((h) => h.plugin === "bug-fights").length);
const say = (to, text) => api("POST", "/api/chat", { to, text });
const play = (event) => page.evaluate(async (event) => {
  const { app } = await import("/state.js");
  const { onEvent } = await import("/live.js");
  onEvent({ op: "event", event: { ...event, n: 1e6 + Math.round(performance.now()), at: Date.now(), agentId: app.agents.find((a) => a.name === "Bo").id } });
}, event);
const act = (status, ended) => page.evaluate(async ([status, ended]) => {
  const { app } = await import("/state.js");
  const { onEvent } = await import("/live.js");
  onEvent({ op: "agent", agent: { ...app.agents.find((a) => a.name === "Bo"), status, ended } });
}, [status, ended]);
const left = (name) => arena(name).locator(".bf-bug .bf-bar").evaluate((el) => Number(el.style.getPropertyValue("--k")));

async function open() {
  await page.evaluate(() => (location.hash = "#/p/bug-fights/fights"));
  await page.locator(".bf").waitFor();
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("h1").first().waitFor();
  const look = await page.evaluate(async (from) => {
    const { token } = await import("/state.js");
    const res = await fetch("/api/plugins/inspect", { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: JSON.stringify({ from }) });
    return res.json();
  }, path.join(root, "examples", "plugins", "bug-fights"));
  await api("POST", "/api/plugins/install", { stage: look.stage });
  await page.locator('.side a[href="#/p/bug-fights/fights"]').waitFor();
});

test.afterEach(async (t) => {
  if (!shots || !page) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `fights-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an empty camp says so", async () => {
  await open();
  await page.locator(".bf-none").waitFor();
});

test("a job is a bug, an ask waits for you and the end squashes it", async () => {
  for (const name of ["Ada", "Bo"]) await api("POST", "/api/agents", { keyId: "test", name, model: "test", role: "" });
  await page.locator(".bf-names button", { hasText: "Ada" }).waitFor();
  await say("Ada", "Run a <b>command</b>");
  await arena("Ada").locator(".bf-bug b", { hasText: "Run a <b>command</b>" }).waitFor();
  assert.equal(await page.locator(".bf-arena b *").count(), 0);
  await says("Ada", "Can I run echo hello from mun?");
  await page.evaluate(() => (location.hash = "#/rules"));
  await page.locator(".bf").waitFor({ state: "detached" });
  await open();
  await says("Ada", "Can I run echo hello from mun?");
  const ask = page.frameLocator("#ask").locator(".sheet");
  await arena("Ada").locator(".bf-hit").click();
  await ask.waitFor();
  await ask.getByRole("button", { name: "Allow Once" }).click();
  await says("Ada", /Ada squashed it|Take a look/);
  assert.equal(await left("Ada"), 0);
});

test("a failed test hits back and a pass finishes it", async () => {
  await act("working", "");
  await arena("Bo").waitFor();
  await play({ type: "tool", name: "edit_file", label: "src/a.js", status: "done" });
  await says("Bo", "Bo edited a.js");
  await page.waitForFunction(() => Number(document.querySelector(".bf-bug .bf-bar").style.getPropertyValue("--k")) < 1);
  const was = await left("Bo");
  await play({ type: "tool", name: "run_command", label: "npm test", status: "done", note: "exit code 1" });
  await says("Bo", "npm test failed. The bug hits back!");
  await page.waitForFunction((was) => Number(document.querySelector(".bf-bug .bf-bar").style.getPropertyValue("--k")) > was, was);
  await act("idle", "passed");
  await says("Bo", "The test passed. Finish it!");
  await says("Bo", "Bo squashed it. 2 moves");
  await page.locator(".bf-names button", { hasText: "1 squashed" }).waitFor();
});

test("the page reads well to a screen reader", async () => {
  await page.evaluate(axe);
  assert.deepEqual((await page.evaluate(() => window.axe.run(".bf"))).violations.map((v) => v.id), []);
});

test("a click opens the chat and nothing keeps listening", async () => {
  assert(await hears());
  await page.locator(".bf-names button", { hasText: "Ada" }).click();
  await page.locator(".composer").waitFor();
  assert.match(await page.evaluate(() => location.hash), /^#\/agent\//);
  assert.equal(await hears(), 0);
});

test("the names under a full camp stay apart and inside it", async () => {
  await open();
  const made = [];
  for (const name of ["Release notes", "Quarterlyreportswriter", "checkout-rewrite", "Database migrations", "Docs", "Translations", "Payments"]) made.push((await api("POST", "/api/agents", { keyId: "test", name, model: "test", role: "" })).id);
  for (const width of [640, 735, 960, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(600);
    const [camp, names] = await page.locator(".bf-camp").first().evaluate((el) => [el.getBoundingClientRect().toJSON(), [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().toJSON())]);
    names.sort((a, b) => a.left - b.left);
    assert.ok(names.length > 2, `${width}: ${names.length} names`);
    assert.ok(names[0].left >= camp.left && names.at(-1).right <= camp.right, `${width}: ${JSON.stringify([camp, names[0], names.at(-1)])}`);
    names.slice(1).forEach((b, i) => assert.ok(b.left >= names[i].right - 1, `${width}: ${JSON.stringify([names[i], b])}`));
  }
  for (const id of made) await api("DELETE", `/api/agents/${id}`);
});

test("less motion means still pictures", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open();
  await act("working", "");
  await play({ type: "tool", name: "edit_file", label: "src/b.js", status: "done" });
  await arena("Bo").waitFor();
  await page.waitForTimeout(600);
  const shot = () => page.evaluate(() => document.querySelector(".bf-arena canvas").toDataURL());
  const one = await shot();
  await page.waitForTimeout(500);
  assert.equal(await shot(), one);
  assert.deepEqual(errors, []);
});
