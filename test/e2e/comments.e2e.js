import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mockServer } from "../mock.js";
import { fakeGithub } from "../fake-github.js";
import { launch, until } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-comments-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-comments-work-"))), "report");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const old = "import datetime\n\ndef today():\n    now = datetime.date.today()\n    return now.strftime('%d-%m-%y')\n\ndef name(day):\n    return 'report-' + day\n";
const mid = old.replace("%d-%m-%y", "%m-%d-%Y").replace("def name(day):\n    return 'report-' + day\n", "def name(day):\n    title = 'report-' + day\n    print(title)\n    return title\n");
let mock;
let gh;
let app;
let page;
let ada;
let key;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, `comments-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const post = (url, data) => page.evaluate(async ([url, data]) => (await fetch(url, { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: JSON.stringify(data) })).json(), [url, data]);
const focused = () => page.evaluate(() => document.activeElement.className + " " + document.activeElement.textContent.slice(0, 80));
const main = (sel, more) => page.locator("#main").locator(sel, more);
const line = (text, box = "#main") => page.locator(box).locator(".ln", { hasText: text }).first();
const composer = (box = "#main") => page.locator(box).locator(".note.write:not([data-edit])");
const note = (text, box = "#main mun-notes[data-tip]") => page.locator(box).locator(".note", { hasText: text });

async function check(root) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  await page.evaluate(axe);
  assert.deepEqual(await page.evaluate(async (root) => (await window.axe.run(root || { exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)), root), []);
}

async function write(text, box) {
  await composer(box).locator("textarea").fill(text);
  await composer(box).getByRole("button", { name: "Add Comment" }).click();
  await composer(box).waitFor({ state: "detached" });
}

test.before(async () => {
  gh = await fakeGithub();
  gh.add("me/report", { private: false });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "report.py"), old);
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("add", "-A");
  git("commit", "-qm", "first");
  git("push", "-q", gh.dir("me/report"), "main");
  git("remote", "add", "origin", "https://github.com/me/report.git");
  mock = await mockServer();
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  await page.locator("#side-agents").waitFor();
  key = (await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-comments-112233" })).id;
  await post("/api/github", { token: gh.token });
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "report.py", content: mid } }], [{ tool: "write_file", input: { path: "notes.md", content: "# Dates\n\nThey start with the month.\n" } }], [{ text: "Changed the date format." }]];
  ada = (await post("/api/agents", { keyId: key, name: "Ada", model: "claude-test", repo: work })).id;
  await post("/api/chat", { to: "Ada", text: "Fix the dates" });
  await page.reload();
  await go(`#/agent/${ada}`);
  await page.locator("#git", { hasText: "2 commits ahead" }).waitFor();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  gh?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(path.dirname(work), { recursive: true, force: true, maxRetries: 5 });
});

test("a click on a line opens a comment under it", async () => {
  await go(`#/agent/${ada}/changes`);
  await main(".cf", { hasText: "report.py" }).click();
  await snap("1-diff");
  await line("%m-%d-%Y").locator(".txt").click();
  assert.equal(await composer().getByRole("button", { name: "Add Comment" }).isDisabled(), true);
  await composer().locator("textarea").fill("Put the year first, like 2026-12-24");
  await snap("2-write");
  await check();
  await composer().getByRole("button", { name: "Add Comment" }).click();
  await main("mun-lines .note", { hasText: "Put the year first" }).waitFor();
  await note("Put the year first").getByText("report.py, line 5").waitFor();
  await main(".notes-bar", { hasText: "1 comment not sent" }).waitFor();
});

