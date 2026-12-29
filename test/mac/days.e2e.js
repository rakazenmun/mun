import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { own, watched } from "../e2e/launch.js";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const base = fs.mkdtempSync(path.join(os.tmpdir(), "mun days "));
const home = path.join(base, "home dir");
const work = path.join(base, "my code");
const saved = path.join(base, "Downloads");
const shots = process.env.MUN_E2E_SHOTS;
const files = path.join(root, "test", "files");
const mac = process.platform === "darwin";
const mod = mac ? "Meta" : "Control";
const errors = [];
const fake = { tg: [], calls: [], gh: {} };
let mock;
let app;
let page;
let ada;

fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(saved, { recursive: true });

const phone = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    const body = data ? JSON.parse(data) : {};
    fake.calls.push({ url: req.url, body });
    const ok = (result) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    if (req.url.startsWith("/tg/")) {
      const m = req.url.split("/").pop();
      if (m === "getMe") return ok({ ok: true, result: { username: "mun_bot" } });
      if (m === "getUpdates") return ok({ ok: true, result: fake.tg.splice(0) });
      if (m === "sendMessage") return ok({ ok: true, result: { message_id: fake.calls.length } });
      return ok({ ok: true, result: true });
    }
    if (req.url.startsWith("/gh/repos/")) {
      const repo = req.url.slice(10).split("/").slice(0, 2).join("/");
      if (!fake.gh[repo]) return res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ message: "Not Found" }));
      if (req.url.endsWith(repo)) return ok({ default_branch: "main" });
      return ok(fake.gh[repo]);
    }
    return ok({});
  });
});

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `days-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => {
    const s = document.getElementById("sheet");
    if (!s.hidden) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    location.hash = h;
  }, hash);
  await page.waitForTimeout(150);
}

async function until(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out");
}

function api(method, url, data) {
  return page.evaluate(async ({ method, url, data }) => {
    const k = document.querySelector('meta[name="mun-token"]').content;
    const res = await fetch(url, { method, headers: { "x-mun-token": k, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
    return res.json();
  }, { method, url, data });
}

const said = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const tool = (name, input) => [{ tool: name, input }];
const sentTo = (name) => mock.seen.filter((s) => s.url.startsWith("/v1/messages") && s.body.stream && JSON.stringify(s.body.system).includes(`You are ${name},`));

async function launch() {
  app = watched(await _electron.launch({
    ...(process.env.MUN_APP ? { executablePath: process.env.MUN_APP, args: [own({ MUN_HOME: home })] } : { cwd: root, args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : []), own({ MUN_HOME: home })] }),
    env: {
      ...process.env,
      MUN_HOME: home,
      MUN_TEST_QUIT: "stop",
      MUN_ANTHROPIC_URL: mock.url,
      MUN_OLLAMA_HOST: "http://127.0.0.1:9",
      MUN_RELEASES_URL: "http://127.0.0.1:9",
      MUN_TELEGRAM_API: `http://127.0.0.1:${phone.address().port}/tg`,
      MUN_GITHUB_API: `http://127.0.0.1:${phone.address().port}/gh`,
      MUN_BRIDGE_WAIT: "0",
      ...(mac && process.env.MUN_APP && { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/zsh" }),
    },
    timeout: 60000,
  }), home);
  await app.evaluate(({ session, shell }, dir) => {
    globalThis.opened = [];
    shell.openExternal = async (u) => void globalThis.opened.push(u);
    session.defaultSession.on("will-download", (ev, item) => item.setSavePath(`${dir}/${item.getFilename()}`));
  }, saved);
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.waitForLoadState("domcontentloaded");
  await page.locator("aside.side").waitFor();
}

async function newAgent(name, more = {}) {
  await go("#/agents");
  await page.locator('.head [data-act="add-agent"]').click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption({ label: "Work · Anthropic" });
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="model"]').fill("claude-test");
  if (more.role) await form.locator('textarea[name="role"]').fill(more.role);
  await form.locator(".extra summary").click();
  if (more.repo) await form.locator('input[name="repo"]').fill(more.repo);
  if (more.mcp) await form.locator('label.check', { hasText: more.mcp }).locator("input").check();
  await form.locator('input[name="lead"]').setChecked(!!more.lead);
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.waitForURL(/#\/agent\/\w+$/);
  return page.url().split("/").at(-1);
}

async function say(text) {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
}

async function post(to, text) {
  await go("#/chat");
  const form = page.locator('form[data-form="post"]');
  await form.locator('select[name="to"]').selectOption(to);
  await form.locator("textarea").fill(text);
  await form.locator(".send").click();
}

async function answer(choice, title) {
  const sheet = page.frameLocator("#ask").locator(".sheet");
  if (title) await sheet.locator("h2", { hasText: title }).waitFor();
  await sheet.locator(`[data-act="answer"][data-c="${choice}"]`).click();
  await sheet.waitFor({ state: "hidden" });
}

async function idle(id) {
  await until(async () => (await api("GET", `/api/agents/${id}`)).agent.status !== "working", 20000);
}

async function calm() {
  await until(async () => (await api("GET", "/api/state")).agents.every((a) => a.status !== "working"), 20000);
  await page.waitForTimeout(300);
}

const folder = (id) => until(async () => (await api("GET", `/api/agents/${id}`)).agent.folder);

