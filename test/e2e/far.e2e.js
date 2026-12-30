import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-far-"));
const bin = fileURLToPath(new URL("../../bin/mun.js", import.meta.url));
const env = { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", PORT: "0" };
let back;
let app;
let page;
const errors = [];

const serve = () => new Promise((done, fail) => {
  back = spawn(process.execPath, [bin, "serve"], { env });
  back.stdout.on("data", (d) => /mun is running/.test(d) && done());
  back.stderr.on("data", (d) => fail(new Error(String(d))));
});

const ended = (child) => (child.exitCode === null && child.signalCode === null ? new Promise((done) => child.on("exit", done)) : null);
const heading = (name) => page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();

test.before(async () => {
  await serve();
  app = await launch({ env });
  page = await app.firstWindow();
  page.on("pageerror", (err) => errors.push(err));
  await heading("Agents");
});

test.after(async () => {
  await app?.close();
  back.kill();
  await ended(back);
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the app opens a window on the mun that already runs in the background", async () => {
  assert.match(await page.locator("#version").textContent(), / on /);
  assert.equal(await page.evaluate(() => window.mun.far), true);
  await page.evaluate(() => (location.hash = "#/settings/devices"));
  await page.locator("#devices .row").waitFor();
  assert.match(await page.locator("#devices").innerText(), /on the mun app This browser/);
});

test("closing the window leaves the background one running, and it opens again", async () => {
  await app.close();
  assert.equal(back.exitCode, null);
  app = await launch({ env });
  page = await app.firstWindow();
  page.on("pageerror", (err) => errors.push(err));
  await heading("Agents");
});

test("the window says when the background mun is gone and comes back with it", async () => {
  await page.evaluate(() => (location.hash = "#/chat"));
  const port = Number(new URL(page.url()).port);
  back.kill();
  await ended(back);
  await page.locator("#cut").waitFor({ timeout: 10000 });
  env.PORT = String(port);
  await serve();
  await page.locator("#cut").waitFor({ state: "hidden", timeout: 15000 });
  await heading("Chat");
});

test("what was typed in a form and the message box is still there after a restart", async () => {
  const agent = { keyId: "test", name: "Ada", model: "mun-test" };
  await page.evaluate(async (a) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    for (const name of ["Ada", "Bo"]) await fetch("/api/agents", { method: "POST", headers, body: JSON.stringify({ ...a, name }) });
  }, agent);
  const again = async () => {
    back.kill();
    await ended(back);
    await page.locator("#cut").waitFor({ timeout: 10000 });
    await serve();
    await page.locator("#cut").waitFor({ state: "hidden", timeout: 15000 });
  };
  await page.locator("#side-agents", { hasText: "Bo" }).waitFor();
  await page.evaluate(() => (location.hash = "#/race"));
  await page.locator('[name="job"]').fill("Fix the bug");
  await page.locator('[name="ids"]').last().uncheck();
  await again();
  assert.equal(await page.locator('[name="job"]').inputValue(), "Fix the bug");
  assert.equal(await page.locator('[name="ids"]').last().isChecked(), false);
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator(".composer textarea").fill("half a thought");
  await again();
  assert.equal(await page.locator(".composer textarea").inputValue(), "half a thought");
});

test("the page threw no errors", () => assert.deepEqual(errors, []));
