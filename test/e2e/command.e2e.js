import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { exe, launch } from "./launch.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-command-")));
const env = { ...process.env, PATH: process.platform === "linux" ? "/usr/bin:/bin" : process.env.PATH, HOME: top, MUN_HOME: path.join(top, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" };
const shots = process.env.MUN_E2E_SHOTS;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const errors = [];
let app;
let page;

const snap = (name) => shots && (fs.mkdirSync(shots, { recursive: true }), row().screenshot({ path: path.join(shots, `command-${name}.png`) }));
const row = () => page.locator("section.group", { has: page.locator("h2", { hasText: /^Terminal$/ }) });

test.before(async () => {
  app = await launch({ env });
  page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("main h1");
});

test.after(async () => {
  await app?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("search finds the terminal command", async () => {
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("cli");
  await page.getByText("Use mun in Your Terminal").first().waitFor();
  await page.keyboard.press("Enter");
  await row().waitFor();
});

test("a copy of the code says how to get it", { skip: !!exe }, async () => {
  assert.match(await row().innerText(), /npm link/);
  assert.equal(await row().locator("button").count(), 0);
  await snap("code");
});

test("one press adds the command and one takes it away", { skip: !exe || process.platform !== "linux" || (fs.existsSync("/usr/bin/mun") && "the deb puts it there itself") }, async () => {
  const file = path.join(top, ".local", "bin", "mun");
  assert.ok(!fs.existsSync(file));
  await snap("off");
  await row().getByRole("button", { name: "Turn on the terminal command" }).press("Enter");
  await row().getByRole("button", { name: "Turn off the terminal command" }).waitFor();
  assert.match(await row().innerText(), /If your terminal can't find it, sign out/);
  await snap("on");
  const got = spawnSync("mun", ["agents"], { env: { ...env, PATH: `${path.dirname(file)}:${env.PATH}` }, encoding: "utf8" });
  assert.equal(got.status, 0, got.stderr);
  assert.match(got.stdout, /You have no agents yet/);
  await row().getByRole("button", { name: "Turn off the terminal command" }).press("Enter");
  await row().getByRole("button", { name: "Turn on the terminal command" }).waitFor();
  assert.ok(!fs.existsSync(file));
});

test("nothing broke on the way", () => assert.deepEqual(errors, []));
