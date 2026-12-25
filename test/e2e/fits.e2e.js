import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-fits-"));
const mock = await mockServer();
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
};
const folder = path.join(home, "box");
fs.mkdirSync(folder);
put("keys.json", JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "sk-ant-test-fits-1", added: 1 }]));
put("agents.json", JSON.stringify([{ id: "a1", keyId: "k1", name: "Ada", model: "claude-test", role: "", folder, added: 1 }]));
put("agents/a1/events.jsonl", `${JSON.stringify({ type: "msg", dir: "in", from: "user", to: "Ada", text: "Tidy the folder", files: [], n: 1, at: 1, agentId: "a1" })}\n`);
put("agents/a1/history.json", JSON.stringify([{ role: "user", content: "Tidy the folder" }]));
put("agents/a1/working", "");
let app;
let page;

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  await page.waitForFunction(() => innerHeight < 640);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const go = (name) => page.locator(`.side [data-nav="${name}"]`).click();
const spot = (el) => el.evaluate((x) => x.getBoundingClientRect().toJSON());

test("an agent mun closed on needs you, with Retry under the words", async () => {
  await go("dashboard");
  await page.locator(".needs a.row", { hasText: "Ada stopped with an error: mun closed" }).click();
  const box = page.locator("#feed > .ev-error");
  const words = await spot(box.locator("b"));
  const retry = await spot(box.locator(".retry"));
  assert.ok(retry.top >= words.bottom, JSON.stringify({ words, retry }));
  assert.equal(Math.round(retry.left), Math.round(words.left));
  mock.queue.by.Ada = [[{ text: "Tidied." }]];
  await box.locator(".retry").click();
  await page.locator(".bubble", { hasText: "Tidied." }).waitFor();
  await page.locator("#live-pill .pill.idle").waitFor();
});

test("the button on an empty page sits under the text", async () => {
  await go("race");
  const words = await spot(page.locator(".empty > div"));
  const button = await spot(page.locator(".empty .btn").first());
  assert.ok(button.top >= words.bottom, JSON.stringify({ words, button }));
});

test("a tall form shows what went wrong, and a toast stays off its buttons", async () => {
  await go("agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const sheet = page.locator("#sheet .sheet");
  await sheet.locator('[name="name"]').fill("Ada");
  await sheet.locator('[name="model"]').fill("claude-test");
  await sheet.locator(".extra summary").click();
  const save = sheet.locator(".btn.blue").last();
  await save.click();
  const err = sheet.locator(".err");
  await err.waitFor();
  const seen = async (el) => {
    const [a, b] = [await spot(el), await spot(sheet)];
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  assert.ok(await seen(err));
  assert.ok(await seen(save));
  await page.evaluate(() => {
    const t = document.getElementById("toast");
    t.textContent = "Added 1 server.";
    t.hidden = false;
  });
  const [toast, button] = [await spot(page.locator("#toast")), await spot(save)];
  assert.ok(toast.bottom < button.top, JSON.stringify({ toast, button }));
});