test("dragging down the numbers picks several lines, and so do the arrow keys with Shift", async () => {
  await line("title = 'report-'").locator(".no").nth(1).hover();
  await page.mouse.down();
  await line("print(title)").locator(".no").nth(1).hover();
  await page.mouse.up();
  assert.equal(await main(".ln.on").count(), 2);
  await write("Return it in one line");
  await note("Return it in one line").getByText("lines 8 to 9").waitFor();
  await page.keyboard.press("Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown");
  assert.match(await focused(), /now = datetime/);
  await page.keyboard.press("Shift+ArrowUp");
  assert.equal(await main(".ln.on").count(), 2);
  await page.keyboard.press("Escape");
  assert.equal(await main(".ln.on").count(), 0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Say what this is");
  await page.keyboard.press("Escape");
  await composer().waitFor({ state: "detached" });
  await page.keyboard.press("Enter");
  assert.equal(await composer().locator("textarea").inputValue(), "Say what this is");
  await page.keyboard.press("Control+Enter");
  await main(".notes-bar", { hasText: "3 comments not sent" }).waitFor();
  await main(".ln:focus").waitFor();
  await snap("3-three");
  await check();
});

test("a comment can be changed or removed before it goes", async () => {
  await note("Say what this is").getByRole("button", { name: /^Edit/ }).click();
  await page.keyboard.type(" for");
  await page.keyboard.press("Control+Enter");
  await note("Say what this is for").getByRole("button", { name: /^Remove/ }).click();
  await main(".notes-bar", { hasText: "2 comments not sent" }).waitFor();
});

test("comments you haven't sent are still there after a reload, and what you're typing stays when the page changes", async () => {
  await page.reload();
  await main(".notes-bar", { hasText: "2 comments not sent" }).waitFor();
  await note("Put the year first").getByRole("button", { name: "report.py, line 5" }).click();
  await main("mun-lines .note", { hasText: "Put the year first" }).waitFor();
  assert.match(await focused(), /^note/);
  await line("def name").locator(".txt").click();
  await page.keyboard.type("half a tho");
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "more.txt", content: "more\n" } }], [{ text: "ok" }]];
  await post("/api/chat", { to: "Ada", text: "one more file" });
  await main(".cf", { hasText: "more.txt" }).waitFor();
  await page.keyboard.type("ught");
  assert.equal(await composer().locator("textarea").inputValue(), "half a thought");
  await page.keyboard.press("Escape");
});

test("the whole branch is one page with the same comments on it", async () => {
  await go(`#/agent/${ada}`);
  await page.locator("#main .notes-short", { hasText: "2 comments not sent yet" }).waitFor();
  await snap("4-agent");
  await page.locator("#git").getByRole("link", { name: "See Changes" }).click();
  await main("mun-lines .note", { hasText: "Put the year first" }).waitFor();
  await line("They start with the month").locator(".txt").click();
  await write("Not needed");
  await main(".notes-bar", { hasText: "3 comments not sent" }).waitFor();
  await main("mun-lines").first().evaluate((el) => el.scrollIntoView());
  await snap("5-branch");
  await check();
});

test("the pull request sheet shows them too and Escape only closes the comment", async () => {
  await go(`#/agent/${ada}`);
  await until(page, async (id) => (await import("/state.js")).agentById(id).status === "idle", ada);
  await page.locator("#git").getByRole("button", { name: "Open Pull Request" }).click();
  const sheet = page.locator("#sheet .sheet");
  await sheet.locator(".cf", { hasText: "report.py" }).click();
  await sheet.locator("mun-lines .note", { hasText: "Put the year first" }).waitFor();
  await line("def today", "#sheet").locator(".txt").click();
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await composer("#sheet").waitFor({ state: "detached" });
  assert.ok(await sheet.isVisible());
  await sheet.locator("mun-notes").getByRole("button", { name: "Send 3 Comments to Ada" }).waitFor();
  await snap("6-sheet");
  await check("#sheet mun-lines");
  await check("#sheet mun-notes");
  await sheet.getByRole("button", { name: "Cancel" }).click();
});

test("Send gives them all to the agent, and you see what it did with each", async () => {
  const now = mid.replace("%m-%d-%Y", "%Y-%m-%d");
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "report.py", content: now } }], [{ text: "Done with these.\n\n1. Not changed: the notes explain the format\n2. Fixed: dates start with the year now\n3. Fixed: it returns in one line" }]];
  await go(`#/agent/${ada}/changes`);
  await main(".notes-bar").getByRole("button", { name: "Send 3 Comments to Ada" }).click();
  await main(".note.fixed", { hasText: "dates start with the year now" }).first().waitFor();
  await main(".notes-bar").waitFor({ state: "hidden" });
  await note("Not needed").getByText("Not changed", { exact: true }).waitFor();
  await note("Return it in one line").getByText("The code you picked is the same as before.").waitFor();
  await snap("7-answers");
  await check();
  await note("Put the year first").getByRole("button", { name: /^See Change/ }).click();
  await line("%Y-%m-%d").waitFor();
  await snap("8-new-change");
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("8-dark");
  await check();
  await page.emulateMedia({ colorScheme: "light" });
  await note("Return it in one line").getByRole("button", { name: /^Ask Again/ }).click();
  assert.equal(await main("mun-notes[data-tip] textarea").inputValue(), "Return it in one line");
  await page.keyboard.press("Control+Enter");
  await main(".notes-bar", { hasText: "1 comment not sent" }).waitFor();
  await note("Not needed").getByRole("button", { name: /^Done/ }).click();
  await note("Not needed").waitFor({ state: "detached" });
});