test.before(async () => {
  mock = await mockServer();
  for (let i = 0; i < 300; i++) mock.queue.anthropic.push([{ text: "ok" }]);
  await new Promise((r) => phone.listen(0, "127.0.0.1", r));
  await launch();
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  phone.close();
  fs.rmSync(base, { recursive: true, force: true });
});

test("mac menu has the edit commands so copy and paste shortcuts work", async () => {
  const roles = await app.evaluate(({ Menu }) => {
    const out = [];
    const walk = (m) => m?.items.forEach((i) => (i.role && out.push(i.role.toLowerCase()), walk(i.submenu)));
    walk(Menu.getApplicationMenu());
    return out;
  });
  for (const r of ["copy", "paste", "cut", "selectall", "undo"]) assert.ok(roles.includes(r), `no ${r} in the menu`);
  if (mac) assert.ok(roles.includes("quit"));
});

test("a key goes in and the home folder with spaces holds it", async () => {
  await go("#/keys");
  await page.locator('[data-act="add-key"]').first().click();
  const form = page.locator('#sheet form[data-form="key"]');
  await form.locator('[data-seg="provider"] button[data-v="anthropic"]').click();
  await form.locator('input[name="label"]').fill("Work");
  await form.locator('input[name="secret"]').fill("sk-ant-test-1234");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator("main", { hasText: "Work" }).waitFor();
  assert.ok(fs.existsSync(path.join(home, "keys.json")));
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, "keys.json")).mode & 0o077, 0);
  ada = await newAgent("Ada", { lead: true });
  assert.ok(fs.realpathSync(await folder(ada)).startsWith(fs.realpathSync(home)));
});

test("2.1 new files show in the Folder box", async () => {
  mock.queue.by.Ada = [tool("write_file", { path: "app/index.html", content: "<h1>todo</h1>\n" }), tool("write_file", { path: "app/style.css", content: "body {\n  color: black;\n}\n" }), said("Made the app.")];
  await say("make a folder app with index.html and style.css for a todo list");
  await page.locator("main .ev-msg", { hasText: "Made the app." }).waitFor();
  const box = page.locator("#files");
  for (const f of ["app/", "index.html", "style.css"]) await box.locator("div", { hasText: f }).first().waitFor();
  assert.ok(fs.existsSync(path.join(await folder(ada), "app", "style.css")));
  await snap("2.1-folder");
});

test("2.2 an edit shows as edit and the Changes page shows its diff", async () => {
  mock.queue.by.Ada = [tool("edit_file", { path: "app/style.css", old: "color: black;", new: "color: red;" }), said("Changed it.")];
  await say("change the color line in style.css to red");
  await page.locator("main .ev-msg", { hasText: "Changed it." }).waitFor();
  const card = page.locator("main details.ev-tool", { hasText: "style.css" }).last();
  assert.equal((await card.locator(".k").innerText()).trim(), "edit");
  await page.locator('#changes a.link, .box h3 a[href$="/changes"]').first().click();
  await page.waitForURL(/\/changes$/);
  const diff = page.locator(".diff.mono").first();
  await diff.locator(".del", { hasText: "color: black;" }).waitFor();
  await diff.locator(".add", { hasText: "color: red;" }).waitFor();
  await snap("2.2-diff");
});

test("2.3 Undo puts the file back", async () => {
  await idle(ada);
  await page.locator(".change", { hasText: "edited" }).first().locator('[data-act="undo"]').click();
  await page.locator("#toast", { hasText: "Undid 1 change" }).waitFor();
  assert.match(fs.readFileSync(path.join(await folder(ada), "app", "style.css"), "utf8"), /color: black;/);
});

test("2.4 Roll Back to Here undoes three changes", async () => {
  await go(`#/agent/${ada}`);
  mock.queue.by.Ada = [tool("write_file", { path: "one.txt", content: "1" }), tool("write_file", { path: "two.txt", content: "2" }), tool("write_file", { path: "three.txt", content: "3" }), said("Three files.")];
  await say("make three files");
  await page.locator("main .ev-msg", { hasText: "Three files." }).waitFor();
  await idle(ada);
  await go(`#/agent/${ada}/changes`);
  await page.locator(".change", { hasText: "one.txt" }).locator('[data-act="rollback"]').click();
  await page.locator("#toast", { hasText: "Undid 3 changes" }).waitFor();
  const dir = await folder(ada);
  for (const f of ["one.txt", "two.txt", "three.txt"]) assert.equal(fs.existsSync(path.join(dir, f)), false, f);
});

test("2.5 a command asks first with boxes off and its output shows", async () => {
  await go(`#/agent/${ada}`);
  mock.queue.by.Ada = [tool("run_command", { command: "ls -la && node -v", reason: "look around" }), said("Listed it.")];
  await say("run ls -la");
  await answer("once", "Ada wants to run a command");
  await page.locator("main .ev-msg", { hasText: "Listed it." }).waitFor();
  const card = page.locator("main details.ev-tool", { hasText: "ls -la" }).last();
  await card.locator("summary").click();
  assert.match(await card.locator("pre").innerText(), /app[\s\S]*\nv\d+\./);
});

