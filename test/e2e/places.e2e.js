import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-places-"));
const shots = process.env.MUN_E2E_SHOTS;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const pages = ["Chat", "Boss", "Dashboard", "Agents", "Tasks", "Projects", "Settings"];
const moved = [
  ["keys", "API Keys", "Settings"],
  ["local", "Local Models", "Settings"],
  ["router", "Router", "Settings"],
  ["rules", "Rules", "Settings"],
  ["plugins", "Plugins", "Settings"],
  ["p/theme-studio/studio", "Theme Studio", "Settings"],
  ["race", "Race", "Chat"],
  ["debate", "Debate", "Chat"],
  ["scores", "Scores", "Dashboard"],
];
const errors = [];
const mock = await mockServer();
let app;
let page;
let ada;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `places-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const hash = (want) => page.waitForFunction((h) => location.hash === h, want);
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);
const nav = () => page.locator(".side nav a[data-nav]").evaluateAll((l) => l.map((a) => a.querySelector(".nav-name, span")?.textContent.trim() || a.textContent.trim()));
const lit = () => page.locator(".side [aria-current]").first().innerText();
const composer = () => page.locator(".composer textarea");

async function size(w, h) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(300, 400);
    win.setSize(w, h);
  }, [w, h]);
  await page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, w);
}

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  const { id } = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-places-112233" });
  ada = await api("POST", "/api/agents", { keyId: id, name: "Ada", model: "claude-test" });
  await api("POST", "/api/agents", { keyId: id, name: "Bo", model: "claude-test" });
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("the sidebar has seven pages and the old addresses of the rest still work", async () => {
  await size(1240, 820);
  assert.deepEqual(await nav(), pages);
  for (const [at, title, under] of moved) {
    await go(`#/${at}`);
    await page.locator("main h1:visible", { hasText: title }).first().waitFor();
    assert.match(await lit(), new RegExp(`^${under}`), at);
    if (under === "Settings") assert.equal(await page.locator(".set-nav [aria-current]").innerText(), title);
    else {
      await page.locator("main a.up", { hasText: under }).click();
      await hash(`#/${under.toLowerCase()}`);
    }
  }
});

test("search opens every page by its name", async () => {
  for (const [at, title] of moved) {
    await go("#/tasks");
    await page.keyboard.press(`${mod}+k`);
    await page.keyboard.type(title);
    await page.locator('#pal-list [aria-selected="true"]', { hasText: new RegExp(`^${title}`) }).waitFor();
    await page.keyboard.press("Enter");
    await hash(`#/${at}`);
  }
});

test("a page you keep stays in the sidebar until you take it out", async () => {
  await go("#/race");
  const pin = page.getByRole("button", { name: "Keep Race in the sidebar" });
  await pin.click();
  await page.locator('.side a[href="#/race"]').waitFor();
  assert.deepEqual(await nav(), [...pages.slice(0, 6), "Race", "Settings"]);
  assert.match(await lit(), /^Race/);
  await snap("pinned");
  await page.reload();
  await page.locator('.side a[href="#/race"]').waitFor();
  await pin.click();
  await page.locator('.side a[href="#/race"]').waitFor({ state: "detached" });
  assert.deepEqual(await nav(), pages);
});

test("what you typed goes into the race or the debate you start", async () => {
  for (const [name, what] of [["Race", "race"], ["Debate", "debate"]]) {
    await go("#/chat");
    await composer().fill(`Which file does the ${what} change?`);
    await page.locator(`main [data-act="start-${what}"]`).click();
    await hash(`#/${what}`);
    await page.locator("main h1", { hasText: name }).waitFor();
    assert.equal(await page.locator(`form[data-form="${what}"] textarea`).first().inputValue(), `Which file does the ${what} change?`);
    await go("#/chat");
    assert.equal(await composer().inputValue(), "");
  }
});

test("words in a message box are still there after a look at another page", async () => {
  await go("#/chat");
  await composer().fill("half a thought");
  await go(`#/agent/${ada.id}`);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  assert.equal(await composer().inputValue(), "");
  await composer().fill("for Ada");
  await go("#/chat");
  await page.locator("main h1", { hasText: "Chat" }).waitFor();
  assert.equal(await composer().inputValue(), "half a thought");
  await composer().fill("");
  await go(`#/agent/${ada.id}`);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  assert.equal(await composer().inputValue(), "for Ada");
  await composer().fill("");
});

