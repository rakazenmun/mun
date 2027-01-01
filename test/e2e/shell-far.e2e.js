import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-shell-far-")));
const bin = fileURLToPath(new URL("../../bin/mun.js", import.meta.url));
const env = { ...process.env, MUN_HOME: path.join(top, ".mun"), MUN_TEST_MODEL: "1", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", PORT: "0" };
delete env.NODE_TEST_CONTEXT;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
let back;
let app;
let page;
let browser;
let link;
let ada;
const errors = [];

const until = async (fn, what) => {
  for (const end = Date.now() + LATE; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came.`);
};
const call = async (method, url, data) => (await fetch(link.origin + url, { method, headers: { "x-mun-token": link.searchParams.get("k"), "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
const rows = (p) => p.locator("mun-term iframe").contentFrame().locator(".xterm-rows > div");
const screen = async (p) => (await rows(p).allTextContents()).join("\n").replaceAll("\u00a0", " ");

async function works(p, word) {
  await p.locator("#term-btn").click();
  await until(async () => (await screen(p)).trim(), "A prompt");
  await until(() => p.evaluate(() => document.activeElement.matches("mun-term iframe")), "The focus");
  await p.keyboard.type(`echo ${word.slice(0, 2)}''${word.slice(2)}`);
  await p.keyboard.press("Enter");
  await until(async () => (await screen(p)).includes(word), word);
}

async function newWindow(url) {
  const [p] = await Promise.all([app.waitForEvent("window"), app.evaluate(({ BrowserWindow }, url) => void new BrowserWindow({ width: 1200, height: 800, webPreferences: { sandbox: true, partition: `browser-${Math.random()}` } }).loadURL(url), url)]);
  p.setDefaultTimeout(LATE);
  p.on("pageerror", (e) => errors.push(e.stack));
  await p.locator("#side-agents [data-agent]").first().click();
  await p.locator(`.head [data-agent="${ada.id}"]`).waitFor();
  return p;
}

test.before(async () => {
  back = spawn(process.execPath, [bin], { env });
  link = new URL(await new Promise((done, fail) => {
    back.stdout.on("data", (d) => /(http\S+\?k=\w+)/.test(d) && done(/(http\S+\?k=\w+)/.exec(d)[1]));
    back.stderr.on("data", (d) => fail(new Error(String(d))));
  }));
  const folder = path.join(top, "shop");
  fs.mkdirSync(folder);
  ada = await call("POST", "/api/agents", { keyId: "test", name: "Ada", model: "mun-test", folder });
  app = await launch({ env });
  page = await app.firstWindow();
  page.setDefaultTimeout(LATE);
  page.on("pageerror", (e) => errors.push(e.stack));
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
});

test.after(async () => {
  await app?.close();
  back.kill();
  if (back.exitCode === null && back.signalCode === null) await new Promise((done) => back.on("exit", done));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  assert.deepEqual(errors, []);
});

test("the app's window on a mun in the background opens one", async () => {
  await works(page, "fromapp");
});

test("the browser version on this computer does too, and sees the same one", async () => {
  browser = await newWindow(link.href);
  assert.equal(await browser.evaluate(() => window.mun), undefined);
  await works(browser, "frombrowser");
  assert.match(await screen(browser), /fromapp/);
  assert.match(await browser.evaluate(() => fetch("mun-shell://app/shell/index.html").then((r) => String(r.status), (err) => err.name)), /TypeError/, "the app's own way in is only for its window");
  await until(async () => /frombrowser/.test(await screen(page)), "The same text in the app");
});

test("losing the connection for a moment doesn't end what runs in it", async () => {
  const frame = browser.locator("mun-term iframe").contentFrame();
  const box = frame.locator("#empty");
  const off = "**/shell/run/**";
  const tabs = await frame.locator("#tabs [data-id]").evaluateAll((all) => all.map((x) => x.dataset.id));
  await browser.route(off, (r) => r.abort());
  await browser.keyboard.type("x");
  await box.getByText("Not connected. Trying again.").waitFor();
  assert.equal(await box.getByRole("button").count(), 0);
  await browser.unroute(off);
  await box.waitFor({ state: "hidden" });
  await browser.keyboard.type("echo ba''ck");
  await browser.keyboard.press("Enter");
  await until(async () => (await screen(browser)).includes("back"), "What was typed after it");
  assert.match(await screen(browser), /frombrowser/);
  assert.deepEqual(await frame.locator("#tabs [data-id]").evaluateAll((all) => all.map((x) => x.dataset.id)), tabs);
});

test("with two windows on one terminal it fits the one you type in, and a program gets one answer", async () => {
  const folder = path.join(top, "shop");
  fs.writeFileSync(path.join(folder, "size.cjs"), "console.log('si' + 'ze=' + process.stdout.rows + '.')");
  fs.writeFileSync(path.join(folder, "ask.cjs"), "process.stdin.setRawMode(true); let got = ''; process.stdin.on('data', (d) => (got += d)); process.stdout.write('\\x1b[6n'); setTimeout(() => { console.log('\\r\\nans' + 'wers=' + got.split('R').length); process.exit(); }, 1500)");
  const run = (file) => `${process.platform === "win32" ? "& " : ""}"${process.execPath}" ${file}`;
  const enter = async (p, text) => {
    await p.locator("mun-term iframe").contentFrame().locator(".xterm-helper-textarea").focus();
    await p.keyboard.type(text);
    await p.keyboard.press("Enter");
  };
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getContentSize()[1] !== 560 && w.webContents.getURL().includes("agent"))?.setContentSize(1200, 560));
  await until(async () => (await rows(page).count()) !== (await rows(browser).count()), "Two sizes");
  for (const p of [page, browser, page]) {
    await enter(p, run("size.cjs"));
    const high = await rows(p).count();
    await until(async () => (await screen(p)).split("size=").at(-1).startsWith(`${high}.`), `Size ${high}`);
  }
  await enter(page, run("ask.cjs"));
  await until(async () => /answers=\d/.test(await screen(page)), "The answers");
  assert.match(await screen(page), /answers=2/, "one R makes two pieces");
  assert.doesNotMatch(await screen(page), /PSConsoleReadLine/);
});

test("a browser that signed in with a link has none until you turn it on", async () => {
  const code = async () => `${link.origin}/#in=${(await call("POST", "/api/devices/code", {})).code}`;
  const phone = await newWindow(await code());
  assert.equal(await phone.locator("#term-btn").count(), 0);
  await phone.keyboard.press("Control+Backquote");
  await phone.waitForTimeout(300);
  assert.equal(await phone.locator("mun-term").count(), 0);
  await phone.close();
  await page.evaluate(() => (location.hash = "#/settings/devices"));
  await page.locator("[data-farshell]").check();
  await until(async () => (await call("GET", "/api/state")).settings.farShell, "The setting");
  const next = await newWindow(await code());
  await works(next, "fromphone");
  await page.locator("[data-farshell]").uncheck();
  await next.locator("mun-term iframe").contentFrame().locator("#empty-text", { hasText: "Terminals are off for phones and other computers." }).waitFor();
  await next.close();
});

test("a plugin with code in mun's page takes it away in the browser, not in the app", async () => {
  const from = path.join(top, "fancy");
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, "mun-plugin.json"), JSON.stringify({ id: "fancy", name: "Fancy", access: ["ui"], web: "web.js" }));
  fs.writeFileSync(path.join(from, "web.js"), "export default () => {};");
  const { stage } = await call("POST", "/api/plugins/inspect", { from });
  await call("POST", "/api/plugins/install", { stage });
  await browser.locator("mun-term iframe").contentFrame().locator("#empty-text", { hasText: "Fancy runs its own code in mun's page" }).waitFor();
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), ada.id);
  await until(async () => /fromphone/.test(await screen(page)), "The app's own");
});
