import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-demo-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

test.before(async () => {
  mock = await mockServer();
  mock.queue.pullWait = true;
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("start with an empty key field sends nothing", async () => {
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.locator('input[name="secret"]').waitFor();
  let sent = false;
  page.on("request", (r) => r.url().includes("/api/try") && (sent = true));
  await quick.locator("button.blue").click();
  await page.waitForTimeout(500);
  assert.equal(sent, false);
  assert.equal(await quick.locator(".go + .err").isVisible(), false);
  assert.equal(await quick.locator('input[name="secret"]').evaluate((i) => i.validity.valueMissing), true);
});

test("with no key one button starts a demo team on a local model", async () => {
  const offer = page.locator('form.quick[data-form="try"] [data-act="demo"]');
  await offer.waitFor();
  await snap("demo-1-offer");
  await offer.click();
  await page.waitForURL(/#\/chat$/);
  await page.locator("#demo .demo-wait").waitFor();
  assert.match(await page.locator("#demo").innerText(), /Write your message now if you like\. They start on it when it's done\./);
  assert.equal(await page.locator('form[data-form="post"] textarea').inputValue(), "");
  assert.equal(await page.locator("#room .ideas button").count(), 3);
  await page.locator("#room .ideas button", { hasText: "Coder" }).click();
  assert.match(await page.locator('form[data-form="post"] textarea').inputValue(), /^Coder, /);
  await page.locator('form[data-form="post"] textarea').fill("what can you do?");
  await page.locator('form[data-form="post"] textarea').press("Enter");
  await page.locator("#busy", { hasText: "This goes out when Qwen Small is downloaded." }).waitFor();
  assert.equal(await page.locator("#room .msg").count(), 1);
  assert.match(await page.locator(".side-agents").innerText(), /Helper[\s\S]*Coder/);
  await snap("demo-2-downloading");
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(300, 400);
    win.setSize(420, 700);
  });
  await page.waitForFunction(() => innerWidth < 500);

  while (!mock.queue.release) await new Promise((r) => setTimeout(r, 50));
  await page.waitForTimeout(300);
  assert.doesNotMatch(await page.locator("#demo").innerText(), /0 MB of 0 MB/);
  mock.queue.check = () => '{"Helper":{"reason":"its job","step_in":true},"Coder":{"reason":"no","step_in":false}}';
  mock.queue.ollama.push([{ text: "Lots of small things." }]);
  const box = page.locator('form[data-form="post"] textarea');
  await box.fill("Coder, write hello.py that prints today's date, then run it with python3.");
  mock.queue.release();
  await page.locator("#demo .demo-wait").waitFor({ state: "detached" });
  await page.locator("#room .msg", { hasText: "Lots of small things." }).waitFor();
  assert.ok(await box.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), "the starter text is cut off");
  const toast = await page.locator("#toast").boundingBox();
  const form = await page.locator(".composer form").boundingBox();
  assert.ok(toast.y + toast.height <= form.y, "the toast covers the message box");
  await snap("demo-3-ready");
});

test("the chat says who is working until the answer comes", async () => {
  let go;
  mock.queue.fail.ollama = (body) => (body.stream && go === undefined ? { hang: true } : null);
  await page.locator('form[data-form="post"] .send').click();
  const busy = page.locator("#busy");
  await busy.getByText("Coder is working. Click the name to watch.").waitFor();
  await snap("demo-4-working");
  await busy.locator("a").click();
  await page.locator("main h1", { hasText: "Coder" }).waitFor();
  go = true;
  await page.evaluate(async () => {
    const token = document.querySelector('meta[name="mun-token"]').content;
    await fetch(`/api/projects/main/stop`, { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: "{}" });
  });
  await page.locator('[data-nav="chat"]').click();
  await busy.waitFor({ state: "hidden" });
});

test("the chat says when it is still picking who answers", async () => {
  mock.queue.fail.ollama = { hang: true };
  await page.locator('form[data-form="post"] textarea').fill("what can you do?");
  await page.locator('form[data-form="post"] .send').click();
  await page.locator("#busy").getByText("Picking who answers").waitFor();
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
