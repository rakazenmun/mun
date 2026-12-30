import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-details-"));
const mock = await mockServer();
const errors = [];
let app;
let page;
let ada;

const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("It never came.");
}

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", TZ: "Pacific/Kiritimati" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  ada = (await call("POST", "/api/agents", { name: "Ada", keyId: "test", model: "mun-test" })).id;
  await call("POST", "/api/agents", { name: "Bo", keyId: "test", model: "mun-test" });
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("Enter that picks a word on a Vietnamese or Japanese keyboard doesn't send", async () => {
  await go("#/chat");
  const box = page.locator('form[data-form="post"] textarea');
  await box.fill("xin chào");
  const press = (isComposing) => box.evaluate((el, on) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: on })), isComposing);
  await press(true);
  assert.equal(await box.inputValue(), "xin chào");
  await press(false);
  assert.equal(await box.inputValue(), "");
});

test("a message that couldn't be sent goes back in the box", async () => {
  await go(`#/agent/${ada}`);
  const box = page.locator('form[data-form="say"] textarea');
  await page.route("**/api/chat", (r) => r.abort());
  await box.fill("a long message I don't want to type again");
  await box.press("Enter");
  await page.locator("#toast:not([hidden])").waitFor();
  assert.equal(await box.inputValue(), "a long message I don't want to type again");
  await page.unroute("**/api/chat");
  await box.press("Enter");
  await page.waitForFunction((el) => !el.value, await box.elementHandle());
});

test("a slow upload that fails leaves the files on the next page alone", async () => {
  await go("#/chat");
  const pick = page.locator(".composer input[type=file]");
  let slow;
  await page.route("**/api/uploads", (r) => (slow ? r.continue() : (slow = r)));
  await pick.setInputFiles({ name: "first.txt", mimeType: "text/plain", buffer: Buffer.from("1") });
  await until(() => slow);
  await go(`#/agent/${ada}`);
  await page.locator('form[data-form="say"]').waitFor();
  await pick.setInputFiles({ name: "second.txt", mimeType: "text/plain", buffer: Buffer.from("2") });
  await page.locator(".tray .paste", { hasText: "second.txt 1 B" }).waitFor();
  await slow.abort();
  await page.locator("#toast:not([hidden])").waitFor();
  await page.locator(".composer textarea").evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text", "x\n".repeat(20));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.match(await page.locator(".tray").innerText(), /second\.txt/);
  await page.unroute("**/api/uploads");
});

test("models from the key picked last are the ones listed", async () => {
  await go("#/agents");
  await page.route("**/api/keys/local/models", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.fulfill({ json: { models: ["slow-one"], best: "slow-one" } });
  });
  await page.locator('[data-act="add-agent"]').first().click();
  const key = page.locator('form[data-form="agent"] select[name="keyId"]');
  await key.selectOption("local");
  await key.selectOption("test");
  const list = page.locator("#models option");
  await page.waitForFunction(() => document.querySelector("#models option")?.value === "mun-test");
  await page.waitForTimeout(2000);
  assert.deepEqual(await list.evaluateAll((all) => all.map((o) => o.value)), ["mun-test"]);
  assert.equal(await page.locator('form[data-form="agent"] input[name="model"]').inputValue(), "mun-test");
  await page.keyboard.press("Escape");
  await go("#/router");
  const router = page.locator('form[data-form="router"]');
  await router.locator('select[name="keyId"]').selectOption("local");
  await router.locator('select[name="keyId"]').selectOption("test");
  await page.waitForTimeout(2000);
  assert.deepEqual(await router.locator('select[name="model"] option').allInnerTexts(), ["mun-test"]);
  await page.unroute("**/api/keys/local/models");
});

test("alerts say what the agent asks for", async () => {
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    Notification.prototype.show = function () {
      globalThis.notes.push(this);
    };
    Notification.isSupported = () => true;
    BrowserWindow.getAllWindows()[0].isFocused = () => false;
  });
  const { id } = await call("POST", "/api/keys", { provider: "anthropic", label: "Mock", secret: "sk-ant-mock" });
  await call("POST", "/api/agents", { name: "Cy", keyId: id, model: "claude-opus-5-5", plan: true });
  mock.queue.by.Cy = [[{ tool: "show_plan", input: { plan: "1. Read the code\n2. Fix it" } }], [{ tool: "send_message", input: { to: "user", text: "ok" } }]];
  await call("POST", "/api/chat", { to: "Cy", text: "fix it" });
  const note = await until(() => app.evaluate(() => globalThis.notes.map((n) => [n.title, n.body])[0]));
  assert.deepEqual(note, ["Cy needs your OK", "has a plan for you to check"]);
  const { requests } = await call("GET", "/api/state");
  await call("POST", `/api/requests/${requests[0].id}`, { choice: "deny" });
});

