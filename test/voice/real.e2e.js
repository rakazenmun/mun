import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { args, launch } from "../e2e/launch.js";

// downloads the real model, about 500 MB, and plays it a wav as the microphone
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-real-voice-")));
const wav = fileURLToPath(new URL("ask.wav", import.meta.url));
const shots = process.env.MUN_E2E_SHOTS;
fs.mkdirSync(path.join(home, "box"));
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([{ id: "a1", keyId: "k1", name: "Ada", model: "claude-test", role: "", folder: path.join(home, "box"), added: 1 }]));
let app;

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
});

test("the real model downloads, hears a request and lets go of its memory on Remove", { timeout: 15 * 60000 }, async () => {
  app = await launch({ args: [...args, ...(process.platform === "darwin" ? ["--no-sandbox"] : []), "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`], env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: "http://127.0.0.1:9", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await page.evaluate(() => (location.hash = "#/agent/a1"));
  const mic = page.getByRole("button", { name: "Type by voice" });
  await mic.click();
  const from = Date.now();
  await page.getByRole("button", { name: /^Download \d+ MB$/ }).click();
  await page.locator("#toast", { hasText: "Voice typing is ready" }).waitFor({ timeout: 12 * 60000 });
  console.log(`ready after ${Math.round((Date.now() - from) / 1000)} s`);
  await mic.click();
  const at = Date.now();
  const box = page.locator(".composer textarea");
  await page.waitForFunction(() => /login page/i.test(document.querySelector(".composer textarea").value), null, { timeout: 60000 });
  console.log(`first words after ${Date.now() - at} ms`);
  const end = Date.now();
  await page.keyboard.press("Enter");
  await page.locator(".voice").waitFor({ state: "detached", timeout: 60000 });
  console.log(`done ${Date.now() - end} ms after Enter: ${await box.inputValue()}`);
  if (shots) await page.screenshot({ path: path.join(shots, "voice-real.png") });
  assert.match(await box.inputValue(), /failing test in the login page/i);
  page.once("dialog", (d) => d.accept());
  await page.evaluate(() => (location.hash = "#/settings/general"));
  await page.getByRole("button", { name: "Remove the speech model" }).click();
  await page.getByRole("button", { name: "Download the speech model" }).waitFor();
  assert.ok(!fs.existsSync(path.join(home, "voice")));
});
