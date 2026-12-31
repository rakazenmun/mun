import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, until } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-hands-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const ids = {};
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const send = (method) => (url, data) => page.evaluate(async ([method, url, data]) => (await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: JSON.stringify(data) })).json(), [method, url, data]);
const [post, patch] = [send("POST"), send("PATCH")];
const mod = process.platform === "darwin" ? "Meta" : "Control";
const chips = () => page.$$eval(".composer .tray > span", (all) => all.map((x) => x.querySelector("img")?.alt || x.textContent.trim()));

async function find(text) {
  await page.keyboard.press(`${mod}+k`);
  await page.fill("#pal-q", text);
}

function drop(files) {
  return page.evaluate((files) => {
    const data = new DataTransfer();
    for (const [name, size] of files) data.items.add(new File(["x".repeat(size)], name, { type: "text/plain" }));
    const at = document.querySelector("main");
    at.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
    const lit = document.querySelector(".composer form").classList.contains("drop");
    at.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    return lit;
  }, files);
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("main h1");
  for (const name of ["Ada", "Bo"]) ids[name] = (await post("/api/agents", { keyId: "test", model: "mun-test", name })).id;
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("long pasted text and files wait above the box, can be taken off, and go with the message", async () => {
  await go(`#/agent/${ids.Ada}`);
  const box = page.locator(".composer textarea");
  await box.waitFor();
  const long = Array.from({ length: 60 }, (_, i) => `line ${i} of what I pasted`).join("\n");
  const paste = () => box.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, long);
  await paste();
  await paste();
  assert.deepEqual(await chips(), ["Pasted text · 60 lines×", "Pasted text · 60 lines×"]);
  await page.locator('[data-act="peek"]').first().click();
  assert.equal(await page.textContent("#sheet .peek"), long);
  await page.keyboard.press("Escape");
  await page.locator('[data-act="unpaste"]').first().click();
  await page.setInputFiles('.composer input[type="file"]', [
    { name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("the plan") },
    { name: "dot.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") },
    { name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(5_100_000) },
  ]);
  await page.locator(".thumb img").waitFor();
  assert.match(await page.textContent("#toast"), /^big\.png is .*Images can be up to 5 MB/);
  await page.locator('[aria-label="Remove dot.png"]').click();
  assert.deepEqual(await chips(), ["Pasted text · 60 lines×", "plan.txt 8 B×"]);
  await box.fill("Look at this");
  await box.press("Enter");
  await page.locator("#feed", { hasText: "plan.txt" }).waitFor();
  assert.deepEqual(await chips(), []);
  const said = await page.evaluate(async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).chat.find((m) => m.from === "user"));
  assert.equal(said.text, `Look at this\n\n${long}`);
  assert.deepEqual(said.files.map((f) => f.name), ["plan.txt"]);
});

test("files dropped for one agent never end up in another agent's message", async () => {
  await go(`#/agent/${ids.Ada}`);
  await page.locator(".composer textarea").waitFor();
  let free;
  const held = new Promise((r) => (free = r));
  await page.route("**/api/uploads", async (r) => {
    await held;
    await r.continue();
  });
  assert.equal(await drop([["one.txt", 5], ["two.txt", 5]]), true);
  assert.deepEqual(await chips(), ["Adding one.txt…"]);
  await go(`#/agent/${ids.Bo}`);
  await page.locator("main h1", { hasText: "Bo" }).waitFor();
  const saved = page.waitForResponse("**/api/uploads");
  free();
  await saved;
  await page.waitForTimeout(300);
  assert.deepEqual(await chips(), []);
  await page.unroute("**/api/uploads");
});