test("2.6 an image, a PDF, a Word file and an Excel file go to the agent", async () => {
  const png = path.join(base, "a dot.png");
  fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  await page.locator('.composer input[type="file"]').setInputFiles([png, path.join(files, "a.pdf"), path.join(files, "a.docx"), path.join(files, "a.xlsx")]);
  await page.locator('.composer .tray .thumb img[alt="a dot.png"]').waitFor();
  for (const f of ["a.pdf", "a.docx", "a.xlsx"]) await page.locator(".composer .tray .paste", { hasText: f }).waitFor();
  await page.locator(".composer .tray", { hasText: "Adding" }).waitFor({ state: "detached" }).catch(() => {});
  mock.queue.by.Ada = [tool("read_file", { path: "attachments/a.docx" }), tool("read_file", { path: "attachments/a.xlsx" }), said("An image, a PDF, a doc and a sheet.")];
  await say("what's in these?");
  await page.locator("main .ev-msg", { hasText: "An image, a PDF" }).waitFor();
  const all = JSON.stringify(sentTo("Ada").slice(-3).map((s) => s.body.messages));
  assert.match(all, /"type":"image"/);
  assert.match(all, /Hello from a PDF page one|"type":"document"/);
  assert.match(all, /Hello docx & friends/);
  assert.match(all, /2\\tworld/);
  const dir = path.join(await folder(ada), "attachments");
  for (const f of ["a.pdf", "a.docx", "a.xlsx"]) assert.ok(fs.existsSync(path.join(dir, f)), f);
});

test("2.7 a long paste with the keyboard turns into a chip", async () => {
  const text = Array.from({ length: 20 }, (_, i) => `pasted line ${i}`).join("\n");
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  const box = page.locator(".composer textarea");
  await box.click();
  await page.keyboard.press(`${mod}+V`);
  const chip = page.locator(".composer .tray [data-act='peek']", { hasText: "Pasted text · 20 lines" });
  await chip.waitFor();
  await chip.click();
  await page.locator("#sheet pre.peek", { hasText: "pasted line 19" }).waitFor();
  await page.locator('#sheet [data-act="close"]').click();
  mock.queue.by.Ada = [said("Got the paste.")];
  await page.locator(".composer .send").click();
  await page.locator("main .ev-msg", { hasText: "Got the paste." }).waitFor();
  assert.match(JSON.stringify(sentTo("Ada").at(-1).body.messages), /pasted line 19/);
});

test("2.8 Edit and Save and Rerun answers again from that message", async () => {
  await idle(ada);
  mock.queue.by.Ada = [said("First answer.")];
  await say("first question here");
  await page.locator("main .ev-msg", { hasText: "First answer." }).waitFor();
  await idle(ada);
  mock.queue.by.Ada = [said("Second answer.")];
  const mine = page.locator("main .ev-msg.mine", { hasText: "first question here" });
  await mine.hover();
  await mine.locator('[data-act="edit-msg"]').click();
  const form = page.locator('#sheet form[data-form="rewind"]');
  await form.locator("textarea").fill("better question here");
  await form.locator("button.blue").click();
  await page.locator("main .ev-msg", { hasText: "Second answer." }).waitFor();
  await page.locator("main .ev-msg", { hasText: "First answer." }).waitFor({ state: "detached" });
  assert.match(JSON.stringify(sentTo("Ada").at(-1).body.messages), /better question here/);
});

