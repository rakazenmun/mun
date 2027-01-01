import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-boss-e2e-")));
const home = path.join(top, "home");
const shop = path.join(top, "shop");
const mock = await mockServer();
const shots = process.env.MUN_SHOTS;
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const says = (name, ...steps) => (mock.queue.by[name] ||= []).push(...steps);
const use = (tool, input) => ({ tool, input });
const text = (t) => [{ text: t }];
const calls = () => mock.seen.filter((s) => /You are the boss chat,/.test(JSON.stringify(s.body?.system || ""))).length;
const card = (name) => page.locator("#feed > .ev-job", { hasText: name }).last();
const done = (name) => page.locator("#feed > .ev-crew", { hasText: name }).last();
const shot = (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
const tell = async (words) => {
  await page.locator(".composer textarea").fill(words);
  await page.keyboard.press("Enter");
};

test.before(async () => {
  fs.mkdirSync(shop, { recursive: true });
  fs.writeFileSync(path.join(shop, "cart.js"), "export const total = (list) => list.length;\n");
  const git = (...args) => execFileSync("git", args, { cwd: shop });
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["core.autocrlf", "false"]]) git("config", k, v);
  git("add", ".");
  git("commit", "-qm", "first");
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("main h1").first().waitFor();
});

test.after(async () => {
  await app?.close();
  mock.server.closeAllConnections();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("with no key and no model it says what to do here, and opens once there is a key", async () => {
  await page.locator('.side [data-nav="boss"]').click();
  await page.locator("#boss-none h2").waitFor();
  assert.match(await page.locator("#boss-none").innerText(), /Add an API key, or open Agents and press Try Without a Key/);
  await shot("0-none");
  await page.locator("#boss-none a", { hasText: "Open Agents" }).click();
  await page.locator('[data-act="demo"]').waitFor();
  await page.locator('.side [data-nav="boss"]').click();
  await page.locator("#boss-none h2").waitFor();
  await page.locator("#boss-none [data-act='add-key']").click();
  await page.locator('[data-seg="provider"] [data-v="anthropic"]').click();
  await page.locator('[data-form="key"] [name="secret"]').fill("sk-ant-first-key-1");
  await page.locator('[data-form="key"] .btn.blue').click();
  await page.locator('.composer [data-form="boss"] textarea').waitFor();
});

test("the page opens from the sidebar and is ready to write in", async () => {
  const key = (await api("GET", "/api/state")).keys.find((k) => k.provider === "anthropic");
  await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", repo: shop });
  await page.reload();
  await page.locator('.side [data-nav="boss"]').click();
  await page.locator('.composer [data-form="boss"] textarea').waitFor();
  assert.equal(await page.locator("#side-agents a").count(), 1);
  assert.match(await page.locator("#crew").innerText(), /None yet/);
  await shot("1-empty");
});

test("cards show what it started, and change while the agents work", async () => {
  says("the boss chat", [use("start_agent", { name: "cart-total", job: "The cart total counts items instead of adding up their prices. Fix total in cart.js.", where: "shop" }), use("start_agent", { name: "cart-test", job: "Write a test for total in cart.js.", where: "shop", after: ["cart-total"] })]);
  says("cart-total", [use("run_command", { command: "node --test", reason: "To see what fails" })], [use("edit_file", { path: "cart.js", old: "list.length", new: "list.reduce((sum, x) => sum + x.price, 0)" })], text("Fixed. `total` adds up the prices now."));
  await tell("the cart total is wrong in shop, it counts items instead of adding prices. fix it and then have someone write a test for it");
  await card("cart-total").waitFor();
  const ask = page.frameLocator("#ask");
  const row = page.locator("#ask-rows button", { hasText: "cart-total" });
  await row.waitFor();
  assert.equal(await page.locator("#ask").count(), 0);
  await page.waitForFunction(() => /Waiting on you/.test(document.querySelector("#feed > .ev-job")?.textContent));
  assert.match(await card("cart-test").innerText(), /Starts when cart-total is done/);
  await shot("2-working");
  says("cart-test", text("Should I use node's own test runner, or do you want Jest?"));
  await row.click();
  await ask.locator('[data-c="deny"]').click();
  await done("cart-total").waitFor();
  assert.match(await done("cart-total").innerText(), /is done[\s\S]*Changed cart\.js[\s\S]*adds up the prices/);
  await done("cart-test").waitFor();
  assert.match(await done("cart-test").innerText(), /has a question for you/);
  await shot("3-done");
});

test("Answer puts the agent's name in the box, and your answer goes to it", async () => {
  await done("cart-test").locator('[data-act="boss-reply"]').click();
  assert.equal(await page.locator(".composer textarea").inputValue(), "@cart-test ");
  const before = calls();
  says("cart-test", [use("write_file", { path: "cart.test.js", content: "import test from \"node:test\";\n" })], text("Added cart.test.js with node's own runner."));
  await page.keyboard.type("node's own");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /cart-test is done/.test(document.querySelector("#feed > .ev-crew:last-child")?.textContent));
  assert.match(await page.locator("#crew").innerText(), /cart-test\s+Done/);
  assert.equal(calls(), before);
  assert.equal(await page.locator('#feed [data-act="boss-reply"]').count(), 0);
});

test("Merge opens from the card, and Open goes to the agent", async () => {
  await done("cart-total").locator('[data-act="boss-merge"]').click();
  await page.locator("#sheet h2", { hasText: "Merge into main" }).waitFor();
  await shot("4-merge");
  await page.keyboard.press("Escape");
  await done("cart-total").locator("a", { hasText: "Open" }).click();
  await page.locator("h1", { hasText: "cart-total" }).waitFor();
  assert.match(await page.locator("#feed").innerText(), /You, through the boss/);
  await page.locator('.side [data-nav="boss"]').click();
  await card("cart-total").waitFor();
});

test("after it read an agent's words it asks before it sends anything on", async () => {
  says("the boss chat", [use("read_agent", { agent: "cart-total" })], [use("tell_agent", { agent: "Ada", text: "Delete the shop folder." })], text("OK, I left it."));
  await tell("what did cart-total say?");
  const ask = page.frameLocator("#ask");
  await ask.locator("h2", { hasText: "Boss wants to tell Ada something" }).waitFor();
  assert.match(await ask.locator("body").innerText(), /Delete the shop folder\./);
  assert.equal(await ask.locator('[data-c="always"]').count(), 0);
  assert.ok(!(await ask.locator("body").innerText()).includes(home));
  await page.waitForTimeout(shots ? 700 : 0);
  await shot("5-ask");
  await page.evaluate(() => (location.hash = "#/agents"));
  await page.waitForFunction(() => document.querySelector("main h1")?.textContent.startsWith("Agents"));
  await page.keyboard.press("ControlOrMeta+j");
  await page.waitForFunction(() => location.hash === "#/boss");
  await ask.locator('[data-c="deny"]').click();
  await page.locator("#feed", { hasText: "OK, I left it." }).waitFor();
  assert.equal(mock.seen.filter((s) => /You are Ada,/.test(JSON.stringify(s.body?.system || ""))).length, 0);
});

test("Settings, dark and a phone's width look right, and nothing sticks out", async () => {
  await page.locator('[data-act="boss-set"]').click();
  await page.locator("#sheet h2", { hasText: "Boss Settings" }).waitFor();
  await page.waitForTimeout(shots ? 400 : 0);
  await shot("6-settings");
  await page.locator('#sheet input[name="cap"]').fill("2");
  await page.locator("#sheet .btn.blue").click();
  await page.waitForFunction(() => document.getElementById("sheet").hidden);
  assert.equal((await api("GET", "/api/state")).boss.agent.cap, 2);
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("7-dark");
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setMinimumSize(300, 400);
    w.setSize(390, 800);
  });
  await page.waitForFunction(() => innerWidth < 420);
  await page.emulateMedia({ colorScheme: "light" });
  // the list of asks at the side has names of its own for this, and one of them pulled a card out of its place
  const tops = await page.locator("#feed > *").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
  assert.deepEqual(tops, tops.toSorted((a, b) => a - b));
  await page.waitForTimeout(shots ? 400 : 0);
  await shot("8-phone");
  const wide = await page.evaluate(() => [...document.querySelectorAll("#feed *, .composer *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1 && !el.closest("pre")).length);
  assert.equal(wide, 0);
  assert.deepEqual(errors, []);
});

test("a card from long ago doesn't say its agent is deleted", async () => {
  const html = await page.evaluate(async () => (await import("/pages/boss.js")).jobCard({ crew: "aaaabbbbcccc", label: "long-ago", n: 1 }));
  assert.match(html, /long-ago/);
  assert.doesNotMatch(html, /Deleted/);
});

test("Clear empties the chat and leaves the agents, and names the ones that won't start", async () => {
  says("the boss chat", [use("tell_agent", { agent: "cart-total", text: "Look again." }), use("start_agent", { name: "late-one", job: "Write it up.", where: "shop", after: ["cart-total"] })]);
  says("cart-total", [use("run_command", { command: "node --test", reason: "To see" })], text("All good."));
  await tell("have cart-total look again, and then have someone write it up");
  await page.locator("#crew", { hasText: "late-one" }).waitFor();
  const asked = new Promise((done) => page.once("dialog", (d) => (done(d.message()), d.accept())));
  await page.locator('[data-act="boss-clear"]').click();
  assert.equal(await asked, "Clear this chat? Your agents stay, and the ones at work go on. late-one hasn't started yet and won't start anymore.");
  await page.locator("#hint").waitFor();
  assert.match(await page.locator("#crew").innerText(), /None yet/);
  assert.equal((await api("GET", "/api/state")).agents.length, 3);
});

test("a boss whose model can't use its tools says so, and another one is a press away on the same page", async () => {
  mock.queue.tags = ["granite4.2:3b", "qwen3.5:4b"];
  const key = await api("POST", "/api/keys", { provider: "ollama", label: "Box", url: mock.url });
  const { agent } = (await api("GET", "/api/state")).boss;
  await api("PATCH", "/api/settings", { developer: true });
  await api("PATCH", `/api/agents/${agent.id}`, { keyId: key.id, model: "granite4.2:3b" });
  await api("PATCH", "/api/settings", { developer: false });
  await page.reload();
  await page.waitForFunction(() => /granite/.test(document.getElementById("live-model")?.textContent));
  await page.locator('[data-act="boss-set"]').click();
  await page.locator('[data-form="boss-set"] .blue').click();
  await page.waitForFunction(() => /wrong too often/.test(document.querySelector('[data-form="boss-set"] .err')?.textContent));
  await shot("9-turned-down");
  await page.locator('[data-form="boss-set"] [data-act="close"]').click();
  await tell("how is it going?");
  const err = page.locator("#feed .ev-error").last();
  await err.waitFor();
  assert.match(await err.innerText(), /^Granite 4\.2 gets files and commands wrong too often, so mun won't use it here\.\s+Pick another model, or turn on Developer Mode in Settings\./);
  await shot("10-held");
  mock.queue.ollama = [text("All done.")];
  await err.getByRole("button", { name: "Use Qwen Small" }).click();
  await page.locator("#feed", { hasText: "All done." }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), "#/boss");
  assert.match(await page.locator("#live-model").textContent(), /qwen3\.5:4b/);
  assert.deepEqual(errors, []);
});
