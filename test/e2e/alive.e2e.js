import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

process.env.MUN_CLAUDE_BIN = "";
process.env.MUN_CODEX_BIN = "";
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-alive-"));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
let app;
let page;
let id;

const api = (method, url, data) => page.evaluate(([method, url, data]) => fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) }).then((r) => r.json()), [method, url, data]);
const say = async (text) => {
  await page.locator('form[data-form="say"] textarea').fill(text);
  await page.locator('form[data-form="say"] .send').click();
};
const now = (text) => page.locator("#now", { hasText: text });

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `alive-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function audit(where) {
  await page.evaluate(axe);
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  mock.queue.tags = ["granite4:3b"];
  mock.queue.caps["granite4:3b"] = ["completion", "tools"];
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_OLLAMA_HOST: mock.url, MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("form.quick").waitFor();
  id = (await api("POST", "/api/agents", { name: "Rosa", keyId: "local", model: "granite4:3b" })).id;
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), id);
  await page.locator("#hint").waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a quiet model shows what it's waiting for and a clock that goes on", async () => {
  mock.queue.ollama.push([{ hold: true }]);
  await say("Make me a list");
  await now("Waiting for granite4:3b to load and answer").waitFor();
  await now("Free models run on this computer, so the first words can take a few minutes.").waitFor();
  const clock = page.locator("#now .time");
  const first = parseInt(await clock.innerText());
  await page.waitForFunction((n) => parseInt(document.querySelector("#now .time").textContent) > n + 1, first);
  assert.equal(await page.locator("#now").evaluate((el) => !!el.closest("[aria-live], [role=status]")), false);
  await snap("1-waiting");
  await audit("waiting");
});

test("the clock goes on from where it was after a reload", async () => {
  const before = parseInt(await page.locator("#now .time").innerText());
  await page.reload();
  await now("Waiting for granite4:3b to load and answer").waitFor();
  assert.ok(parseInt(await page.locator("#now .time").innerText()) >= before);
});

test("the chat says it too", async () => {
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator("#busy", { hasText: "Rosa is working. Click the name to watch." }).waitFor();
  assert.match(await page.locator("#busy").innerText(), /Waiting for granite4:3b to load and answer · \d+s/);
  await page.evaluate(() => (window.link = document.querySelector("#busy a")));
  await page.waitForTimeout(2200);
  assert.equal(await page.evaluate(() => window.link === document.querySelector("#busy a")), true, "the clock doesn't draw the line again");
  await snap("2-chat");
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), id);
});

test("Stop says how to go on, and try again does", async () => {
  await now("Waiting for").waitFor();
  await page.locator('.head [data-act="stop"]').click();
  const note = page.locator("#feed > .ev-note", { hasText: "Stopped." });
  await note.getByText("Send a message to go on, or").waitFor();
  assert.equal(await page.locator("#now").isVisible(), false);
  await snap("3-stopped");
  mock.queue.ps = [{ name: "granite4:3b", size: 2e9 }];
  mock.queue.ollama.push([{ hold: true }]);
  await note.getByRole("button", { name: "try again" }).click();
  await page.locator("#feed > .ev-note:last-child", { hasText: "Trying again." }).waitFor();
  assert.equal(await note.locator(".go").isVisible(), false);
  await now("Waiting for granite4:3b to answer").waitFor();
  await page.locator('.head [data-act="stop"]').click();
  await note.nth(1).locator(".go").waitFor();
});

test("Retry answers the press and the old error keeps no button", async () => {
  mock.queue.fail.ollama = { status: 500, message: "out of luck" };
  await say("Try this");
  const err = page.locator("#feed > .ev-error");
  await err.locator(".retry").first().waitFor();
  delete mock.queue.fail.ollama;
  mock.queue.ollama.push([{ hold: true }]);
  await err.locator('[data-act="retry"]').click();
  await page.locator("#feed > .ev-note:last-child", { hasText: "Trying again." }).waitFor();
  assert.equal(await err.locator('[data-act="retry"]').isVisible(), false);
  await now("Waiting for granite4:3b to answer").waitFor();
  await snap("4-retry");
  await page.locator('.head [data-act="stop"]').click();
  await page.locator("#feed > .ev-note:last-child .go").waitFor();
});

test("a failed step says why, on its row and in the chat", async () => {
  mock.queue.ollama.push([{ tool: "read_file", input: { path: "Documents/lasagna.txt" } }], [{ hold: true }]);
  await say("Read my lasagna recipe");
  const row = page.locator("#feed > .ev-tool.failed");
  await row.waitFor();
  assert.equal(await row.locator(".r").innerText(), "failed, no such file");
  await row.locator("summary").click();
  await row.getByText("There's no Documents/lasagna.txt in this agent's own folder. If it's somewhere else on this computer, attach it or give its full path.").waitFor();
  await snap("5-failed");
  await audit("failed step");
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.locator("#busy", { hasText: "The last step failed: read Documents/lasagna.txt, no such file" }).waitFor();
  await snap("6-chat-failed");
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), id);
  await now("Waiting for").waitFor();
  await page.locator('.head [data-act="stop"]').click();
  await page.locator("#feed > .ev-note:last-child .go").waitFor();
});

test("an edit opens to its lines", async () => {
  mock.queue.ollama.push([{ tool: "write_file", input: { path: "plan.txt", content: "one\ntwo\nthree\n" } }], [{ tool: "edit_file", input: { path: "plan.txt", old: "two", new: "2" } }], [{ text: "Done." }]);
  await say("Write the plan");
  await page.locator("#feed", { hasText: "Done." }).waitFor();
  await page.locator("#now").waitFor({ state: "hidden" });
  const row = page.locator("#feed > .ev-tool", { hasText: "edit · 1 place" });
  await row.locator("summary").click();
  await row.locator(".ln.del", { hasText: "two" }).waitFor();
  await row.locator(".ln.add", { hasText: "2" }).waitFor();
  await snap("7-edit");
  await audit("edit row");
  await row.locator("summary").click();
  await row.locator(".diff").waitFor({ state: "detached" });
});

test("the changes page starts with the newest change open", async () => {
  await page.locator('[aria-label="See All changes"]').click();
  await page.locator("#changes .change:first-child .ln.add", { hasText: "2" }).waitFor();
  assert.equal(await page.locator("#changes mun-lines").count(), 1);
  await snap("8-changes");
  await page.locator('#changes .change:first-child [data-act="diff"]').click();
  await page.locator("#changes mun-lines").waitFor({ state: "detached" });
});

test("no page errors", () => assert.deepEqual(errors, []));
