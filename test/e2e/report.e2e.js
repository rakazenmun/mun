import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { args, cwd, exe, launch, own } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-report-"));
const shots = process.env.MUN_E2E_SHOTS;
let app;
let page;

async function open(at = home) {
  app = await launch({
    env: { ...process.env, MUN_HOME: at, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForLoadState("domcontentloaded");
}

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

const urls = () => app.evaluate(() => globalThis.opened);
const frame = () => page.frameLocator(".report-frame");
const foot = () => page.locator(".foot [data-report]");
const shown = () => frame().locator("#doing:focus").waitFor();

async function close() {
  const btn = frame().locator("#close");
  do await btn.hover();
  while (!(await btn.evaluate((el) => el.matches(":hover"))));
  await btn.click();
}

async function leave(by) {
  await by();
  await page.locator("#sheet").waitFor({ state: "hidden" });
}

test.after(async () => {
  await app?.close().catch(() => {});
  fs.rmSync(home, { recursive: true, force: true });
});

test("the button shows the whole report and opens it filled in, in the browser", async () => {
  await open();
  await page.locator('form.quick[data-form="try"]').waitFor();
  await foot().click();
  const text = frame().locator("#text");
  await shown();
  assert.match(await text.inputValue(), exe ? /^mun \d[^\n]*\nSystem: [^\n]+\nInstalled: (?!from)[^\n]+\nOpen in: the app \(Electron [\s\S]*Log, newest first/ : /^mun \d[^\n]*\nSystem: [^\n]+\nInstalled: from the code\nOpen in: the app \(Electron [\s\S]*Log, newest first/);
  assert.equal(await frame().locator("#doing").evaluate((el) => el === document.activeElement), true);
  await page.keyboard.type("I pressed the thing");
  await snap("report");
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("report-dark");
  await page.emulateMedia({ colorScheme: null });
  const all = await text.inputValue();
  await text.fill(all.replace(/^System: .*$/m, "System: mine"));
  const copy = frame().locator("#copy");
  await copy.evaluate((el) => new MutationObserver(() => (el.dataset.said ||= el.textContent)).observe(el, { childList: true }));
  await copy.click();
  await frame().locator('#copy[data-said="Copied"]').waitFor();
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /I pressed the thing[\s\S]*System: mine/);
  assert.deepEqual(await urls(), []);
  await frame().locator("#open").click();
  await assert.doesNotReject(async () => {
    for (let i = 0; !(await urls()).length; i++) {
      if (i > 50) throw new Error("nothing opened");
      await page.waitForTimeout(50);
    }
  });
  const [url, ...more] = await urls();
  assert.equal(more.length, 0);
  assert.ok(url.startsWith("https://github.com/rakazenmun/mun/issues/new?"));
  const got = new URL(url).searchParams;
  assert.equal(got.get("title"), "I pressed the thing");
  assert.match(got.get("body"), /System: mine/);
  assert.ok(url.length <= (process.platform === "win32" ? 2000 : 8000));
});

test("it works from the keyboard and gives the focus back", async () => {
  await page.keyboard.press("Tab");
  assert.equal(await frame().locator("#doing").evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await frame().locator("#open").evaluate((el) => el === document.activeElement), true);
  await leave(() => page.keyboard.press("Escape"));
  assert.equal(await foot().evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await shown();
  await leave(close);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("report a prob");
  await page.keyboard.press("Enter");
  await shown();
  await leave(() => page.keyboard.press("Escape"));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("report a prob");
  await page.locator(".pal-row[data-report]").click();
  await shown();
  await leave(close);
});

test("code in mun's window can't open the report, read it or fill it in", async () => {
  await page.evaluate(() => {
    document.querySelector("[data-report]").click();
    document.querySelector("[data-report]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  assert.equal(await page.locator("#sheet").isHidden(), true);
  await foot().click();
  await shown();
  const before = (await urls()).length;
  const got = await page.evaluate(() => {
    const el = document.querySelector(".report-frame");
    el.contentWindow.postMessage("open", "*");
    try {
      return [el.contentDocument, el.contentWindow.document.body.textContent];
    } catch (err) {
      return err.name;
    }
  });
  assert.equal(got, "SecurityError");
  assert.equal((await urls()).length, before);
  await leave(() => page.keyboard.press("Escape"));
});

test("a bug in the page is logged with its place", async () => {
  await page.evaluate(() => setTimeout(() => window.dispatchEvent(new ErrorEvent("error", { error: Object.assign(new TypeError("Philippa broke"), { stack: `TypeError: Philippa broke\n    at x (${location.origin}/app.js:10:5)` }) })), 0));
  await page.waitForTimeout(300);
  await foot().click();
  await shown();
  const text = await frame().locator("#text").inputValue();
  assert.match(text, /error: Page: TypeError, at web\/app\.js:10:5/);
  assert.doesNotMatch(text, /Philippa/);
  await leave(() => page.keyboard.press("Escape"));
});

test("a crashed window comes back and offers a report, and one that crashes again asks first", async () => {
  assert.equal(await page.locator("#sudden").isHidden(), true);
  const crash = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  const back = async () => {
    for (let i = 0; ; i++) {
      if (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.querySelector("#sudden")?.hidden === false')).catch(() => false)) break;
      assert.ok(i < 100, "the window never came back");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  await app.evaluate(({ dialog }) => {
    global.said = [];
    dialog.showMessageBox = async (w, o) => (global.said.push(o.message), { response: 0 });
  });
  await crash();
  await back();
  assert.deepEqual(await app.evaluate(() => global.said), []);
  await crash();
  await back();
  assert.deepEqual(await app.evaluate(() => global.said), ["mun's window crashed again"]);
  await app.close();
  assert.match(fs.readFileSync(path.join(home, "log.txt"), "utf8"), /error Window crash: \w+/);
});

test("a normal quit says nothing, and a killed mun offers a report once", async () => {
  await open();
  await page.locator(".foot").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#sudden").isHidden(), true);
  const { pid } = JSON.parse(fs.readFileSync(path.join(home, "running.json"), "utf8"));
  const dead = new Promise((r) => app.process().once("exit", r));
  process.kill(pid, "SIGKILL");
  await dead;
  await open();
  await page.locator("#sudden").waitFor();
  await snap("report-sudden");
  await page.locator("#sudden [data-report]").click();
  await shown();
  assert.match(await frame().locator("#text").inputValue(), /end: mun closed without shutting down/);
  await leave(() => page.keyboard.press("Escape"));
  await page.reload();
  await page.locator(".foot").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#sudden").isHidden(), true);
  await app.close();
});

test("opening mun again while it's open changes nothing", async () => {
  await open();
  await page.locator(".foot").waitFor();
  const file = path.join(home, "races.json");
  const races = JSON.stringify([{ id: "r1", status: "copying", lanes: [] }]);
  fs.writeFileSync(file, races);
  const env = { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
  const two = spawnSync(app.process().spawnfile, [...args, own(env)], { cwd, env, timeout: 20000 });
  assert.equal(two.status, 0);
  assert.equal(fs.readFileSync(file, "utf8"), races);
  fs.rmSync(file);
  await app.close();
});

test("when mun can't start, a window says why and can report it", async () => {
  const odd = path.join(home, "odd");
  fs.mkdirSync(odd);
  fs.writeFileSync(path.join(odd, "agents.json"), '[{"id":7}]');
  await open(odd);
  await page.locator("h2", { hasText: "mun couldn't start" }).waitFor();
  assert.match(await page.locator("#text").inputValue(), /mun couldn't start\nTypeError.*, at src\/store\.js:\d+/);
  await snap("report-broken");
  await page.locator("#open").click();
  await page.waitForTimeout(500);
  assert.match((await urls())[0], /^https:\/\/github\.com\/rakazenmun\/mun\/issues\/new\?title=Problem/);
  const done = new Promise((r) => app.process().once("exit", r));
  await page.locator("#close").click().catch((e) => assert.match(e.message, /has been closed/));
  await done;
  app = null;
});
