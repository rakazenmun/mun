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
