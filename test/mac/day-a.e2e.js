import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { own, watched } from "../e2e/launch.js";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-day-a-"));
const shots = process.env.MUN_E2E_SHOTS;
const scope = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
const errors = [];
let mock;
let app;
let page;
let ada;
let n = 0;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `day-a-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
}

const done = (output) => ({ type: "response.completed", response: { id: "r", status: "completed", output, usage: { input_tokens: 50, output_tokens: 5 } } });

function call(name, args, thought) {
  n++;
  const out = [{ type: "response.output_item.added" }];
  if (thought) for (const bit of thought.split(/(?<= )/)) out.push({ type: "response.reasoning_summary_text.delta", delta: bit });
  out.push(done([{ type: "reasoning", id: `rs_${n}`, summary: [], encrypted_content: "enc" }, { type: "function_call", id: `fc_${n}`, call_id: `c${n}`, namespace: "mun", name, arguments: JSON.stringify(args), status: "completed" }]));
  return out;
}

const say = (to, text) => call("send_message", { to, text });

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out");
}

async function newAgent(name, role, lead) {
  await go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption({ label: "ben@example.com · ChatGPT" });
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="model"]').fill("gpt-6.2-sol");
  await form.locator('textarea[name="role"]').fill(role);
  await form.locator(".extra summary").click();
  await form.locator('input[name="lead"]').setChecked(lead);
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".side-agents", { hasText: name }).waitFor();
}

test.before(async () => {
  mock = await mockServer();
  const exe = process.env.MUN_APP;
  app = watched(await _electron.launch({
    ...(exe ? { executablePath: exe, args: [own({ MUN_HOME: home })] } : { cwd: root, args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : []), own({ MUN_HOME: home })] }),
    env: { ...process.env, MUN_TEST_QUIT: "stop", MUN_HOME: home, MUN_CHATGPT_AUTH: mock.url, MUN_CHATGPT_URL: mock.url + "/cg", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  }), home);
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("1.2 the app that runs is the one we installed", async () => {
  const where = await app.evaluate(({ app }) => ({ packed: app.isPackaged, exe: app.getPath("exe"), version: app.getVersion() }));
  if (process.env.MUN_APP) {
    assert.ok(where.packed);
    assert.equal(where.exe, process.env.MUN_APP);
  }
  assert.equal(where.version, process.env.MUN_VERSION || JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version);
});

test("1.3 a fresh start shows the empty Agents page, Try one agent now and the teams", async () => {
  await page.locator(".empty h2", { hasText: "No agents yet" }).waitFor();
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.waitFor();
  assert.match(await quick.innerText(), /Try one agent now/);
  await quick.locator('input[name="secret"]').waitFor();
  const teams = page.locator(".grid.teams .card.team");
  await teams.first().waitFor();
  assert.ok((await teams.count()) >= 3);
  assert.match(await page.locator(".grid.teams").innerText(), /Dev Team/);
  assert.ok(!fs.existsSync(path.join(home, "keys.json")) || !JSON.parse(fs.readFileSync(path.join(home, "keys.json"), "utf8")).keys?.length);
  await snap("1.3-first-run");
});

test("1.4 sign in with ChatGPT opens the browser and adds a key that uses the plan", async () => {
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
  });
  await go("#/keys");
  await page.locator('button[data-act="chatgpt"]', { hasText: "Sign in with ChatGPT" }).click();
  const url = await until(() => app.evaluate(() => globalThis.opened[0]));
  const q = new URL(url).searchParams;
  assert.ok(url.startsWith(mock.url));
  mock.queue.siwc = { nonce: q.get("nonce"), scope };
  const back = await fetch(`${q.get("redirect_uri")}?code=abc&scope=${encodeURIComponent(scope)}&state=${q.get("state")}&client_id=oaiapp_test`);
  assert.equal(back.status, 200);
  const group = page.locator("section.group", { hasText: "ben@example.com" });
  await group.waitFor();
  assert.match(await group.innerText(), /Uses your ChatGPT plan/);
  assert.doesNotMatch(await page.locator("main").innerText(), /Plan usage not shared/);
  await snap("1.4-chatgpt-key");
});

test("1.5 Try one agent now starts Ada on the ChatGPT key", async () => {
  await go("#/agents");
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.locator('select[name="keyId"]').selectOption({ label: "ben@example.com · ChatGPT" });
  await quick.locator("button.blue").click();
  await page.waitForURL(/#\/agent\/\w+$/);
  ada = page.url().split("/").at(-1);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
});

test("1.6 Ada thinks, writes hello.txt with a tool and the file shows in the Folder box", async () => {
  mock.queue.cgBy.Ada = [call("write_file", { path: "hello.txt", content: "hi" }, "The user wants a file called hello.txt with the word hi in it. I will write it now."), say("user", "Made hello.txt with hi in it.")];
  await page.locator(".composer textarea").fill("make a file called hello.txt that says hi");
  await page.locator(".composer .send").click();
  const think = page.locator("main details.ev-think").first();
  await think.waitFor();
  await page.locator("main details.ev-think", { hasText: "hello.txt with the word hi" }).waitFor({ state: "attached" });
  const tool = page.locator("main details.ev-tool", { hasText: "hello.txt" });
  await tool.waitFor();
  assert.equal((await tool.locator(".k").innerText()).trim(), "write");
  await page.locator("#files", { hasText: "hello.txt" }).waitFor();
  await page.locator("main .ev-msg", { hasText: "Made hello.txt" }).waitFor();
  const file = fs.readdirSync(path.join(home, "sandboxes"), { recursive: true }).find((f) => String(f).endsWith("hello.txt"));
  assert.ok(file);
  assert.equal(fs.readFileSync(path.join(home, "sandboxes", String(file)), "utf8"), "hi");
  const sent = mock.seen.filter((s) => s.url === "/cg/responses").at(-1);
  assert.equal(sent.headers.authorization, "Bearer at-0");
  await snap("1.6-hello");
});

test("3.14 an ask in the background makes a desktop alert, and clicking it opens the agent", async () => {
  await go("#/agents");
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    const show = Notification.prototype.show;
    Notification.prototype.show = function () {
      globalThis.notes.push(this);
      if (process.platform === "darwin") show.call(this);
    };
    if (process.platform !== "darwin") Notification.isSupported = () => true;
    BrowserWindow.getAllWindows()[0].isFocused = () => false;
  });
  mock.queue.cgBy.Ada = [call("read_file", { path: path.join(os.tmpdir(), "outside.txt"), reason: "check a file" }), say("user", "I couldn't read it.")];
  await page.evaluate(async () => {
    const k = document.querySelector('meta[name="mun-token"]').content;
    await fetch("/api/chat", { method: "POST", headers: { "x-mun-token": k, "content-type": "application/json" }, body: JSON.stringify({ to: "Ada", text: "read the file outside your folder" }) });
  });
  const note = await until(() => app.evaluate(() => globalThis.notes.map((x) => ({ title: x.title, body: x.body }))[0]));
  assert.equal(note.title, "Ada needs your OK");
  assert.match(note.body, /outside its folder/);
  if (process.platform === "darwin") assert.equal(await app.evaluate(({ app }) => app.getBadgeCount()), 1);
  await app.evaluate(({ BrowserWindow }) => {
    delete BrowserWindow.getAllWindows()[0].isFocused;
    globalThis.notes[0].emit("click");
  });
  await page.waitForURL(new RegExp(`#/agent/${ada}$`));
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  const sheet = page.frameLocator("#ask").locator(".sheet");
  await sheet.locator("h2", { hasText: "Ada" }).waitFor();
  await snap("3.14-alert-opened");
  await sheet.locator('[data-act="answer"][data-c="deny"]').click();
  await sheet.waitFor({ state: "hidden" });
  await page.locator("main .ev-msg", { hasText: "I couldn't read it." }).waitFor();
  if (process.platform === "darwin") assert.equal(await app.evaluate(({ app }) => app.getBadgeCount()), 0);
});

