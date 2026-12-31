import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { own, watched } from "../e2e/launch.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-ollama-"));
const shots = process.env.MUN_E2E_SHOTS;
const steps = [];
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `ollama-${name}.png`) }).catch(() => {});
}

async function state() {
  return page.evaluate(async () => {
    const k = document.querySelector('meta[name="mun-token"]').content;
    return (await fetch("/api/state", { headers: { "x-mun-token": k } })).json();
  });
}

test.before(async () => {
  const exe = process.env.MUN_APP;
  app = watched(await _electron.launch({
    ...(exe ? { executablePath: exe, args: [own({ MUN_HOME: home })] } : { cwd: root, args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : []), own({ MUN_HOME: home })] }),
    env: { ...process.env, MUN_TEST_QUIT: "stop", MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  }), home);
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  console.log(steps.join("\n"));
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("12.8 Download Qwen Small in Local Models gets Ollama and the model", { timeout: 2400000 }, async () => {
  await page.evaluate(() => (location.hash = "#/local"));
  const row = page.locator(".row.model", { has: page.locator("b", { hasText: /^Qwen Small$/ }) });
  await row.locator('[data-act="pull"]').click();
  let last = "";
  const end = Date.now() + 2300000;
  for (;;) {
    const s = await state();
    const line = `${s.local.status} ${s.local.done || 0}/${s.local.total || 0} ${s.local.error || ""}`;
    if (line.split(" ")[0] !== last.split(" ")[0]) steps.push(`${new Date().toISOString()} ${line}`);
    last = line;
    if (s.local.status === "error") assert.fail(s.local.error);
    if ((await row.innerText()).includes("Downloaded")) break;
    if ((await row.innerText()).includes("Failed")) assert.fail(await row.locator(".bad").getAttribute("title"));
    assert.ok(Date.now() < end, `still not downloaded: ${line}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  steps.push(`${new Date().toISOString()} downloaded`);
  const bin = fs.readdirSync(path.join(home, "ollama", "app"), { recursive: true }).map(String).find((f) => /^ollama(\.exe)?$/.test(path.basename(f)));
  assert.ok(bin, "no ollama program in ~/.mun/ollama/app");
  await snap("downloaded");
});

test("12.8 an agent on Qwen Small answers", { timeout: 900000 }, async () => {
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.locator('.head [data-act="add-agent"]').click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption({ label: "Local · Ollama" });
  await form.locator('input[name="name"]').fill("Small");
  await form.locator('input[name="model"]').fill("qwen3.5:4b");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".side-agents", { hasText: "Small" }).click();
  await page.locator("main h1", { hasText: "Small" }).waitFor();
  await page.locator(".composer textarea").fill("Say hello in five words.");
  await page.locator(".composer .send").click();
  const reply = page.locator("main .ev-msg.self, main .ev-text").first();
  await reply.waitFor({ timeout: 840000 });
  steps.push(`reply: ${(await reply.innerText()).slice(0, 200)}`);
  assert.equal((await state()).local.status, "running");
  await snap("reply");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