test("a debate that is on shows above the message box and opens from there", async () => {
  mock.queue.anthropic.push(Object.assign([{ text: "Tabs, because they fit any screen." }], { pace: 1500 }), ...Array(9).fill([{ text: "ok" }]));
  await go("#/debate");
  const form = page.locator('form[data-form="debate"]');
  await form.locator("textarea").first().fill("Tabs or spaces?");
  await form.locator("button.blue").click();
  await go("#/chat");
  const row = page.locator("#going a", { hasText: "Tabs or spaces?" });
  await row.waitFor();
  assert.match(await row.innerText(), /Round 1 of \d/);
  await snap("going");
  await row.click();
  await hash("#/debate");
});

test("a small window shows the parts of Settings as a list with a way back", async () => {
  await size(900, 700);
  await go("#/settings");
  await page.locator(".set-nav h1").waitFor();
  assert.equal(await page.locator(".prefs > .page").isVisible(), false);
  await snap("settings-small");
  await page.locator(".set-nav a", { hasText: "Local Models" }).click();
  await page.locator("main h1:visible", { hasText: "Local Models" }).waitFor();
  assert.equal(await page.locator(".set-nav").isVisible(), false);
  await page.locator("main a.up:visible", { hasText: "Settings" }).click();
  await page.locator(".set-nav h1").waitFor();
});

test("all seven pages fit at the top on a phone", async () => {
  await size(390, 760);
  await go("#/chat");
  await page.waitForTimeout(300);
  const wide = await page.evaluate(() => [...document.querySelectorAll(".side nav a[data-nav]")].filter((a) => a.getBoundingClientRect().left < 0 || a.getBoundingClientRect().right > innerWidth + 1).map((a) => a.textContent.trim()));
  assert.deepEqual(wide, []);
  await snap("phone");
  // a plugin's page makes it eight, and a small phone has 360 px
  await size(360, 740);
  const over = await page.evaluate(() => {
    const nav = document.querySelector(".side nav");
    const more = [...nav.querySelectorAll("a[data-nav]")].at(-1).cloneNode(true);
    more.lastChild.textContent = "Chat Log";
    nav.append(more);
    const by = nav.scrollWidth - nav.clientWidth;
    more.remove();
    return by;
  });
  assert.ok(over <= 1, `${over} px too wide`);
});

test("an answer doesn't scroll away from the button the keyboard is on", async () => {
  mock.queue.by.Ada = [[{ tool: "list_files", input: { path: "." } }], [{ text: "The folder is empty." }], [{ text: Array(14).fill("One more line.").join("\n\n") }]];
  await size(1240, 820);
  await go(`#/agent/${ada.id}`);
  await api("POST", "/api/chat", { to: "Ada", text: "Look around", project: "main" });
  await page.locator("main .feed", { hasText: "The folder is empty." }).waitFor();
  await page.locator("main .feed summary").first().focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await api("POST", "/api/chat", { to: "Ada", text: "Say more", project: "main" });
  await page.locator("main .feed", { hasText: "One more line." }).waitFor();
  await page.waitForTimeout(600);
  const at = await page.evaluate(() => ({
    over: document.querySelector("main").scrollHeight - innerHeight,
    left: document.activeElement.getBoundingClientRect().top - document.querySelector("main .head.sticky").getBoundingClientRect().bottom,
  }));
  assert.ok(at.over > 100, "the answer has to be longer than the window");
  assert.ok(at.left >= 0, `the button the keyboard is on went ${-at.left}px under the title`);
});

test("every page reads right to a screen reader, light and dark", async () => {
  await size(1240, 820);
  await page.evaluate(axe);
  const bad = [];
  for (const at of ["chat", "dashboard", "agents", "tasks", "projects", "settings", "settings/walls", "settings/devices", "settings/mcp", ...moved.map(([at]) => at)]) {
    await go(`#/${at}`);
    await page.locator("main h1:visible").first().waitFor();
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(250);
      const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
      bad.push(...found.map((f) => `${at} ${colorScheme} ${f}`));
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  assert.deepEqual(bad, []);
});

test("the pages threw no errors", () => {
  assert.deepEqual(errors, []);
});
