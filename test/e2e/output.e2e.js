import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-output-e2e-"));
const folder = path.join(home, "work");
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, "build.cjs"), `const fs = require("fs"); let n = 0; console.log("key sk-ant-first-key-1"); const t = setInterval(() => { console.log("step", ++n); if (fs.existsSync("stop")) { fs.unlinkSync("stop"); clearInterval(t); console.log("built"); } }, 100);`);
const mock = await mockServer();
const errors = [];
let app;
let page;
let ada;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const stop = () => fs.writeFileSync(path.join(folder, "stop"), "");
const row = () => page.locator("#feed > .ev-tool").last();
const start = async () => {
  mock.queue.anthropic.push([{ tool: "run_command", input: { command: "node build.cjs", reason: "build", minutes: 5 } }], [{ tool: "send_message", input: { to: "user", text: "Built it." } }]);
  await api("POST", "/api/chat", { to: "Ada", text: "build" });
  await page.locator("#feed > .ev-tool.running").waitFor();
};

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("main h1").first().waitFor();
  const key = await api("POST", "/api/keys", { provider: "anthropic", secret: "sk-ant-first-key-1" });
  ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", full: true, folder });
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), ada.id);
  await page.locator("#feed").waitFor();
});

test.after(async () => {
  stop();
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a long command opens and shows its output while it runs, then closes", async () => {
  await start();
  await page.locator("#feed > .ev-tool.running[open] pre", { hasText: "step 3" }).waitFor();
  const text = await row().locator("pre").textContent();
  assert.ok(!text.includes("sk-ant-first-key-1") && text.includes("[key hidden]"));
  await page.evaluate((id) => (location.hash = "#/agents"), ada.id);
  await page.locator("#feed").waitFor({ state: "detached" });
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), ada.id);
  await page.locator("#feed > .ev-tool.running pre", { hasText: "step" }).waitFor({ state: "attached" });
  await page.locator("#feed > .ev-tool.running[open]").waitFor();
  stop();
  await page.locator("#feed > .ev-tool.done:not([open])", { hasText: "exit code 0" }).waitFor();
  assert.match(await row().locator("pre").textContent(), /built/);
});

test("output you open or close yourself stays that way", async () => {
  await start();
  await page.locator("#feed > .ev-tool.running pre").waitFor({ state: "attached" });
  await row().locator("summary").click();
  await page.waitForTimeout(2500);
  assert.equal(await row().evaluate((el) => el.open), true);
  stop();
  await page.locator("#feed > .ev-tool.done[open]", { hasText: "built" }).last().waitFor();
  await start();
  await page.locator("#feed > .ev-tool.running[open]").waitFor();
  await row().locator("summary").click();
  await page.waitForTimeout(1000);
  assert.equal(await row().evaluate((el) => el.open), false);
  stop();
  await page.locator("#feed > .ev-tool.running").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