test("2.9 a provider error shows plainly and Retry works", async () => {
  await idle(ada);
  mock.queue.by.Ada = [{ fail: "upstream broke" }, said("Back again.")];
  await say("this one fails");
  const err = page.locator("main .ev-error").last();
  await err.waitFor();
  assert.doesNotMatch(await err.innerText(), /undefined|\[object/);
  await err.locator('[data-act="retry"]').click();
  await page.locator("main .ev-msg", { hasText: "Back again." }).waitFor();
});

test("2.10 Plan first waits for Go Ahead", async () => {
  await idle(ada);
  await page.locator('[data-act="actions"]').click();
  await page.locator('#menu [data-act="edit-agent"]').click();
  const form = page.locator('#sheet form[data-form="edit"]');
  await form.locator('input[name="plan"]').check();
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  mock.queue.by.Ada = [tool("show_plan", { plan: "1. Write **plan.txt**" }), said("Waiting then.")];
  await say("make plan.txt");
  await answer("deny", "Ada has a plan");
  await page.locator("main .ev-msg", { hasText: "Waiting then." }).waitFor();
  assert.equal(fs.existsSync(path.join(await folder(ada), "plan.txt")), false);
  await idle(ada);
  mock.queue.by.Ada = [tool("show_plan", { plan: "1. Write plan.txt" }), tool("write_file", { path: "plan.txt", content: "p" }), said("Did the plan.")];
  await say("make plan.txt now");
  await answer("once", "Ada has a plan");
  await page.locator("main .ev-msg", { hasText: "Did the plan." }).waitFor();
  assert.ok(fs.existsSync(path.join(await folder(ada), "plan.txt")));
  await idle(ada);
  await page.locator('[data-act="actions"]').click();
  await page.locator('#menu [data-act="edit-agent"]').click();
  await form.locator('input[name="plan"]').uncheck();
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
});

test("2.11 Thinking Off and High reach the model", async () => {
  for (const [label, want] of [["Off", "disabled"], ["High", "high"]]) {
    await idle(ada);
    await page.locator('[data-act="actions"]').click();
    await page.locator('#menu [data-act="edit-agent"]').click();
    const form = page.locator('#sheet form[data-form="edit"]');
    await form.locator('select[name="think"]').selectOption({ label });
    await form.locator("button.blue").click();
    await page.locator("#sheet").waitFor({ state: "hidden" });
    mock.queue.by.Ada = [said(`Thinking ${label}.`)];
    await say(`thinking ${label}`);
    await page.locator("main .ev-msg", { hasText: `Thinking ${label}.` }).waitFor();
    const b = sentTo("Ada").at(-1).body;
    assert.match(JSON.stringify([b.thinking, b.output_config]), new RegExp(want));
  }
});

test("2.12 Export Chat saves a markdown file with messages and tool calls", async () => {
  await page.locator('[data-act="actions"]').click();
  await page.locator('#menu [data-act="export"]').click();
  const file = await until(() => fs.readdirSync(saved).find((f) => f.startsWith("Ada chat") && f.endsWith(".md")));
  const text = await until(() => {
    const t = fs.readFileSync(path.join(saved, file), "utf8");
    return t.length > 50 && t;
  });
  assert.match(text, /better question here/);
  assert.match(text, /Second answer\./);
  assert.match(text, /edit_file|style\.css/);
});

test("2.13 Clear empties the chat but keeps the notes", async () => {
  await page.locator('form[data-form="note"] input').fill("likes short answers");
  await page.locator('form[data-form="note"] button').click();
  await page.locator("#notes", { hasText: "likes short answers" }).waitFor();
  await page.locator('[data-act="actions"]').click();
  await page.locator('#menu [data-act="clear"]').click();
  await page.locator("main .ev-msg", { hasText: "Second answer." }).waitFor({ state: "detached" });
  await page.locator("#notes", { hasText: "likes short answers" }).waitFor();
});

test("2.14 double-clicking the name opens the Edit sheet", async () => {
  await page.locator(`main h1 [data-agent="${ada}"]`).dblclick();
  await page.locator('#sheet form[data-form="edit"]').waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#sheet").waitFor({ state: "hidden" });
});

let planner;

test("3.1 a new project with Planner as lead, Coder and Writer", async () => {
  await go("#/projects");
  await page.locator('[data-act="add-project"]').click();
  const form = page.locator('#sheet form[data-form="project"]');
  await form.locator('input[name="name"]').fill("Team Days");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await go("#/projects");
  await page.locator(".card.project", { hasText: "Team Days" }).click();
  await page.locator(".empty h2", { hasText: "No agents yet" }).waitFor();
  planner = await newAgent("Planner", { role: "Splits work and hands it out.", lead: true });
  await newAgent("Coder", { role: "Writes code." });
  await newAgent("Writer", { role: "Writes docs." });
});

test("3.2 and 3.4 the router picks Coder for code and no one for thanks", async () => {
  mock.queue.check = (body) => {
    const t = JSON.stringify(body.messages).split("Newest message").at(-1);
    if (t.includes("hello world script")) return JSON.stringify({ Planner: { reason: "not mine", step_in: false }, Coder: { reason: "code", step_in: true }, Writer: { reason: "not mine", step_in: false } });
    if (t.includes("README for it")) return JSON.stringify({ Planner: { reason: "no", step_in: false }, Coder: { reason: "no", step_in: false }, Writer: { reason: "docs", step_in: true } });
    return JSON.stringify({ Planner: { reason: "nothing to do", step_in: false }, Coder: { reason: "nothing to do", step_in: false }, Writer: { reason: "nothing to do", step_in: false } });
  };
  mock.queue.by.Coder = [said("hello.py is ready.")];
  await post("everyone", "write a hello world script in python");
  const room = page.locator("#room");
  await room.locator(".msg", { hasText: "hello.py is ready." }).waitFor();
  const log = await api("GET", "/api/router");
  const last = (log.log || log.entries || log).find?.((e) => e.text?.includes("hello world script")) || JSON.stringify(log);
  assert.match(JSON.stringify(last), /"name":"Coder","yes":true/);
  await calm();
  const before = mock.seen.length;
  await post("everyone", "thanks");
  await until(async () => JSON.stringify(await api("GET", "/api/router")).includes('"text":"thanks"'));
  await page.waitForTimeout(1500);
  assert.equal(mock.seen.slice(before).filter((s) => s.body?.stream).length, 0);
  await go("#/router");
  await page.locator("main", { hasText: "thanks" }).waitFor();
  await snap("3.2-router-log");
});

test("3.5 a message to Writer reaches only Writer", async () => {
  mock.queue.by.Writer = [said("Writer here.")];
  const before = mock.seen.length;
  await post("Writer", "only for writer");
  await page.locator("#room .msg", { hasText: "Writer here." }).waitFor();
  const calls = mock.seen.slice(before).filter((s) => s.body?.stream).map((s) => JSON.stringify(s.body.system).match(/You are (\w+),/)?.[1]);
  assert.deepEqual([...new Set(calls)], ["Writer"]);
});

test("3.7 a task for Everyone goes to one agent", async () => {
  mock.queue.by.Writer = [said("On the README.")];
  await go("#/tasks");
  await page.locator('[data-act="add-task"]').click();
  const form = page.locator('#sheet form[data-form="task"]');
  await form.locator('input[name="title"]').fill("Write a README for it");
  await form.locator('select[name="to"]').selectOption("everyone");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await until(() => sentTo("Writer").some((s) => JSON.stringify(s.body.messages).includes("README for it")));
});

test("3.8 and 3.11 Pause All, Resume All and Stop All, and the Dashboard shows the ask", async () => {
  mock.queue.by.Coder = [tool("run_command", { command: "echo **bold** # head", reason: "a `check`" }), said("Stopped or not.")];
  await post("Coder", "run the check");
  await page.locator("#ask-rows button", { hasText: "Coder" }).waitFor();
  await go("#/dashboard");
  const need = page.locator("#dash-needs");
  await need.locator(".row", { hasText: "Coder" }).waitFor();
  assert.doesNotMatch(await need.innerText(), /\*\*|`|^#/m);
  await snap("3.11-dashboard");
  const palette = async (what) => {
    await page.keyboard.press(`${mod}+K`);
    await page.locator("#pal-q").fill(what);
    await page.locator("#pal-list", { hasText: what }).waitFor();
    await page.keyboard.press("Enter");
  };
  const coder = () => api("GET", "/api/state").then((s) => s.agents.find((a) => a.name === "Coder" && a.project !== "main"));
  await palette("Pause All");
  await until(async () => (await coder()).paused);
  await palette("Resume All");
  await until(async () => !(await coder()).paused);
  await palette("Stop All");
  await until(async () => (await api("GET", "/api/state")).requests.length === 0);
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await calm();
});

test("3.9 the lead makes a helper after Allow Once", async () => {
  mock.queue.by.Planner = [tool("make_agent", { name: "Tester", role: "Runs tests.", job: "Check hello.py runs." }), said("Made Tester.")];
  mock.queue.by.Tester = [said("Tester on it.")];
  await post("Planner", "make a helper to test things");
  await page.locator("#ask-rows button", { hasText: "Planner" }).click();
  await answer("once", "wants to make a helper called");
  await page.locator(".side-agents", { hasText: "Tester" }).waitFor();
  await page.locator("#room .msg", { hasText: "Made Tester." }).waitFor();
});

test("3.10 search in Chat shows only matching messages", async () => {
  await go("#/chat");
  await page.locator('input[data-search="chat"]').fill("Writer here");
  await until(async () => (await page.locator("#room .msg:visible").count()) === 1);
  await page.locator('input[data-search="chat"]').fill("");
});

test("3.12 Save as Template and start a new agent from it", async () => {
  await page.locator(`.side-agents [data-agent="${planner}"]`).click({ button: "right" });
  await page.locator('#menu [data-act="save-tpl"]').click();
  const form = page.locator('#sheet form[data-form="tpl"]');
  await form.locator('input[name="name"]').fill("Planner kind");
  await form.locator("button.blue").click();
  await page.locator("#toast", { hasText: "Saved Planner kind as a template" }).waitFor();
  await go("#/agents");
  await page.locator('[data-act="use-tpl"]').first().click();
  const sheet = page.locator('#sheet form[data-form="agent"]');
  assert.equal(await sheet.locator('textarea[name="role"]').inputValue(), "Splits work and hands it out.");
  assert.equal(await sheet.locator('input[name="model"]').inputValue(), "claude-test");
  await page.keyboard.press("Escape");
});

test("3.13 Move to Project takes the agent to the other project", async () => {
  await page.locator(`.side-agents [data-agent]`, { hasText: "Writer" }).click({ button: "right" });
  await page.locator('#menu [data-act="move-agent"]').click();
  const form = page.locator('#sheet form[data-form="move"]');
  await form.locator('select[name="project"]').selectOption({ label: "Main" });
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".side-agents", { hasText: "Ada" }).waitFor();
  await page.locator(".side-agents", { hasText: "Writer" }).waitFor();
  assert.equal(await page.locator(".side-agents", { hasText: "Planner" }).count(), 0);
});

test("6.4 to 6.7 notes: remember, keep after Clear, add and remove, forget", async () => {
  await go(`#/agent/${ada}`);
  await idle(ada);
  mock.queue.by.Ada = [tool("remember", { note: "the user likes short answers" }), said("Noted.")];
  await say("remember that I like short answers");
  await page.locator("#notes", { hasText: "the user likes short answers" }).waitFor();
  await idle(ada);
  await page.locator('[data-act="actions"]').click();
  await page.locator('#menu [data-act="clear"]').click();
  await page.locator("main .ev-msg", { hasText: "Noted." }).waitFor({ state: "detached" });
  mock.queue.by.Ada = [said("You like short answers.")];
  await say("what do you know about me?");
  await page.locator("main .ev-msg", { hasText: "You like short answers." }).waitFor();
  assert.match(JSON.stringify(sentTo("Ada").at(-1).body.system), /the user likes short answers/);
  await page.locator('form[data-form="note"] input').fill("works on a Mac");
  await page.locator('form[data-form="note"] button').click();
  await page.locator("#notes", { hasText: "works on a Mac" }).waitFor();
  await page.locator("#notes .rule", { hasText: "the user likes short answers" }).locator('[data-act="forget"]').click();
  await until(async () => !(await page.locator("#notes").innerText()).includes("the user likes short answers"));
  await idle(ada);
  const was = (await api("GET", `/api/agents/${ada}`)).notes;
  mock.queue.by.Ada = [tool("forget", { n: was.indexOf("works on a Mac") + 1 }), said("Forgot it.")];
  await say("forget the note about the Mac");
  await page.locator("main .ev-msg", { hasText: "Forgot it." }).waitFor();
  await until(async () => !(await page.locator("#notes").innerText()).includes("works on a Mac"));
  assert.equal((await api("GET", `/api/agents/${ada}`)).notes.length, was.length - 1);
});

test("7.1 to 7.4 an npx MCP server with a path that has spaces", async () => {
  const docs = path.join(work, "mcp docs");
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(docs, "note.txt"), "from mcp");
  await go("#/settings/mcp");
  await page.locator('[data-act="add-mcp"]').click();
  let form = page.locator('#sheet form[data-form="mcp"]');
  await form.locator('input[name="name"]').fill("files");
  await form.locator('input[name="where"]').fill(`npx -y @modelcontextprotocol/server-filesystem "${docs}"`);
  await form.locator("button.blue").click();
  const row = page.locator(".row", { has: page.locator("b", { hasText: /^files$/ }) });
  await row.locator(".dot.on").waitFor({ timeout: 120000 });
  assert.match(await row.innerText(), /\d+ tools/);
  await snap("7.1-mcp");
  const files = async () => (await api("GET", "/api/state")).mcp.find((x) => x.name === "files").status;
  await row.locator('[data-act="retry-mcp"]').click();
  await until(async () => (await files()) !== "on", 5000).catch(() => {});
  await until(async () => (await files()) === "on", 60000);
  await page.locator('[data-act="add-mcp"]').click();
  form = page.locator('#sheet form[data-form="mcp"]');
  await form.locator('input[name="name"]').fill("broken");
  await form.locator('input[name="where"]').fill("no-such-mcp-command --x");
  await form.locator("button.blue").click();
  const bad = page.locator(".row", { has: page.locator("b", { hasText: /^broken$/ }) });
  await bad.locator(".dot.err").waitFor();
  assert.match(await bad.innerText(), /Couldn't find no-such-mcp-command/);
  await bad.locator('[data-act="drop-mcp"]').click();
  await bad.waitFor({ state: "detached" });

  const id = await newAgent("Mia", { mcp: "files" });
  assert.equal((await api("GET", `/api/agents/${id}`)).agent.mcp?.length, 1);
  mock.queue.by.Mia = [tool("mcp_files_list_directory", { path: docs }), said("Saw note.txt.")];
  await say("list the folder with the files tool");
  await answer("once", "Mia wants to use");
  await page.locator("main .ev-msg", { hasText: "Saw note.txt." }).waitFor();
  const card = page.locator("main details.ev-tool").last();
  await card.locator("summary").click();
  assert.match(await card.innerText(), /note\.txt/);
  await idle(id);
});

test("8.1 the Dev Team on an Anthropic key in a new project", async () => {
  await go("#/projects");
  await page.locator('[data-act="add-project"]').click();
  const form = page.locator('#sheet form[data-form="project"]');
  await form.locator('input[name="name"]').fill("Dev Days");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await go("#/projects");
  await page.locator(".card.project", { hasText: "Dev Days" }).click();
  await page.locator('.card.team[data-act="team"]', { hasText: "Dev Team" }).click();
  const sheet = page.locator('#sheet form[data-form="team"]');
  await sheet.locator('select[name="keyId"]').selectOption({ label: "Work · Anthropic" });
  await sheet.locator("#team-add").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  for (const name of ["Planner", "Coder", "Reviewer"]) await page.locator(".grid .card", { has: page.locator(".top b", { hasText: new RegExp(`^${name}$`) }) }).waitFor();
});

test("8.3 to 8.5 Export Team has no keys, Import shows the agents first, a broken file errors plainly", async () => {
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Export Team");
  await page.keyboard.press("Enter");
  const file = await until(() => fs.readdirSync(saved).find((f) => f.endsWith(".mun")));
  const text = await until(() => {
    const t = fs.readFileSync(path.join(saved, file), "utf8");
    return t.length > 20 && t;
  });
  assert.doesNotMatch(text, /sk-ant|secret/);
  assert.match(text, /Reviewer/);
  await go("#/projects");
  await page.locator('[data-act="add-project"]').click();
  const pf = page.locator('#sheet form[data-form="project"]');
  await pf.locator('input[name="name"]').fill("Imported");
  await pf.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await go("#/projects");
  await page.locator(".card.project", { hasText: "Imported" }).click();
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Import Team");
  await page.keyboard.press("Enter");
  await page.locator('#sheet form[data-form="import"] input[type="file"]').setInputFiles(path.join(saved, file));
  const team = page.locator('#sheet form[data-form="team"]');
  await team.locator(".row b", { hasText: /^Reviewer$/ }).waitFor();
  assert.equal(await page.locator(".side-agents", { hasText: "Reviewer" }).count(), 0);
  await team.locator('select[name="keyId"]').selectOption({ label: "Work · Anthropic" });
  await page.locator("#team-add").click();
  await page.locator(".side-agents", { hasText: "Reviewer" }).waitFor();
  const junk = path.join(base, "junk file.json");
  fs.writeFileSync(junk, JSON.stringify({ hello: 1 }));
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Import Team");
  await page.keyboard.press("Enter");
  await page.locator('#sheet form[data-form="import"] input[type="file"]').setInputFiles(junk);
  const err = page.locator('#sheet form[data-form="import"] .err');
  await err.waitFor();
  assert.doesNotMatch(await err.innerText(), /undefined|TypeError|Unexpected token/);
  await page.keyboard.press("Escape");
});

test("8.6 to 8.9 replay keys, Cmd+K, what each call sends and log search", async () => {
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Ada");
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`#/agent/${ada}$`));
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Sandbox Settings");
  await page.keyboard.press("Enter");
  await page.waitForURL(/#\/settings/);
  await go(`#/agent/${ada}/replay`);
  await page.locator(".player").waitFor();
  const line = page.locator("#step-line");
  const first = await line.innerText();
  await page.locator("main h1").click();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction((t) => document.getElementById("step-line").textContent !== t, first);
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction((t) => document.getElementById("step-line").textContent === t, first);
  await go(`#/agent/${ada}`);
  await page.locator('[data-act="calls"]').click();
  await page.locator("#sheet h2", { hasText: "What Each Call Sends" }).waitFor();
  assert.ok((await page.locator("#sheet details.call").count()) > 0);
  await page.keyboard.press("Escape");
  await go(`#/agent/${ada}/log`);
  await page.locator("#log").waitFor();
  await page.locator('input[data-search="log"]').fill("short answers");
  await page.locator("#log", { hasText: "short answers" }).waitFor();
});

let bo;
const repo = path.join(work, "mun test repo");

test("9.1 to 9.3 an agent on a git repo with spaces gets its own branch and merges back", async () => {
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "hi\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  bo = await newAgent("Bo", { repo });
  const git1 = page.locator("#git");
  await git1.locator("span.mono", { hasText: "mun/bo" }).waitFor();
  mock.queue.by.Bo = [tool("edit_file", { path: "a.txt", old: "hi", new: "hello" }), said("Changed a.txt.")];
  await say("change a.txt to say hello");
  await page.locator("main .ev-msg", { hasText: "Changed a.txt." }).waitFor();
  await git1.locator("div", { hasText: "1 commit ahead of main" }).first().waitFor();
  await idle(bo);
  await git1.locator('[data-act="merge"]').click();
  await page.locator('#sheet form[data-form="merge"] .btn.blue').click();
  await page.locator("#toast", { hasText: "Merged into main" }).waitFor();
  assert.equal(fs.readFileSync(path.join(repo, "a.txt"), "utf8"), "hello\n");
  assert.ok(git("log", "--oneline").split("\n").filter(Boolean).length >= 2);
});

test("9.6 and 9.7 the webhook example runs in the Mac shell and a wrong secret is turned away", async () => {
  await page.locator('[data-act="add-hook"]').click();
  await page.locator('#sheet form[data-form="hook"] textarea').fill("A webhook came in");
  await page.locator('#sheet form[data-form="hook"] button.blue').click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  const copy = page.locator("#triggers button", { hasText: "Copy example" });
  await copy.click();
  const example = await until(() => app.evaluate(({ clipboard }) => clipboard.readText()).then((t) => t.startsWith("curl") && t));
  mock.queue.by.Bo = [said("Got the webhook.")];
  const shell = mac ? "/bin/zsh" : "/bin/sh";
  const out = execFileSync(shell, ["-c", example], { encoding: "utf8" });
  assert.match(out, /"ok":true/);
  await page.locator("main .ev-msg", { hasText: "Got the webhook." }).waitFor();
  assert.match(JSON.stringify(sentTo("Bo").at(-1).body.messages), /A webhook came in[\s\S]*hello/);
  const wrong = execFileSync(shell, ["-c", example.replace(/x-mun-secret: \w+/, "x-mun-secret: nope")], { encoding: "utf8" });
  assert.match(wrong, /Wrong secret or signature/);
});

test("9.10 a repo that doesn't exist gets a trigger row", async () => {
  await page.locator('[data-act="add-trigger"]').click();
  const form = page.locator('#sheet form[data-form="trigger"]');
  await form.locator('input[name="repo"]').fill("nobody/not-a-repo");
  await form.locator('textarea[name="text"]').fill("check it");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator("#triggers", { hasText: "nobody/not-a-repo" }).waitFor();
});

test("9.4 and 9.5 a schedule runs on time, and a missed one runs when mun opens again", async () => {
  const at = new Date(Date.now() + 90000);
  at.setSeconds(0, 0);
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const hh = (d) => d.toTimeString().slice(0, 5);
  mock.queue.by.Bo = [said("Hi on time."), said("Hi after reopen.")];
  await page.locator('[data-act="add-schedule"]').click();
  let form = page.locator('#sheet form[data-form="schedule"]');
  await form.locator('select[name="repeat"]').selectOption("once");
  await form.locator('input[name="at"]').fill(local(at));
  await form.locator('textarea[name="text"]').fill("say hi");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" }).catch(async (err) => {
    console.log("schedule sheet:", await page.locator("#sheet").innerText(), await form.locator('input[name="at"]').inputValue(), local(at));
    throw err;
  });
  await page.locator("main .ev-msg", { hasText: "Hi on time." }).waitFor({ timeout: 130000 });
  assert.match(await page.locator("main .ev-msg.mine").last().innerText(), /\(Scheduled\) say hi/);
  const soon = new Date(Date.now() + 60000);
  await page.locator('[data-act="add-schedule"]').click();
  form = page.locator('#sheet form[data-form="schedule"]');
  await form.locator('select[name="repeat"]').selectOption("hour");
  await form.locator('input[name="time"]').fill(hh(soon));
  await form.locator('textarea[name="text"]').fill("hourly hi");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator("#schedules", { hasText: "Every hour" }).waitFor();
  await app.close();
  const due = new Date(soon);
  due.setSeconds(5, 0);
  await new Promise((r) => setTimeout(r, Math.max(0, due - Date.now())));
  await launch();
  await go(`#/agent/${bo}`);
  await page.locator("main .ev-msg", { hasText: "Hi after reopen." }).waitFor({ timeout: 40000 });
  assert.match(JSON.stringify(sentTo("Bo").at(-1).body.messages), /\(Scheduled\) hourly hi/);
});

