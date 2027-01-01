import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-small-pc-"));
let app;
let page;

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_COMPUTER: JSON.stringify({ memory: 4 * 2 ** 30, chip: "", shared: false, card: null, disk: 50e9 }) } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("the free model on the first page says so before 5 GB when this computer is too small for it", async () => {
  const offer = page.locator("#offer", { hasText: "It needs about" });
  await offer.waitFor();
  assert.match(await offer.innerText(), /It downloads about [\d.]+ GB first\. It needs about 4\.2 GB of memory\. This computer has about 2\.8 GB/);
});

test("the command ollama.com copies works as a model", async () => {
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.locator('[data-act="add-agent"]').first().click();
  const key = page.locator('select[name="keyId"]');
  await key.selectOption("local");
  const box = page.locator('input[name="model"]');
  await page.waitForFunction(() => document.querySelector('input[name="model"]').placeholder !== "Loading models…");
  for (const said of ["ollama run mistral:7b", "https://ollama.com/library/mistral:7b"]) {
    await box.fill(said);
    assert.equal(await box.inputValue(), "mistral:7b");
  }
  await page.locator("#model-need", { hasText: "mistral:7b isn't downloaded yet" }).waitFor();
});