test("an alert from another project opens that project", async () => {
  await app.evaluate(() => (globalThis.notes.length = 0));
  const { id } = await call("POST", "/api/projects", { name: "Second" });
  const state = await call("GET", "/api/state");
  assert.equal(state.project, id);
  assert.equal(await page.locator("#side-project").innerText(), "Main");
  await call("POST", "/api/agents", { name: "Di", keyId: "test", model: "mun-test", project: id });
  for (const [to, project, name] of [["Di", id, "Second"], ["Ada", "main", "Main"]]) {
    await call("POST", "/api/chat", { to, text: "hello", project });
    await until(() => app.evaluate((_, to) => globalThis.notes.some((n) => n.title === to), to));
    await app.evaluate((_, to) => globalThis.notes.find((n) => n.title === to).emit("click"), to);
    await page.locator("#side-project", { hasText: name }).waitFor();
    await page.locator("#room .msg", { hasText: to }).first().waitFor();
    assert.equal((await call("GET", "/api/state")).project, project);
  }
});

test("a shared run is named after today's date here", async () => {
  await go(`#/agent/${ada}/replay`);
  await page.locator('[data-act="share-run"]').click();
  await app.evaluate(({ session }) => session.defaultSession.once("will-download", (ev, item) => {
    globalThis.saved = item.getFilename();
    item.cancel();
  }));
  await page.locator('form[data-form="share"] button.blue:not([disabled])').click();
  const today = await page.evaluate(() => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  });
  assert.equal(await until(() => app.evaluate(() => globalThis.saved)), `Ada run ${today}.html`);
});

test("a debate that opens mid turn shows each word once", async () => {
  const text = await page.evaluate(async (id) => {
    const { app } = await import("/state.js");
    const { onEvent } = await import("/live.js");
    const { loadDebate } = await import("/pages/debate.js");
    const was = [window.fetch, app.debates];
    const event = (text) => ({ op: "event", event: { agentId: id, n: 1e6, type: "thinking", at: Date.now(), text } });
    const more = (at, text) => ({ op: "delta", agentId: id, n: 1e6, at, text });
    app.debates = [{ id: "d1", project: app.project, status: "running", question: "Tabs?", rounds: 3, turn: 0, from: 1e6 - 1, entries: [], sides: [{ id, name: "Ada", side: "For" }, { id: "x", name: "Bo", side: "Against" }] }];
    let answer;
    window.fetch = (url, opts) => (String(url).endsWith(`/api/agents/${id}`) ? new Promise((done) => (answer = () => done(Response.json({ events: [event("one two").event] })))) : was[0](url, opts));
    location.hash = "#/debate";
    while (!answer) await new Promise((r) => setTimeout(r, 20));
    onEvent(more(4, "two"));
    onEvent(more(7, " three"));
    answer();
    await new Promise((r) => setTimeout(r, 200));
    onEvent(more(13, " four"));
    await new Promise((r) => setTimeout(r, 200));
    const got = app.dlive[id][0].text;
    [window.fetch, app.debates] = was;
    location.hash = "#/agents";
    return got;
  }, ada);
  assert.equal(text, "one two three four");
});

