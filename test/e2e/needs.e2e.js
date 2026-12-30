import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-needs-"));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
const win = process.platform === "win32";
const said = path.join(home, "said.txt");
const bin = path.join(home, "bin");
let app;
let page;
let key;

const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);

const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(250);
};

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("It never came.");
}

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `needs-${name}.png`) }).catch(() => {});
}

const make = async (name, more = {}) => (await call("POST", "/api/agents", { name, keyId: key, model: "claude-opus-5-5", ...more })).id;
const plan = (name) => {
  mock.queue.by[name] = [[{ tool: "show_plan", input: { plan: "1. Look" } }], [{ tool: "send_message", input: { to: "user", text: "ok" } }]];
};
const heard = () => page.evaluate(() => window.heard.splice(0));
const ask = () => page.frameLocator("#ask");

test.before(async () => {
  if (!win) {
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "kate"), `#!/bin/sh\nprintf '%s\\n' "$@" > "${said}"\n`, { mode: 0o755 });
  }
  app = await launch({ env: { ...process.env, PATH: [bin, process.env.PATH].join(path.delimiter), MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.locator("#side-agents").waitFor({ state: "attached" });
  await page.evaluate(() => {
    window.heard = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      window.heard.push(Math.round(this.frequency.value));
      return start.call(this, at);
    };
    window.spoken = [];
    window.voice = true;
    const speech = { getVoices: () => (window.voice ? [{}] : []), addEventListener() {}, cancel() {}, speak: (u) => (window.spoken.push(u.text), setTimeout(() => u.onend(), 30)) };
    Object.defineProperty(window, "speechSynthesis", { value: speech, configurable: true });
  });
  key = (await call("POST", "/api/keys", { provider: "anthropic", label: "Mock", secret: "sk-ant-mock" })).id;
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("each agent plays its own tune when it starts waiting", async () => {
  await go(`#/agent/${await make("Ada", { plan: true })}`);
  await make("Bo", { plan: true });
  plan("Ada");
  await call("POST", "/api/chat", { to: "Ada", text: "go" });
  await page.locator("#ask").waitFor();
  const ada = await until(async () => (await page.evaluate(() => window.heard.length)) >= 3 && heard());
  assert.equal(ada.length, 3);
  plan("Bo");
  await call("POST", "/api/chat", { to: "Bo", text: "go" });
  const bo = await until(async () => (await page.evaluate(() => window.heard.length)) >= 3 && heard());
  assert.notDeepEqual(ada, bo);
});

test("the key goes from one ask to the next, also from inside the ask", async () => {
  assert.match(await ask().locator("h2").innerText(), /^Ada /);
  await page.keyboard.press("ControlOrMeta+j");
  await until(async () => /^Bo /.test(await ask().locator("h2").innerText()));
  await page.waitForTimeout(200);
  assert.match(await page.locator("main h1").innerText(), /^Bo/);
  await snap("ask");
  await page.keyboard.press("ControlOrMeta+j");
  await until(async () => /^Ada /.test(await ask().locator("h2").innerText()));
  assert.equal(await page.evaluate(() => document.activeElement.id), "ask");
});

test("an ask right after you answered one stays quiet", async () => {
  await page.waitForTimeout(4200);
  await heard();
  await page.evaluate(() => (document.hasFocus = () => true));
  await page.waitForTimeout(500);
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  await page.keyboard.press("ControlOrMeta+j");
  await until(async () => /^Bo /.test(await ask().locator("h2").innerText()));
  await make("Cy", { plan: true });
  plan("Cy");
  await call("POST", "/api/chat", { to: "Cy", text: "go" });
  await until(async () => (await call("GET", "/api/state")).requests.length === 2);
  await page.waitForTimeout(300);
  assert.deepEqual(await heard(), []);
  for (const r of (await call("GET", "/api/state")).requests) await call("POST", `/api/requests/${r.id}`, { choice: "deny" });
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("the key opens the other project where an agent waits", async () => {
  await until(async () => (await call("GET", "/api/state")).agents.every((a) => a.status === "idle"));
  const main = (await call("GET", "/api/state")).project;
  await go("#/chat");
  const { id } = await call("POST", "/api/projects", { name: "Second" });
  await page.waitForTimeout(200);
  const dee = await make("Dee", { plan: true, project: id });
  await call("PATCH", `/api/projects/${main}`, { current: true });
  await page.waitForTimeout(4200);
  await go("#/agents");
  await page.locator("body").press("ControlOrMeta+j");
  assert.equal(await page.locator("#toast").innerText(), "Nothing needs you right now.");
  plan("Dee");
  await call("POST", "/api/chat", { to: "Dee", text: "go", project: id });
  await page.locator("#ask-rows button", { hasText: "Deein project Second" }).waitFor();
  assert.equal(await page.locator("#ask").count(), 0);
  await page.keyboard.press("ControlOrMeta+j");
  await page.waitForURL(new RegExp(`#/agent/${dee}$`));
  assert.equal(await page.locator("#side-project").innerText(), "Second");
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("Say its name speaks, and plays the tune on a computer with no voice", async () => {
  await go("#/settings/general");
  const pick = page.locator("[data-sound]");
  await heard();
  await pick.selectOption("name");
  await until(() => page.evaluate(() => window.spoken.length > 1));
  assert.match((await page.evaluate(() => window.spoken))[0], /^Ada needs your OK$/);
  assert.deepEqual(await heard(), []);
  await snap("settings");
  await page.evaluate(() => (window.voice = false));
  await page.locator('[data-act="sound"]').click();
  await until(() => page.evaluate(() => window.heard.length >= 3), 15000);
  await page.locator("#toast", { hasText: "This computer has no voice" }).waitFor();
});

test("off is off", async () => {
  await page.locator("[data-sound]").selectOption("off");
  await page.locator('[data-act="sound"]:disabled').waitFor();
  await page.waitForTimeout(200);
  await heard();
  await page.waitForTimeout(2500);
  assert.deepEqual(await heard(), []);
  await page.evaluate(() => (document.hasFocus = () => false));
  const eve = await make("Eve", { plan: true });
  plan("Eve");
  await call("POST", "/api/chat", { to: "Eve", text: "go" });
  await page.locator("#asks").waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await heard(), []);
  await call("POST", `/api/agents/${eve}/stop`);
  await page.locator("#asks").waitFor({ state: "hidden" });
});

test("the system's own alert sound stays off while mun plays one", async () => {
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    Notification.prototype.show = function () {
      globalThis.notes.push([this.title, this.silent]);
    };
    Notification.isSupported = () => true;
    BrowserWindow.getAllWindows()[0].isFocused = () => false;
  });
  await call("PATCH", "/api/settings", { sound: "tune" });
  const fay = await make("Fay", { plan: true });
  plan("Fay");
  await call("POST", "/api/chat", { to: "Fay", text: "go" });
  assert.deepEqual(await until(() => app.evaluate(() => globalThis.notes.find(([t]) => t.startsWith("Fay")))), ["Fay needs your OK", true]);
  await call("POST", `/api/agents/${fay}/stop`);
  await page.locator("#asks").waitFor({ state: "hidden" });
});

test("a file and a change open in the editor at the line", { skip: win }, async () => {
  await call("PATCH", "/api/settings", { editor: "kate" });
  await page.reload();
  await page.locator("#side-agents a").first().waitFor();
  const gus = await make("Gus");
  const text = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
  mock.queue.by.Gus = [[{ tool: "write_file", input: { path: "a b.js", content: text } }], [{ tool: "edit_file", input: { path: "a b.js", old: "line 30", new: "line thirty" } }], [{ tool: "send_message", input: { to: "user", text: "done" } }]];
  await call("POST", "/api/chat", { to: "Gus", text: "write" });
  await until(async () => (await call("GET", `/api/agents/${gus}/changes`)).changes?.length === 2);
  await go(`#/agent/${gus}`);
  const got = async () => {
    await until(() => fs.existsSync(said) && fs.readFileSync(said, "utf8").includes(".js"));
    const out = fs.readFileSync(said, "utf8").trim().split("\n");
    fs.rmSync(said);
    return out;
  };
  const row = page.locator("#files > div", { hasText: "a b.js" });
  await row.hover();
  await snap("files");
  await row.getByRole("button", { name: "Open a b.js in Kate" }).click();
  assert.match((await got()).join(), /^\/.*\/a b\.js$/);
  await go(`#/agent/${gus}/changes`);
  const button = page.locator("mun-lines button", { hasText: "Open in Kate" });
  await button.click();
  assert.deepEqual((await got()).slice(0, 2), ["-l", "30"]);
  await snap("diff");
  await page.locator("mun-lines .ln.add").first().focus();
  await page.keyboard.press("ArrowDown");
  await button.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual((await got()).slice(0, 2), ["-l", "31"]);
});

// it closes every TextEdit or Notepad after, so only on a test machine
test("the system's own text editor opens a file", { skip: process.platform === "linux" || !process.env.CI }, async () => {
  await call("PATCH", "/api/settings", { editor: win ? "notepad" : "textedit" });
  const hal = await make("Hal");
  const { agent } = await call("GET", `/api/agents/${hal}`);
  const name = win ? "a & calc b.txt" : "$(touch ran) b.txt";
  fs.writeFileSync(path.join(agent.folder, name), "hello\n");
  assert.equal((await call("POST", `/api/agents/${hal}/open`, { path: name, line: 1 })).name, win ? "Notepad" : "TextEdit");
  const list = () => execFileSync(win ? "tasklist" : "ps", win ? ["/fo", "csv"] : ["-axo", "comm="], { encoding: "utf8" });
  try {
    await until(() => (win ? /notepad/i : /TextEdit/).test(list()), 20000);
    assert.doesNotMatch(list(), /\bcalc/i);
    assert.ok(!fs.existsSync(path.join(agent.folder, "ran")));
  } finally {
    execFileSync(win ? "taskkill" : "pkill", win ? ["/f", "/im", "notepad.exe"] : ["-x", "TextEdit"]);
  }
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