test("the search box finds and runs things from the keyboard", async () => {
  await go("#/agents");
  await find("zzzz");
  await page.locator(".pal-none", { hasText: "Nothing matches" }).waitFor();
  await page.keyboard.press("ArrowDown");
  await page.fill("#pal-q", "bo");
  await page.keyboard.press("Enter");
  await page.locator("main h1", { hasText: "Bo" }).waitFor();
  assert.equal(await page.isHidden("#sheet"), true);
  await find("sandbox settings");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement.textContent.trim().startsWith("Sandbox"));
  await find("");
  const second = await page.locator(".pal-row").nth(1).textContent();
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(".pal-row.on").textContent(), second);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.locator(".pal-row.on").textContent(), await page.locator(".pal-row").last().textContent());
  await page.keyboard.press("Escape");
  await find("new project");
  await page.keyboard.press("Enter");
  await page.fill('#sheet [name="name"]', "Side");
  await page.click("#sheet .btn.blue");
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await find("ada");
  await page.keyboard.press("Enter");
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
});

test("leaving a page before its pin is saved shows no error", async () => {
  await go("#/scores");
  await page.route("**/api/settings", async (r) => {
    await new Promise((done) => setTimeout(done, 500));
    await r.continue();
  });
  const saved = page.waitForResponse("**/api/settings");
  await page.click('main [data-act="pin"]');
  await go("#/agents");
  await saved;
  await page.waitForTimeout(100);
  assert.doesNotMatch(await page.innerText("#toast"), /null/);
  await page.unroute("**/api/settings");
});

test("right click on an agent opens its menu, and it can move or go", async () => {
  await go("#/agents");
  const row = page.locator(`main [data-agent="${ids.Bo}"]`).first();
  await row.click({ button: "right" });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Open");
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Delete…");
  await page.keyboard.press("Escape");
  assert.equal(await page.isHidden("#menu"), true);
  await row.dblclick();
  await page.locator("#sheet h2", { hasText: "Edit Agent" }).waitFor();
  await page.keyboard.press("Escape");
  await go("#/agents");
  await row.click({ button: "right" });
  await page.click('#menu [data-act="move-agent"]');
  await page.click("#sheet .btn.blue");
  await page.locator("main h1", { hasText: "Bo" }).waitFor();
  await go("#/agents");
  await page.locator(`main [data-agent="${ids.Bo}"]`).first().click({ button: "right" });
  await page.click('#menu [data-act="del-agent"]');
  // a slow disk answers after the agent is gone from the page
  await page.route(`**/api/agents/${ids.Bo}`, async (r) => {
    const response = await r.fetch();
    await new Promise((done) => setTimeout(done, 1000));
    await r.fulfill({ response });
  });
  const gone = page.waitForResponse(`**/api/agents/${ids.Bo}`);
  await page.click('#sheet [data-act="del-now"]');
  await page.locator(`main [data-agent="${ids.Bo}"]`).first().waitFor({ state: "detached" });
  await find("ada");
  await gone;
  await page.waitForTimeout(100);
  assert.equal(await page.inputValue("#pal-q"), "ada");
  await page.keyboard.press("Enter");
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
});

test("a run saves as a GIF that moves", async () => {
  await go(`#/agent/${ids.Ada}`);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  await until(page, async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).agents[0].status === "idle");
  await page.click('.head [data-act="actions"]');
  await page.click('#menu [data-act="gif-run"]');
  await page.locator('#sheet form[data-form="gif"] .btn.blue:enabled').waitFor({ timeout: 60000 });
  const [head, frames] = await page.evaluate(async () => {
    const b = new Uint8Array(await (await fetch(document.querySelector("#sheet img").src)).arrayBuffer());
    let n = 0;
    for (let i = 0; i < b.length - 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 4) n++;
    return [String.fromCharCode(...b.slice(0, 6)), n];
  });
  assert.equal(head, "GIF89a");
  assert.ok(frames > 2, `${frames} frames`);
  await page.keyboard.press("Escape");
});