test("a debate says when the speaker is over budget", async () => {
  const seen = await page.evaluate(async (id) => {
    const { app } = await import("/state.js");
    const { onEvent } = await import("/live.js");
    const was = app.debates;
    const agent = app.agents.find((a) => a.id === id);
    app.debates = [{ id: "d2", project: app.project, status: "running", question: "Tabs?", rounds: 3, turn: 0, from: 1e6, entries: [], sides: [{ id, name: "Ada", side: "For" }, { id: "x", name: "Bo", side: "Against" }] }];
    location.hash = "#/debate";
    while (!document.querySelector("#talk .ev-note")) await new Promise((r) => setTimeout(r, 20));
    const said = [];
    for (const status of ["idle", "budget", "working"]) {
      onEvent({ op: "agent", agent: { ...agent, status } });
      said.push(document.querySelector("#talk .ev-note").textContent);
    }
    onEvent({ op: "agent", agent });
    app.debates = was;
    location.hash = "#/agents";
    return said;
  }, ada);
  assert.deepEqual(seen, ["Ada is up. Round 1 of 3.", "Ada is over budget. Raise it to go on. Round 1 of 3.", "Ada is up. Round 1 of 3."]);
});

test("a double click makes one task", async () => {
  await go("#/tasks");
  await page.locator('[data-act="add-task"]').click();
  await page.locator('form[data-form="task"] input[name="title"]').fill("Only once");
  await page.locator('form[data-form="task"] button.blue').dblclick();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.waitForTimeout(300);
  const now = await call("GET", "/api/state");
  assert.equal(now.tasks.filter((t) => t.title === "Only once").length, 1);
});

test("a task keeps its place on the board when it changes", async () => {
  const [a, b] = [await call("POST", "/api/tasks", { title: "First one" }), await call("POST", "/api/tasks", { title: "Second one" })];
  await go("#/tasks");
  await page.locator(".task", { hasText: "Second one" }).waitFor();
  await call("PATCH", `/api/tasks/${a.id}`, { title: "First, renamed" });
  await page.locator(".task", { hasText: "First, renamed" }).waitFor();
  const seen = await page.locator(".task").evaluateAll((all) => all.map((x) => x.dataset.task));
  assert.ok(seen.indexOf(a.id) < seen.indexOf(b.id));
});

test("the dashboard shows a message that went to every agent", async () => {
  mock.queue.anthropic.push([{ text: "Hi." }], [{ text: "Hi." }]);
  await call("POST", "/api/chat", { to: "everyone", text: "Say hi, all of you", all: true });
  await go("#/dashboard");
  await page.locator("#dash-chat .msg.mine", { hasText: "Say hi, all of you" }).waitFor();
  assert.equal(await page.locator("#dash-chat .cmp").count(), 1);
  await until(async () => (await call("GET", "/api/state")).agents.every((a) => a.status === "idle"));
});

test("a debate, a race and the chat that are open take in an agent made somewhere else", async () => {
  for (const p of ["debate", "race"]) {
    await go(`#/${p}`);
    await page.locator(`form[data-form="${p}"]`).waitFor();
    await page.evaluate(async () => {
      const [{ app }, { render }] = await Promise.all([import("/state.js"), import("/draw.js")]);
      app.agents = app.agents.slice(0, 1);
      render();
    });
    await page.locator("h2", { hasText: "Add two agents first" }).waitFor();
    const { agents } = await call("GET", "/api/state");
    await call("PATCH", `/api/agents/${agents[1].id}`, { role: p });
    await page.locator(`form[data-form="${p}"]`).waitFor();
  }
  await go("#/chat");
  const to = page.locator('form[data-form="post"] select[name="to"]');
  await to.selectOption("Ada");
  const { id } = await call("POST", "/api/agents", { name: "Late", keyId: "test", model: "mun-test" });
  await to.locator("option", { hasText: "Late" }).waitFor({ state: "attached" });
  assert.equal(await to.inputValue(), "Ada");
  await to.selectOption("Late");
  await call("DELETE", `/api/agents/${id}`);
  await to.locator("option", { hasText: "Late" }).waitFor({ state: "detached" });
  assert.equal(await to.inputValue(), "everyone");
  assert.equal(await page.locator('form[data-form="post"] .to span').innerText(), "Everyone");
});

test("leaving fullscreen waits for a slow Mac's window", { skip: process.platform !== "darwin" && "only a Mac takes that long" }, async () => {
  const tell = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].emit(name), name);
  await tell("enter-html-full-screen");
  await page.evaluate(() => void window.mun.fullDone().then(() => (window.grown = true)));
  await page.waitForTimeout(7000);
  assert.equal(await page.evaluate(() => !!window.grown), false);
  await tell("enter-full-screen");
  await page.waitForFunction(() => window.grown);
  await tell("leave-full-screen");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
