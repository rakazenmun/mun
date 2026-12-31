import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch, until } from "./launch.js";
import { person, secret } from "../setup-files.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-import-")));
const roam = process.platform === "darwin" ? path.join(home, "Library", "Application Support") : process.platform === "win32" ? path.join(home, "AppData", "Roaming") : path.join(home, ".config");
const shots = process.env.MUN_E2E_SHOTS;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `import-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

async function audit(where, name) {
  await page.evaluate(axe);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(250);
    await snap(`${name}-${colorScheme}`);
    const bad = await page.evaluate(async (where) => (await window.axe.run(where, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)}`)), where);
    assert.deepEqual(bad, [], `${where} ${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const one = (name) => page.locator("#import .one").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });

test.before(async () => {
  person(home, roam);
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), MUN_HOME: path.join(home, ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
  for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME", "CURSOR_CONFIG_DIR"]) delete env[k];
  app = await launch({ env });
  page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForSelector("main h1");
});

test.after(async () => {
  await app?.close();
});

test("the first page leads to the import, and it shows what Cursor has with keys and servers unticked", async () => {
  await page.click('.empty a[href="#/settings/import"]');
  await page.waitForSelector("#import .row");
  assert.equal(await page.locator('.set-nav [aria-current="page"]').innerText(), "Import");
  await audit("#main", "apps");
  await page.click('a[href="#/settings/import/cursor"]');
  await page.waitForSelector("#import form");
  assert.equal(await page.locator('.set-nav [aria-current="page"]').innerText(), "Import");
  assert.equal(await page.locator('#import :is([name="pick"], [name="copy"], [name="every"], [name="rule"]):checked').count(), 0);
  assert.equal(await page.locator("#import :is(img, pre b)").count(), 0);
  assert.match(await one("User Rules").locator("pre").innerText(), /<b>Never<\/b> push\./);
  assert.match(await page.innerText("#import"), /Not in git: \.cursor\/rules\/mine\.mdc/);
  assert.equal((await page.content()).includes(secret), false);
  await one("shopdb").locator('[name="pick"]').check();
  await one("echo").locator('[name="pick"]').check();
  await audit("#main", "pick");
  assert.deepEqual(await page.$$eval("#import, #import .list", (all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).length), 0);
});

test("a tick stays when an agent does something, and the result says what came and what didn't", async () => {
  await one("echo").locator('[name="every"]').check();
  await one("shopdb").locator('[name="copy"]').check();
  await one("tone.mdc").locator('[name="rule"]').check();
  await api("POST", "/api/agents", { keyId: "test", name: "Ada", model: "test" });
  await page.waitForTimeout(300);
  assert.equal(await one("tone.mdc").locator('[name="rule"]').isChecked(), true);
  await page.locator("#import .btn.blue").focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector("#im-busy");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "What came over");
  await page.waitForFunction(() => document.getElementById("im-busy").textContent === "41 chats in Old Chats");
  const text = await page.innerText("#import");
  assert.match(text, /echo is on for every agent\. shopdb is added, but no agent has it yet\./);
  assert.match(text, /Every agent now follows tone\.mdc\./);
  assert.match(text, /1 rule\s+Not ticked\./);
  assert.match(text, /It uses SSE/);
  await audit("#main", "done");
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, ".mun", "mcp.json"), "utf8"))[1].env.SHOP_TOKEN, secret);
  assert.equal(await page.locator(".pal-row").count(), 0);
  await go("#/settings/import");
  await page.click('a[href="#/settings/import/cursor/last"]');
  await page.waitForFunction(() => /41 chats in Old Chats/.test(document.getElementById("import").textContent));
  await go("#/old");
  await page.waitForFunction(() => document.querySelectorAll("#old-list .row").length === 41);
});

test("one switch turns a server on for every agent, and one agent can leave it out", async () => {
  await go("#/settings/mcp");
  await page.waitForFunction(() => document.querySelectorAll("#mcp .dot.on").length === 2);
  assert.match(await page.innerText("#mcp"), /2 tools, about \d+ tokens in each message/);
  await audit("#main", "servers");
  await page.locator("[data-mcp-all]").nth(1).check();
  await until(page, async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).mcp.every((s) => s.all));
  const [ada] = (await api("GET", "/api/state")).agents;
  await go(`#/agent/${ada.id}`);
  await page.waitForSelector("#feed");
  assert.match(await page.innerText("#guide"), /Your notes[\s\S]*tone\.mdc/i);
  await page.click('[data-act="edit-agent"]');
  await page.waitForSelector('#sheet [name="mcp"]');
  assert.equal(await page.locator('#sheet [name="mcp"]:checked').count(), 2);
  await page.locator('#sheet [name="mcp"]').first().uncheck();
  await page.locator('#sheet label:has([name="mcp"])').first().scrollIntoViewIfNeeded();
  await snap("agent");
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet", { state: "hidden" });
  const s = await api("GET", "/api/state");
  assert.deepEqual([s.agents[0].mcp, s.agents[0].mcpOff], [[], [s.mcp[0].id]]);
});

test("Cursor's shortcuts work next to mun's own, and can be turned off", async () => {
  const [ada] = (await api("GET", "/api/state")).agents;
  await go("#/settings/general");
  assert.equal(await page.locator("[data-keys]").inputValue(), "cursor");
  await page.keyboard.press(`${mod}+l`);
  await page.waitForSelector('#sheet [data-form="agent"]');
  await page.keyboard.press("Escape");
  if (mod === "Meta") await go(`#/agent/${ada.id}`);
  else await page.keyboard.press(`${mod}+]`);
  await page.waitForFunction((id) => location.hash === `#/agent/${id}`, ada.id);
  await page.waitForSelector(".composer textarea");
  await page.keyboard.press(`${mod}+i`);
  assert.equal(await page.evaluate(() => document.activeElement.matches(".composer textarea")), true);
  await page.keyboard.press(`${mod}+e`);
  await page.waitForFunction(() => location.hash === "#/agents");
  await page.keyboard.press(`${mod}+/`);
  await page.waitForSelector("#sheet .keys");
  assert.match(await page.innerText("#sheet"), /From Cursor[\s\S]*Stop the agent/);
  await audit("#sheet", "keys");
  await page.keyboard.press("Escape");
  await go("#/settings/general");
  const kept = page.waitForResponse((r) => r.request().method() === "PATCH");
  await page.selectOption("[data-keys]", "");
  await kept;
  await until(page, async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).settings.keys === "");
  await page.locator("h1").click();
  await page.keyboard.press(`${mod}+e`);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => location.hash), "#/settings/general");
});

test("your own notes are added, read and removed on the Rules page", async () => {
  await go("#/rules");
  await page.waitForSelector("#yours summary");
  await page.click('[data-act="add-notes"]');
  await page.fill('#sheet [name="name"]', "House");
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet .err:visible");
  await page.fill('#sheet [name="text"]', "Use <b>tabs</b>.");
  await page.click("#sheet .btn.blue");
  await page.waitForFunction(() => document.querySelectorAll("#yours summary").length === 2);
  await page.locator("#yours summary").last().click();
  assert.equal(await page.locator("#yours pre").last().innerText(), "Use <b>tabs</b>.");
  await audit("#main", "rules");
  await page.locator('#yours [data-act="guide-drop"]').last().click();
  await page.waitForFunction(() => document.querySelectorAll("#yours summary").length === 1);
  await page.setViewportSize({ width: 500, height: 800 }).catch(() => {});
  await go("#/settings/import/cursor");
  await page.waitForSelector("#import form");
  await snap("small");
  assert.deepEqual(errors, []);
});