test("3.1 three ChatGPT agents with roles, Planner as lead", async () => {
  await newAgent("Planner", "Splits work and hands it out.", true);
  await newAgent("Coder", "Writes code.", false);
  await newAgent("Writer", "Writes docs.", false);
  await go("#/agents");
  for (const name of ["Planner", "Coder", "Writer"]) {
    const card = page.locator(".grid .card", { has: page.locator(".top b", { hasText: new RegExp(`^${name}$`) }) });
    await card.waitFor();
    const text = await card.innerText();
    assert.match(text, /ChatGPT · ben@example\.com/);
    assert.match(text, /gpt-6\.2-sol/);
    assert.equal(/\bLead\b/.test(text), name === "Planner", name);
  }
  await snap("3.1-three-agents");
});

test("8.2 the Dev Team on ChatGPT passes a job from Planner to Coder to Reviewer", async () => {
  await go("#/projects");
  await page.locator('[data-act="add-project"]').click();
  const form = page.locator('#sheet form[data-form="project"]');
  await form.locator('input[name="name"]').fill("Team Test");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await go("#/projects");
  await page.locator(".card.project", { hasText: "Team Test" }).click();
  await page.locator(".empty h2", { hasText: "No agents yet" }).waitFor();
  await page.locator('.card.team[data-act="team"]', { hasText: "Dev Team" }).click();
  const sheet = page.locator('#sheet form[data-form="team"]');
  await sheet.locator('select[name="keyId"]').selectOption({ label: "ben@example.com · ChatGPT" });
  await sheet.locator('input[name="model"]').fill("gpt-6.2-sol");
  await sheet.locator("#team-add").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  for (const name of ["Planner", "Coder", "Reviewer"]) {
    const card = page.locator(".grid .card", { has: page.locator(".top b", { hasText: new RegExp(`^${name}$`) }) });
    await card.waitFor();
    assert.match(await card.innerText(), /ChatGPT · ben@example\.com/);
    assert.match(await card.innerText(), /gpt-6\.2-sol/);
  }
  mock.queue.cgBy.Planner = [say("Coder", "Write hello.py that prints hello."), say("Reviewer", "Coder made hello.py, check it."), say("user", "All done, hello.py is reviewed.")];
  mock.queue.cgBy.Coder = [call("write_file", { path: "hello.py", content: 'print("hello")\n' }), say("Planner", "hello.py is written.")];
  mock.queue.cgBy.Reviewer = [say("Planner", "hello.py looks good.")];
  await go("#/chat");
  const post = page.locator('form[data-form="post"]');
  await post.locator('select[name="to"]').selectOption("Planner");
  await post.locator("textarea").fill("make a hello world in python");
  await post.locator(".send").click();
  const room = page.locator("#room");
  for (const line of ["Planner to Coder", "Coder to Planner", "Planner to Reviewer", "Reviewer to Planner", "Planner to You"]) await room.locator(".msg", { hasText: line }).waitFor({ timeout: 30000 });
  await room.locator(".msg", { hasText: "All done, hello.py is reviewed." }).waitFor();
  const file = fs.readdirSync(path.join(home, "sandboxes"), { recursive: true }).find((f) => String(f).endsWith("hello.py"));
  assert.ok(file);
  await snap("8.2-dev-team");
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