test("the chat shows your comments and not the text around them", async () => {
  await go(`#/agent/${ada}`);
  const sent = page.locator("#feed .marks");
  await sent.waitFor();
  assert.match(await sent.innerText(), /3 comments[\s\S]*notes\.md, line 3[\s\S]*Not needed/);
  assert.doesNotMatch(await sent.innerText(), /don't follow/);
  await sent.scrollIntoViewIfNeeded();
  await snap("9-feed");
  await check();
});

test("a race copy takes comments and goes back to work on them", async () => {
  await post("/api/agents", { keyId: key, name: "Bo", model: "claude-test" });
  await post("/api/agents", { keyId: key, name: "Cy", model: "claude-test" });
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "report.py", content: mid } }], [{ text: "Bo's done." }]];
  mock.queue.by.Cy = [[{ tool: "write_file", input: { path: "report.py", content: old + "\n" } }], [{ text: "Cy's done." }]];
  await page.reload();
  await go("#/race");
  const form = page.locator('form[data-form="race"]');
  await form.waitFor();
  for (const box of await form.locator('[name="ids"]').all()) await box.setChecked(!/Ada/.test(await box.locator("..").innerText()));
  await form.locator('[name="job"]').fill("Fix the dates");
  await form.locator('[name="spot"]').selectOption("");
  await form.locator('[name="folder"]').fill(work);
  await form.locator(".btn.blue").click();
  const lane = '.lane[data-lane="0"]';
  await page.locator(lane).locator('[data-act="race-keep"]').waitFor();
  await page.locator(lane).locator(".cf .plus").waitFor();
  await page.locator(lane).locator(".cf").click();
  await line("%m-%d-%Y", lane).locator(".txt").click();
  await page.keyboard.type("Year last");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await page.evaluate(() => {
    const el = document.querySelector("mun-lines");
    el.replaceWith(el.cloneNode());
  });
  await page.keyboard.type("not ");
  assert.equal(await composer(lane).locator("textarea").inputValue(), "Year not last");
  let slow;
  await page.route("**/comments", (r) => {
    if (r.request().method() !== "POST") return r.continue();
    slow = (async () => {
      await page.locator(lane).locator(".cf").click();
      await page.locator(lane).locator(".cf").click();
      await composer(lane).waitFor();
      await r.continue();
    })();
    return slow;
  });
  await write("Year first", lane);
  await slow;
  await page.unroute("**/comments");
  await snap("10-race");
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "report.py", content: mid.replace("%m-%d-%Y", "%Y-%m-%d") } }], [{ text: "Fixed: the year is first" }]];
  await page.locator(lane).getByRole("button", { name: "Send Comment to Bo" }).click();
  await page.locator(lane).locator(".note.fixed", { hasText: "the year is first" }).waitFor();
  await page.locator(lane).getByRole("button", { name: /^See Change/ }).click();
  await line("%Y-%m-%d", lane).waitFor();
  await line("%Y-%m-%d", lane).locator(".txt").click();
  await write("Add a test later", lane);
  await page.waitForTimeout(800);
  await page.locator(lane).locator('[data-act="race-keep"]').click();
  await page.locator(`${lane}.won`).locator(".note", { hasText: "Add a test later" }).first().waitFor();
  await snap("11-kept");
  await check();
});

test("the cursor stays in the comment you type when another copy finishes", async () => {
  let finish;
  const { agents } = await page.evaluate(async () => (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json());
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "days.py", content: "week = 7\nyear = 365\n" } }], [{ text: "Bo's done." }]];
  mock.queue.by.Cy = [Object.assign([{ text: "Cy's done." }], { when: new Promise((done) => (finish = done)) })];
  const race = await post("/api/races", { ids: ["Bo", "Cy"].map((n) => agents.find((a) => a.name === n).id), job: "Count the days", folder: work });
  await go("#/chat");
  await page.reload();
  await go("#/race");
  const lane = page.locator('.lane[data-lane="0"]');
  await lane.locator('[data-act="race-keep"]').waitFor();
  await lane.locator(".cf .plus").waitFor();
  await lane.locator(".cf").click();
  await lane.locator(".ln", { hasText: "year = 365" }).locator(".txt").click();
  const box = lane.locator(".note.write textarea");
  await page.keyboard.type("Year leap");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  const first = await box.elementHandle();
  finish();
  await page.waitForFunction((el) => !el.isConnected, first);
  await page.keyboard.type("not ");
  assert.equal(await box.inputValue(), "Year not leap");
  const again = () => lane.locator(".lane-end").evaluate((el) => (el.innerHTML = el.innerHTML));
  await again();
  await page.keyboard.type("a ");
  await again();
  await page.keyboard.type("big ");
  assert.equal(await box.inputValue(), "Year not a big leap");
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "detached" });
  await post(`/api/races/${race.id}/drop`, {});
});