test("9.10 after a check GitHub can't find that repo shows on the trigger", async () => {
  await page.locator("#triggers", { hasText: "GitHub can't find that repo" }).waitFor({ timeout: 70000 });
});

test("10.1 to 10.3 and 10.10 Telegram pairs, routes a phone message and disconnects", async () => {
  await go("#/settings/devices");
  await page.locator('[data-act="bridge"][data-kind="telegram"]').click();
  await page.locator('#sheet form[data-form="bridge"] input[name="token"]').fill("123:abc");
  await page.locator('#sheet form[data-form="bridge"] button.blue').click();
  const row = page.locator("#bridge .row", { hasText: "Telegram" });
  const code = (await row.locator("b.mono").innerText()).replace("/start ", "");
  fake.tg.push({ update_id: 1, message: { text: `/start ${code}`, from: { id: 7, username: "ben" }, chat: { id: 70, type: "private" } } });
  await row.locator("span.muted", { hasText: "Talking to @ben through @mun_bot" }).waitFor().catch(async (err) => {
    console.log("telegram row:", await row.innerText(), "code:", code, "calls:", JSON.stringify(fake.calls.slice(-6)));
    throw err;
  });
  mock.queue.by.Bo = [said("Hi from Bo to your phone.")];
  fake.tg.push({ update_id: 2, message: { text: "@Bo hi from my phone", from: { id: 7 }, chat: { id: 70, type: "private" } } });
  await until(() => fake.calls.some((c) => c.url.endsWith("sendMessage") && JSON.stringify(c.body).includes("Hi from Bo to your phone.")), 20000);
  await row.locator('[data-act="unbridge"]').click();
  await page.locator('#bridge [data-act="bridge"][data-kind="telegram"]').waitFor();
});

