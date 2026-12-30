import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-back-e2e-")));
const work = path.join(home, "todo-app");
const at = (p) => path.join(work, p);
const mock = await mockServer();
const errors = [];
let app;
let page;
let id;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const js = (code) => `node -e "const fs=require('fs');${code}"`;
const run = (command) => [{ tool: "run_command", input: { command, reason: "x" } }];
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

async function ask(text, ...script) {
  mock.queue.by.Ada = [...script, [{ text: `Done with ${text}.` }]];
  await api("POST", "/api/chat", { to: "Ada", text });
  await until(async () => {
    const x = await api("GET", `/api/agents/${id}`);
    return x.agent.status === "idle" && x.events.some((e) => e.text === `Done with ${text}.`);
  });
}

const mine = (text) => page.locator("#feed .ev-msg.mine", { hasText: text });
const files = () => page.locator(".back-file");
const press = async (msg, name) => {
  await msg.hover();
  await msg.locator(`[data-act="${name}"]`).click();
};

test.before(async () => {
  fs.mkdirSync(at("src"), { recursive: true });
  fs.mkdirSync(at("node_modules/x"), { recursive: true });
  fs.writeFileSync(at("src/app.js"), "one\n");
  fs.writeFileSync(at("README.md"), "# Todo\n");
  app = await launch({ env: { ...process.env, MUN_HOME: path.join(home, ".mun"), MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.on("pageerror", (err) => errors.push(err.message));
  await page.waitForSelector("#main > *");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
  ({ id } = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", full: true, folder: work }));
  await ask("first", write("src/done.js", "done\n"));
  await ask("second", write("README.md", "# Changed\n"), write("src/new.js", "new\n"), run(js("fs.rmSync('src/app.js')")), run("git push nowhere || echo no"));
  fs.appendFileSync(at("README.md"), "my notes\n");
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await mine("second").waitFor();
});

test.after(async () => {
  await app?.close();
  mock.server.close();
});

test("the newest reply has no Go Back, the others do", async () => {
  const shown = await page.locator("#feed .ev-msg").evaluateAll((all) => all.map((el) => getComputedStyle(el.querySelector(".back")).display !== "none"));
  assert.deepEqual(shown, [true, true, true, false]);
});

test("the sheet says what goes back, what stays and what has no copy", async () => {
  await press(mine("second"), "go-back");
  await files().first().waitFor();
  const text = await page.locator(".sheet").innerText();
  assert.match(text, /right before this message/);
  assert.match(text, /Not only Ada's work[\s\S]*README\.md/);
  assert.match(text, /What these did online: git push nowhere/);
  assert.match(text, /node_modules \(installed packages\)/);
  assert.match(text, /2 files go back/);
  assert.deepEqual(await files().evaluateAll((all) => all.map((el) => [el.querySelector(".mono").textContent.replace("\\", "/"), el.querySelector("input").checked])), [["README.md", false], ["src/new.js", true], ["src/app.js", true]]);
  await files().first().locator('[data-act="back-lines"]').click();
  await page.locator(".back-file .diff", { hasText: "my notes" }).waitFor();
  const button = await page.locator(".back .btn.blue").boundingBox();
  assert.ok(button.y + button.height <= (await page.evaluate(() => innerHeight)));
});

test("going back brings the files and the message back, and keeps my notes", async () => {
  await page.locator(".back .btn.blue").click();
  await page.locator('[data-act="undo-back"]').waitFor();
  await mine("second").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".composer textarea").value);
  assert.equal(await page.locator(".composer textarea").inputValue(), "second");
  assert.deepEqual(fs.readdirSync(at("src")).sort(), ["app.js", "done.js"]);
  assert.equal(fs.readFileSync(at("README.md"), "utf8"), "# Changed\nmy notes\n");
});

test("one press undoes it", async () => {
  await page.locator('[data-act="undo-back"]').click();
  await mine("second").waitFor();
  assert.deepEqual(fs.readdirSync(at("src")).sort(), ["done.js", "new.js"]);
  assert.match(await page.locator("#feed > .ev-note").last().innerText(), /You undid going back\. 2 files went back too\. Undo/);
});

test("a file I change while the sheet is open is shown again first", async () => {
  await press(mine("second"), "go-back");
  await files().first().waitFor();
  fs.writeFileSync(at("src/new.js"), "mine\n");
  await page.locator(".back .btn.blue").click();
  await page.locator(".back .warn", { hasText: "A file changed since you opened this" }).waitFor();
  assert.equal(fs.readFileSync(at("src/new.js"), "utf8"), "mine\n");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#sheet").isHidden(), true);
});

test("one part of a file and one file go back alone", async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  fs.writeFileSync(at("long.txt"), lines.join("\n") + "\n");
  await ask("parts", run(js("const t=fs.readFileSync('long.txt','utf8');fs.writeFileSync('long.txt',t.replace('line 3','three').replace('line 25','twenty five'));fs.writeFileSync('other.txt','o')")));
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}/changes`);
  const row = page.locator(".change", { hasText: "twenty five" }).filter({ hasText: "other.txt" });
  await row.waitFor();
  const file = row.locator(".cf", { hasText: "long.txt" });
  if ((await file.getAttribute("aria-expanded")) !== "true") await file.click();
  await row.locator(".cut-bar button").first().waitFor();
  if (process.env.MUN_SHOTS) await page.screenshot({ path: path.join(process.env.MUN_SHOTS, "7-parts.png") });
  assert.equal(await row.locator(".cut-bar button").count(), 2);
  await row.locator(".cut-bar button").first().click();
  await row.locator(".cut-bar", { hasText: "Undone" }).waitFor();
  assert.match(fs.readFileSync(at("long.txt"), "utf8"), /line 3\n[\s\S]*twenty five/);
  await row.locator('[data-act="undo-file"][aria-label="Undo other.txt"]').click();
  await until(() => !fs.existsSync(at("other.txt")));
  await page.locator(".change", { hasText: "you undid part of long.txt" }).waitFor();
  if (process.env.MUN_SHOTS) await page.screenshot({ path: path.join(process.env.MUN_SHOTS, "8-undone.png") });
});

test("Edit leads to Go Back", async () => {
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await mine("parts").waitFor();
  await press(mine("parts"), "edit-msg");
  await page.locator('.sheet [data-act="go-back"]').click();
  await page.locator(".sheet h2", { hasText: "Go Back to Here" }).waitFor();
  await page.keyboard.press("Escape");
});

test("the changes page names it and sends you to the chat to undo it", async () => {
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}/changes`);
  await page.locator(".change", { hasText: "went back to" }).first().waitFor();
  assert.match(await page.locator(".change", { hasText: "went back to" }).first().innerText(), /Undo this one in the chat\./);
  assert.deepEqual(errors, []);
});