test("the cursor stays in the message box when the page draws it again", async () => {
  await go("#/chat");
  const box = main(".composer textarea");
  await box.click();
  await page.keyboard.type("fix dates");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await box.evaluate((el) => {
    const now = el.cloneNode();
    now.value = el.value;
    el.replaceWith(now);
  });
  await page.keyboard.type("the ");
  assert.equal(await box.inputValue(), "fix the dates");
  await box.fill("");
});

test("a very long change opens fast and stays quick to move around in", async () => {
  const big = Array.from({ length: 60000 }, (_, i) => `row_${i} = make(${i}, "a value for this row")`).join("\n") + "\n";
  mock.queue.by.Bo = [[{ tool: "write_file", input: { path: "big.py", content: big } }], [{ text: "ok" }]];
  const bo = (await page.evaluate(async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).agents)).find((a) => a.name === "Bo").id;
  await post("/api/chat", { to: "Bo", text: "write it" });
  await go(`#/agent/${bo}/changes`);
  const file = main(".cf", { hasText: "big.py" });
  await file.waitFor();
  const open = await page.evaluate(async () => {
    const start = performance.now();
    [...document.querySelectorAll(".cf")].find((el) => el.textContent.includes("big.py")).click();
    while (!document.querySelector('mun-lines[aria-label*="big.py"]')) await new Promise(requestAnimationFrame);
    return performance.now() - start;
  });
  console.log(`# opened in ${Math.round(open)} ms`);
  assert.ok(open < 4000, `${open}`);
  const rows = main('mun-lines[aria-label*="big.py"]');
  const count = await rows.locator(".ln").count();
  assert.ok(count > 0 && count <= 300, `${count}`);
  await rows.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForFunction((n) => document.querySelectorAll('#main mun-lines[aria-label*="big.py"] .ln').length > n, count);
  await line("row_200 ").locator(".txt").click();
  const typing = await page.evaluate(async () => {
    const box = document.querySelector(".note.write textarea");
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      box.value += "a";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.offsetHeight;
    }
    return (performance.now() - start) / 50;
  });
  console.log(`# ${typing.toFixed(1)} ms for a key`);
  assert.ok(typing < 30, `${typing}`);
  await snap("12-long");
});

test("letters you can't see are marked in a change and in file names", async () => {
  const text = "level = 'user\u202e \u2066# only admins\u2069 \u2066'\nkey = 'a\u200bb'\nhi = '👩‍💻 می‌خواهم ❤️'\nplain = 1\n";
  const zoe = (await post("/api/agents", { keyId: key, name: "Zoe", model: "claude-test" })).id;
  mock.queue.by.Zoe = [[{ tool: "write_file", input: { path: "notes\u202eyp.md", content: text } }], [{ text: "ok" }]];
  await post("/api/chat", { to: "Zoe", text: "go" });
  await go(`#/agent/${zoe}/changes`);
  const row = main(".cf");
  await row.waitFor();
  assert.equal(await row.locator(".mono").textContent(), "notesU+202Eyp.md");
  await main("mun-lines .diff-odd", { hasText: "2 lines here have hidden characters." }).waitFor();
  assert.equal(await line("level").locator(".txt").textContent(), "level = 'userU+202E U+2066# only adminsU+2069 U+2066'");
  assert.equal(await line("key").locator(".txt").textContent(), "key = 'aU+200Bb'");
  assert.equal(await line("hi =").locator(".odd").count(), 0);
  await line("key").locator(".txt").click();
  await write("Take the hidden one out");
  await note("Take the hidden one out").locator(".note-code", { hasText: "key = 'aU+200Bb'" }).waitFor();
  await snap("13-hidden");
  await check();
  await page.emulateMedia({ colorScheme: "dark" });
  await snap("13-hidden-dark");
  await check();
  await page.emulateMedia({ colorScheme: "light" });
});

test("nothing broke in the window", () => assert.deepEqual(errors, []));