test("11.1 to 11.5 and 11.7 plugins from folders with spaces, the clock tool, chat log, midnight, off and on", async () => {
  await go("#/plugins");
  const plugs = page.locator("#plugins");
  await plugs.locator(".row", { hasText: "Theme Studio" }).locator("input[data-plug]").isChecked().then((on) => assert.ok(on));
  const where = path.join(work, "my plugins");
  fs.cpSync(path.join(root, "examples", "plugins"), where, { recursive: true });
  for (const [dir, name, can] of [["clock", "Clock", /tools/i], ["chat-log", "Chat Log", /page|files/i], ["midnight", "Midnight", /theme|look/i]]) {
    await page.locator('main [data-act="plug-add"]').click();
    await page.locator('#sheet form[data-form="plug-look"] input[name="from"]').fill(path.join(where, dir));
    await page.locator('#sheet form[data-form="plug-look"] button.blue').click();
    await page.locator("#sheet h2", { hasText: `Add ${name}?` }).waitFor();
    assert.match(await page.locator("#sheet .list.can").innerText(), can);
    await page.locator('#sheet [data-act="plug-install"]').click();
    await plugs.locator(".row", { hasText: name }).waitFor();
  }
  await page.keyboard.press(`${mod}+K`);
  await page.locator("#pal-q").fill("Show the time");
  await page.keyboard.press("Enter");
  await page.locator("#toast").waitFor();
  await go(`#/agent/${ada}`);
  await idle(ada);
  mock.queue.by.Ada = [tool("current_time", {}), said("It is now.")];
  await say("what time is it?");
  await page.locator("main .ev-msg", { hasText: "It is now." }).waitFor();
  const card = page.locator("main details.ev-tool", { hasText: "current_time" }).last();
  await card.locator("summary").click();
  assert.match(await card.innerText(), /\d{4}-\d\d-\d\dT/);
  await page.locator(".side nav a", { hasText: /Chat Log/ }).click();
  await page.locator("main", { hasText: "what time is it?" }).waitFor();
  await go("#/settings/general");
  const night = await page.locator("select[data-theme] option", { hasText: "Midnight" }).getAttribute("value");
  await page.locator("select[data-theme]").selectOption(night);
  await until(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor !== "rgb(255, 255, 255)"));
  await snap("11.5-midnight");
  await page.locator("select[data-theme]").selectOption("");
  await go("#/plugins");
  const clock = plugs.locator(".row", { hasText: "Clock" });
  await clock.locator("input[data-plug]").uncheck();
  await until(async () => !(await api("GET", "/api/plugins")).plugins.find((p) => p.id === "clock").on);
  await clock.locator("input[data-plug]").check();
  await until(async () => (await api("GET", "/api/plugins")).plugins.find((p) => p.id === "clock").on);
  await clock.locator('[data-act="plug-drop"]').click();
  await clock.waitFor({ state: "detached" });
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