test("a saved template makes the same agent again", async () => {
  await go("#/agents");
  await page.locator(`main [data-agent="${ids.Ada}"]`).first().click({ button: "right" });
  await page.click('#menu [data-act="save-tpl"]');
  await page.fill('#sheet [name="name"]', "Reader");
  await page.click("#sheet .btn.blue");
  await page.locator(".saved .row", { hasText: "Reader" }).waitFor();
  await page.click('.saved [data-act="use-tpl"]');
  assert.deepEqual([await page.inputValue('#sheet [name="name"]'), await page.inputValue('#sheet [name="model"]'), await page.inputValue('#sheet [name="keyId"]')], ["Reader", "mun-test", "test"]);
  await page.locator('#sheet [name="tpl"]').selectOption("");
  await page.keyboard.press("Escape");
  await page.click('.saved [data-act="del-tpl"]');
  await page.locator(".saved").waitFor({ state: "detached" });
});

test("schedules, triggers and notes save from their forms, and Remove takes them off", async () => {
  await go(`#/agent/${ids.Ada}`);
  await page.locator("#schedules:empty").waitFor({ state: "attached" });
  const plan = async (repeat, more) => {
    await page.click('[data-act="add-schedule"]');
    await page.fill('#sheet [name="text"]', `Check ${repeat}`);
    await page.selectOption('#sheet [name="repeat"]', repeat);
    await more();
    await page.click("#sheet .btn.blue");
    await page.locator("#sheet").waitFor({ state: "hidden" });
  };
  const time = () => page.fill('#sheet [name="time"]', "14:05");
  await plan("day", time);
  await plan("weekday", time);
  await plan("week", async () => {
    await time();
    await page.selectOption('#sheet [name="day"]', "3");
  });
  await plan("hour", time);
  await plan("once", async () => {
    assert.equal(await page.isVisible('#sheet [name="time"]'), false);
    await page.fill('#sheet [name="at"]', "2031-05-06T07:08");
  });
  await page.locator("#schedules .rule").nth(4).waitFor();
  const list = async (id) => (await page.$$eval(`${id} .rule`, (all) => all.map((r) => [...r.querySelectorAll(".kind, .what")].map((x) => x.textContent.trim()).slice(0, 2).join(" | ")))).map((x) => x.replace(/\u202f/g, " "));
  const all = await list("#schedules");
  const pm = /(2:05 PM|14:05)/;
  assert.equal(all.length, 5);
  for (const [i, re] of [/^Every day at .* \| Check day$/, /^Weekdays at .* \| Check weekday$/, /^Wednesdays at .* \| Check week$/, /^Every hour at :05 \| Check hour$/, /May 6.* 7:08|6 May.* 0?7:08/].entries()) assert.match(all[i], re);
  for (const i of [0, 1, 2]) assert.match(all[i], pm);
  await page.click('[aria-label="Remove Check weekday"]');
  await page.waitForFunction(() => document.querySelectorAll("#schedules .rule").length === 4);

  await page.click('[data-act="add-hook"]');
  await page.fill('#sheet [name="text"]', "Add the order");
  await page.click("#sheet .btn.blue");
  await page.click('[data-act="add-trigger"]');
  await page.fill('#sheet [name="repo"]', "me/app");
  await page.fill('#sheet [name="text"]', "Run the tests");
  await page.check('#sheet [value="issue"]');
  await page.selectOption('#sheet [name="how"]', "hook");
  assert.equal(await page.isVisible('#sheet [name="token"]'), false);
  await page.click("#sheet .btn.blue");
  await page.locator("#triggers .rule").nth(1).waitFor();
  assert.deepEqual(await list("#triggers"), ["Webhook from any app | Add the order", "Pushes and new issues on me/app | Run the tests"]);
  await page.click('[aria-label="Remove Run the tests"]');
  await page.locator("#triggers", { hasText: "me/app" }).waitFor({ state: "detached" });

  for (const note of ["Use tabs", "Ship <b>Friday</b>"]) {
    await page.fill('.note-add [name="note"]', note);
    await page.press('.note-add [name="note"]', "Enter");
    await page.locator("#notes .what", { hasText: note }).waitFor();
  }
  const answers = [];
  const slow = (route) => route.request().method() === "POST" ? route.fetch().then((response) => answers.push(() => route.fulfill({ response }))) : route.continue();
  await page.route("**/memory", slow);
  await page.fill('.note-add [name="note"]', "Be short");
  await page.press('.note-add [name="note"]', "Enter");
  await page.locator("#notes .what", { hasText: "Be short" }).waitFor();
  // the next one goes too while the first is still being saved
  await page.fill('.note-add [name="note"]', "Be kind");
  await page.press('.note-add [name="note"]', "Enter");
  await page.locator("#notes .what", { hasText: "Be kind" }).waitFor();
  await page.fill('.note-add [name="note"]', "half a no");
  while (answers.length < 2) await page.waitForTimeout(20);
  for (const answer of answers) await Promise.all([page.waitForResponse("**/memory"), answer()]);
  await page.waitForTimeout(200);
  assert.equal(await page.inputValue('.note-add [name="note"]'), "half a no");
  await page.unroute("**/memory", slow);
  for (const note of ["Be short", "Be kind"]) {
    await page.click(`[aria-label="Remove ${note}"]`);
    await page.locator("#notes .what", { hasText: note }).waitFor({ state: "detached" });
  }
  await page.click('[aria-label="Remove Use tabs"]');
  await page.locator("#notes .what", { hasText: "Use tabs" }).waitFor({ state: "detached" });
  assert.deepEqual(await page.$$eval("#notes .what", (l) => l.map((x) => x.textContent)), ["Ship <b>Friday</b>"]);
});

