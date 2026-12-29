import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-missing-")));
let app;

test.after(async () => {
  await app?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a terminal whose files are missing says so, and closes", async () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: path.join(top, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  const page = await app.firstWindow();
  await page.locator('form.quick[data-form="try"] select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  await page.evaluate(async () => {
    const res = await fetch("/api/agents", { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: JSON.stringify({ keyId: "test", name: "Ada", model: "mun-test" }) });
    location.hash = `#/agent/${(await res.json()).id}`;
  });
  await page.locator("#term-btn").waitFor();
  await app.evaluate(({ protocol }) => {
    protocol.unhandle("mun-shell");
    protocol.handle("mun-shell", (req) => (/index\.html/.test(req.url) ? new Response('<!doctype html><script type="module" src="xterm.js"></script>', { headers: { "content-type": "text/html" } }) : new Response(null, { status: 404 })));
  });
  await page.locator("#term-btn").click();
  const box = page.locator("mun-term .empty");
  await box.waitFor();
  assert.match(await box.textContent(), /didn't open.*npm install/);
  await box.locator("button").click();
  await page.locator("mun-term").waitFor({ state: "detached" });
});
