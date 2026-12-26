import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

process.env.MUN_CLAUDE_BIN = "";
process.env.MUN_CODEX_BIN = "";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-small-"));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `small-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  await page.waitForFunction(([w, h]) => Math.abs(innerWidth - w) < 3 && Math.abs(innerHeight - h) < 40, [w, h]);
};
const seen = (el) => el.evaluate((x) => {
  const r = x.getBoundingClientRect();
  const top = x.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return r.top >= 0 && r.bottom <= x.ownerDocument.defaultView.innerHeight && (x.contains(top) || !!top?.contains(x));
});
const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(200);
};

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("form.quick").waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("the window opens inside the screen", async () => {
  const { win, area } = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0].getBounds();
    return { win, area: screen.getDisplayMatching(win).workArea };
  });
  assert.ok(win.width <= area.width && win.height <= area.height, JSON.stringify({ win, area }));
});

const sizes = [[1000, 500], [900, 480]];

test("a small window keeps the message box and a form's buttons in reach", async () => {
  await page.locator('form.quick [name="secret"]').fill("sk-ant-small-key-1");
  await size(...sizes[0]);
  await snap("0-first");
  await page.locator("form.quick button.blue").click();
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  const agent = await page.evaluate(() => location.hash);
  for (const [w, h] of sizes) {
    await size(w, h);
    for (const hash of [agent, "#/chat"]) {
      await go(hash);
      assert.ok(await seen(page.locator(".composer textarea")), `${hash} ${w}x${h}`);
      await snap(`1-${hash === agent ? "agent" : "chat"}-${h}`);
    }
    await go("#/agents");
    await page.locator('.head [data-act="add-agent"]').click();
    await settle();
    assert.ok(await seen(page.locator("#sheet button.blue")), `New Agent ${w}x${h}`);
    await snap(`2-new-agent-${h}`);
    await page.locator("#sheet .extra summary").click();
    assert.ok(await seen(page.locator("#sheet button.blue")), `More options ${w}x${h}`);
    await page.locator('#sheet [name="full"]').scrollIntoViewIfNeeded();
    assert.ok(await seen(page.locator("#sheet button.blue")), `scrolled ${w}x${h}`);
    await page.keyboard.press("Escape");
  }
  await go(agent);
});

test("picking or cancelling a file goes back to the message box", async () => {
  const input = page.locator(".composer input[type=file]");
  await page.locator(".composer .clip[data-act=attach]").focus();
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.locator(".composer .paste", { hasText: "notes.txt" }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.localName), "textarea");
  await page.locator(".composer .clip[data-act=attach]").focus();
  await input.evaluate((el) => el.dispatchEvent(new Event("cancel", { bubbles: true })));
  assert.equal(await page.evaluate(() => document.activeElement.localName), "textarea");
  await page.locator('.composer [data-act="unpaste"]').click();
});

test("an ask fits, says when nothing is there and what Allow Always covers", async () => {
  const gone = path.join(home, "..", "mun-no-such-folder", "lasagna.txt");
  mock.queue.by.Ada = [
    [{ tool: "read_file", input: { path: gone, reason: "Read the recipe" } }],
    [{ tool: "run_command", input: { command: "echo hi", reason: "Say hi" } }],
    [{ tool: "write_file", input: { path: "list.txt", content: "2 onions\n" } }],
    [{ text: "Done. It's in `list.txt`." }],
  ];
  await page.locator(".composer textarea").fill("Make a list");
  await page.locator(".composer .send").click();
  const ask = page.frameLocator("#ask").locator(".sheet");
  await ask.locator(".warn", { hasText: "There's no file at this path" }).waitFor();
  assert.doesNotMatch(await ask.innerText(), /covers/);
  await page.waitForTimeout(600);
  assert.ok(await seen(ask.locator('[data-c="once"]')));
  await snap("3-ask-missing");
  await ask.locator('[data-c="deny"]').click();
  await ask.getByText("Allow Always covers this exact command, for Ada only.").waitFor();
  assert.doesNotMatch(await ask.innerText(), /There's no/);
  await page.waitForTimeout(600);
  assert.ok(await seen(ask.locator('[data-c="once"]')));
  await size(1240, 820);
  await snap("4-ask-command");
  const [box, feed] = [await ask.boundingBox(), await page.evaluate(() => innerHeight)];
  assert.ok(box.y + box.height < feed - 150, "the last steps are covered");
  await ask.locator('[data-c="once"]').click();
  await page.locator("#feed", { hasText: "Done." }).waitFor();
  const told = JSON.stringify(mock.seen.map((s) => s.body?.messages || ""));
  assert.match(told, /denied/);
  assert.doesNotMatch(told, /no such file|There's no file|missing/i);
});

test("a text file opens in a sheet and its folder is one press away", async () => {
  await app.evaluate(({ shell }) => {
    globalThis.shown = [];
    shell.showItemInFolder = (p) => globalThis.shown.push(p);
  });
  await page.locator('#files [data-path="list.txt"]').click();
  const sheet = page.locator("#sheet .sheet");
  assert.equal(await sheet.locator("pre").innerText(), "2 onions\n");
  await settle();
  await snap("5-file");
  await sheet.getByRole("button", { name: "Show in Folder" }).click();
  await page.waitForTimeout(200);
  assert.equal((await app.evaluate(() => globalThis.shown)).length, 1);
  await page.keyboard.press("Escape");
  const name = page.locator("#feed code.file-link");
  assert.equal(await name.innerText(), "list.txt");
  await name.focus();
  await page.keyboard.press("Enter");
  assert.equal(await sheet.locator("pre").innerText(), "2 onions\n");
  await page.keyboard.press("Escape");
});

test("picking a kind of rule leaves the fields where they were", async () => {
  await go("#/rules");
  await page.locator('[data-act="add-rule"]').click();
  await settle();
  const text = page.locator('#sheet [name="text"]');
  const at = (await text.boundingBox()).y;
  for (const v of ["never", "ask", "go"]) {
    await page.locator(`#sheet [data-v="${v}"]`).click();
    assert.equal((await text.boundingBox()).y, at, v);
  }
  await page.keyboard.press("Escape");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