test("a task moves across the board and says whose it is", async () => {
  await go("#/tasks");
  await page.click('[data-act="add-task"]');
  await page.fill('#sheet [name="title"]', "Buy paint");
  await page.fill('#sheet [name="notes"]', "The **blue** one");
  await page.click("#sheet .btn.blue");
  const col = (n) => page.locator(".board .col").nth(n).locator(".task", { hasText: "Buy paint" });
  await col(0).waitFor();
  assert.match(await col(0).textContent(), /Unassigned/);
  assert.equal(await col(0).locator("strong, b").textContent(), "blue");
  await col(0).locator('[data-act="move-task"]').click();
  await col(1).waitFor();
  await col(1).locator('[data-act="move-task"]').click();
  await col(2).waitFor();
  await col(2).locator('[data-act="move-task"]').click();
  await col(0).locator('[data-act="drop-task"]').click();
  await col(0).waitFor({ state: "detached" });
});

test("what needs you is on the dashboard with its reason, and boxes say how far they are", async () => {
  let set = (s) => s;
  await page.route("**/api/state", async (r) => {
    const s = await (await r.fetch()).json();
    set(s);
    await r.fulfill({ json: s });
  });
  const see = async (hash, change) => {
    set = change;
    await go(hash);
    await page.reload();
    await page.waitForSelector("main h1");
  };
  await see("#/dashboard", (s) => {
    Object.assign(s.agents[0], { status: "error", last: "No <b>credit</b> left", screen: true });
    s.agents.push({ ...s.agents[0], id: "b1", name: "Cy", status: "budget", held: true });
    s.settings.boxes = true;
    s.box = { ...s.box, status: "error", error: "The box engine didn't start", boxes: [], screens: { b1: { stage: "error", error: "No screen" } } };
  });
  const needs = await page.$$eval("#dash-needs .row", (all) => all.map((r) => r.querySelector(".grow").textContent));
  assert.ok(["Ada stopped with an error: No <b>credit</b> left", "Cy is over its budget", "Cy is waiting for you to hand its screen back", "Cy has a screen error: No screen", "Boxes The box engine didn't start"].every((x) => needs.includes(x)), needs.join("\n"));
  assert.deepEqual(await page.$$eval("#dash-screens .screen-state .danger", (all) => all.map((x) => x.textContent)), ["The box engine didn't start", "The box engine didn't start"]);
  await see("#/settings/walls", (s) => {
    s.settings.boxes = true;
    s.box = { ...s.box, status: "downloading", pct: 42 };
  });
  const box = page.locator(".group", { has: page.locator("h2", { hasText: "Boxes" }) });
  assert.match(await box.textContent(), /Downloading Lima 42%…/);
  assert.equal(await box.locator(".meter span").evaluate((el) => el.style.width), "42%");
  await page.route("**/api/keys/local/advice", async (r) => {
    const all = await (await r.fetch()).json();
    await r.fulfill({ json: { ...all, models: [...all.models, { tag: "mine:1b", name: "mine:1b", got: true }] } });
  });
  let a, b;
  let cap = 0;
  set = (s) => (cap = s.settings.cap);
  await page.reload();
  await page.waitForSelector("main h1");
  await patch("/api/settings", { cap: 1 });
  await see("#/local", (s) => {
    [a, b] = s.settings.models;
    s.pulls = { [`local ${a.tag}`]: { status: "pulling", total: 4e9, done: 1e9 }, [`local ${b.tag}`]: { finished: true, error: "The disk is full" } };
  });
  const row = (m) => page.locator(".row.model", { has: page.locator(`input.tag[value="${m.tag}"]`) }).first();
  await row(a).waitFor();
  assert.match(await row(a).textContent(), /1(\.0)? GB of 4(\.0)? GB/);
  assert.match(await row(a).textContent(), /more than your 1 GB memory cap|This computer has about [\d.]+ GB for a model/);
  assert.match(await row(b).textContent(), /Failed\. The disk is full.*Download/);
  assert.match(await page.textContent('[data-models="local"]'), /Other models.*mine:1b/s);
  const tag = row(a).locator("input.tag");
  const was = await tag.inputValue();
  await tag.fill(" ");
  await tag.blur();
  assert.equal(await tag.inputValue(), was);
  await tag.fill("mine:1b");
  const saved = page.waitForResponse("**/api/settings");
  await tag.blur();
  assert.equal((await (await saved).json()).models[0].tag, "mine:1b");
  await patch("/api/settings", { cap });
  await page.unroute("**/api/state");
  await page.unroute("**/api/keys/local/advice");
});

