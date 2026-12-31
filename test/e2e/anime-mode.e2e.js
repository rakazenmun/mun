import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-anime-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async (args) => (await import("/state.js")).api(...args), [method, url, data]);
const play = (event) => page.evaluate(async (event) => {
  const { app } = await import("/state.js");
  const { onEvent } = await import("/live.js");
  onEvent({ op: "event", event: { type: "tool", status: "done", ...event, n: 1e6 + Math.round(performance.now()), at: Date.now(), agentId: app.agents[0].id } });
}, event);
const act = (status) => page.evaluate(async (status) => {
  const { app } = await import("/state.js");
  const { onEvent } = await import("/live.js");
  onEvent({ op: "agent", agent: { ...app.agents[0], status } });
}, status);
const lit = () => page.evaluate(() => {
  const c = document.querySelector(".anime-under");
  return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v);
});
const until = async (check) => {
  for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(80)) if (await check()) return;
  throw new Error(`This never came true: ${check}`);
};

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
  }, path.join(root, "examples", "plugins", "anime-mode"));
  await api("POST", "/api/plugins/install", { stage: look.stage });
  await page.locator(".anime").waitFor({ state: "attached" });
  await api("POST", "/api/agents", { keyId: "test", name: "Ada", model: "test", role: "" });
  const { agents } = await api("GET", "/api/state");
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), agents[0].id);
  await page.locator(".composer").waitFor();
});

test.afterEach(async (t) => {
  if (!shots || !page) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `anime-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a working agent has an aura and a resting one doesn't", async () => {
  assert.equal(await lit(), false);
  await act("working");
  await until(lit);
  await act("idle");
  await until(async () => !(await lit()));
});

test("hits count up and a failed test starts them over", async () => {
  await act("working");
  await play({ name: "read_file", label: "src/a.js" });
  await play({ name: "edit_file", label: "<img src=x>" });
  await page.locator(".anime-hits b", { hasText: "2" }).waitFor();
  assert.equal(await page.locator(".anime-hits img").count(), 0);
  await play({ name: "run_command", label: "npm test", note: "exit code 1" });
  await page.locator(".anime-miss").waitFor({ state: "attached" });
  assert.equal(await page.locator(".anime-hits").count(), 0);
  await play({ name: "read_file", label: "src/a.js" });
  await page.locator(".anime-hits b", { hasText: "1" }).waitFor();
});

test("a passing test gets the finisher, and a key press ends it", async () => {
  await play({ name: "run_command", label: "npm test", note: "exit code 0" });
  await page.locator(".anime-look svg").waitFor({ state: "attached" });
  await page.locator(".anime-stamp b").waitFor();
  assert.equal(await page.locator(".anime-stamp b").innerText().then((s) => s.replace(/\s+/g, "")), "TESTPASSED");
  await page.keyboard.press("Escape");
  await page.locator(".anime > div").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.documentElement.className.includes("anime-cut")), false);
});

test("a piped test never counts as passed", async () => {
  await play({ name: "run_command", label: "npm test | tee out.txt", note: "exit code 0" });
  await page.locator(".anime-hits").waitFor();
  await page.waitForTimeout(600);
  assert.equal(await page.locator(".anime-look, .anime-stamp").count(), 0);
});

test("a second pass with no edit in between stays quiet", async () => {
  await play({ name: "run_command", label: "npm test", note: "exit code 0" });
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".anime-look, .anime-stamp").count(), 0);
});

test("someone who is typing only gets the small one", async () => {
  await play({ name: "edit_file", label: "src/a.js" });
  await page.locator(".composer textarea").fill("wait");
  await play({ name: "run_command", label: "npm test", note: "exit code 0" });
  await page.locator(".anime-stamp.small").waitFor();
  assert.equal(await page.locator(".anime-look").count(), 0);
});

test("less motion means no lines, no cut and no moving fire", async () => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(2600);
  await play({ name: "edit_file", label: "src/a.js" });
  await play({ name: "run_command", label: "npm test", note: "exit code 0" });
  await page.locator(".anime-stamp.small").waitFor();
  assert.equal(await page.locator(".anime-look").count(), 0);
  await page.waitForTimeout(300);
  const shot = () => page.evaluate(() => document.querySelector(".anime-under").toDataURL());
  const one = await shot();
  await page.waitForTimeout(400);
  assert.equal(await shot(), one);
});

test("turning it off leaves nothing behind", async () => {
  await api("PATCH", "/api/plugins/anime-mode", { on: false });
  await page.locator(".anime").waitFor({ state: "detached" });
  assert.equal(await page.locator(".anime-under").count(), 0);
  assert.deepEqual(errors, []);
});