test("the router and box logs show what happened, newest first, as plain text", async () => {
  const at = Date.now();
  await page.route("**/api/router", (r) => r.fulfill({ json: { log: [
    { from: "user", to: "everyone", text: "First", at, decisions: [{ name: "Ada", yes: true, reason: "It's hers" }] },
    { from: "user", to: "everyone", text: "<b>Second</b>", at, model: "small", ms: 1500, decisions: [{ name: "Ada", yes: false, reason: "Not hers" }], error: "It timed out", raw: "{}" },
  ] } }));
  await page.route("**/api/box/log", (r) => r.fulfill({ json: { log: [{ kind: "setup", text: "Started", at }, { kind: "command", text: "npm test", out: "<i>ok</i>", at }] } }));
  await go("#/router");
  await page.locator("#routes .route").nth(1).waitFor();
  assert.deepEqual(await page.$$eval("#routes .route-text", (all) => all.map((x) => x.textContent)), ["<b>Second</b>", "First"]);
  assert.deepEqual(await page.$$eval("#routes .turn", (all) => all.map((x) => x.textContent)), ["QuietAdaNot hers", "No oneIt timed out", "Steps inAdaIt's hers"]);
  assert.match(await page.locator("#routes .top").first().textContent(), /small · 1\.5s/);
  await go("#/boxlog");
  await page.locator("#boxlog .route").nth(1).waitFor();
  assert.deepEqual(await page.$$eval("#boxlog .route", (all) => all.map((x) => x.querySelector(".route-text").textContent + (x.querySelector("pre")?.textContent || ""))), ["npm test<i>ok</i>", "Started"]);
  await page.unroute("**/api/router");
  await page.unroute("**/api/box/log");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
