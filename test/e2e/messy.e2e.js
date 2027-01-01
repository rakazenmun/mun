import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-messy-")));
const shots = process.env.MUN_E2E_SHOTS;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
const errors = [];
let mock;
let app;
let page;
let key;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  return (await fetch(url, { method, headers, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const nums = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join("");
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

const until = async (fn, what) => {
  for (const end = Date.now() + LATE; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return;
  throw new Error(`${what} never came.`);
};

function put(dir, files, text) {
  for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), data);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", text);
}

async function make(name, before, after) {
  const dir = path.join(top, name);
  fs.mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git(dir, "config", k, v);
  put(dir, before, "first");
  const a = await api("POST", "/api/agents", { keyId: key, name, model: "claude-test", repo: dir, full: true });
  if (typeof after === "string") {
    const steps = after.split(" ").map((f) => [{ tool: "write_file", input: { path: f, content: `new ${f}\n` } }]);
    mock.queue.by[name] = [...steps, [{ text: "All done." }]];
    await api("POST", "/api/chat", { to: name, text: "do it" });
    await until(async () => JSON.stringify(await api("GET", `/api/agents/${a.id}`)).includes("All done."), "The job");
  } else put(a.folder, after, "change it");
  return { ...a, dir };
}

test.before(async () => {
  mock = await mockServer();
  app = await launch({ env: { ...process.env, MUN_HOME: path.join(top, ".mun"), MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(LATE);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  key = (await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-messy-e2e-1" })).id;
});

test.afterEach(async (t) => {
  if (t.passed || !page || !shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `failed-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  assert.deepEqual(errors, []);
});

test("the title in the merge window follows the ticks until you write your own", async () => {
  const a = await make("Ticks", { "a.js": "a\n" }, "a.js b.js c.js");
  await go(`#/agent/${a.id}`);
  await page.locator('.git [data-act="merge"]').click();
  const title = page.locator('#sheet input[name="title"]');
  await title.waitFor();
  const all = await title.inputValue();
  for (const f of ["b.js", "c.js"]) await page.locator("#sheet label.fix", { hasText: f }).locator("input").uncheck();
  await until(async () => (await title.inputValue()) !== all, "A new title");
  await until(async () => (await title.inputValue()) === "Change a.js" || (await title.inputValue()) === "change a.js", "The one file's title");
  await title.fill("my words");
  await page.locator("#sheet label.fix", { hasText: "b.js" }).locator("input").check();
  await page.waitForTimeout(300);
  assert.equal(await title.inputValue(), "my words");
  await page.locator("#sheet").getByRole("button", { name: "Cancel" }).click();
});

test("conflicts in files from Windows show their lines and nothing behind them", async () => {
  const names = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"];
  const files = (word) => Object.fromEntries(names.map((f) => [f, `one\r\n${word}\r\nthree\r\n`]));
  const a = await make("Clash", files("two"), files("theirs"));
  put(a.dir, files("mine"), "mine");
  await go(`#/agent/${a.id}`);
  await page.locator(".git").getByText("It conflicts with main in a.txt, b.txt, c.txt, and 2 more").waitFor();
  mock.queue.anthropic = [[{ text: "I don't know." }]];
  await page.locator('[data-act="mg-fix"]').first().click();
  await page.locator("#mg-files .mg-clash").first().waitFor();
  const text = await page.locator("#mg-files").innerText();
  assert.match(text, /theirs/);
  assert.doesNotMatch(text, /U\+000D/);
});

test("a change with 200,000 lines opens, and two fast presses on Put Back are one", async () => {
  const a = await make("Huge", { "a.js": nums(20) }, { "a.js": nums(20).replace("line 5\n", "five\n"), "huge.txt": nums(200000) });
  await go(`#/agent/${a.id}/branch`);
  const head = page.locator('#branch [data-act="branch-diff"][data-file$="huge.txt"]');
  await head.waitFor();
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await page.locator("#branch .ln.add", { hasText: "line 1" }).first().waitFor();
  await page.locator('#branch [data-note-act="undo"]').first().click();
  const back = page.locator('#rv-undid [data-act="put-back"]').first();
  await back.waitFor();
  await back.evaluate((el) => (el.click(), el.click()));
  await until(async () => (await page.locator('#rv-undid [data-act="put-back"]').count()) === 0, "The change");
  assert.doesNotMatch(await page.locator("#toast").textContent(), /already undone/);
});

test("the terminal shows its last row, and the tab you're on", async () => {
  const a = await make("Shell", { "a.js": "a\n" }, { "a.js": "b\n" });
  await go(`#/agent/${a.id}`);
  await page.locator("#term-btn").click();
  const frame = page.locator("mun-term iframe").contentFrame();
  await frame.locator(".xterm-rows").waitFor();
  const size = await page.evaluate(() => [innerWidth, innerHeight]);
  assert.equal(await page.evaluate(() => document.querySelector("main").scrollHeight - document.querySelector("main").clientHeight), 0, "the page behind it scrolls");
  for (const more of [0, 5, 11]) {
    await page.setViewportSize({ width: size[0], height: size[1] + more });
    await until(() => frame.locator("#term").evaluate((el) => el.querySelector(".xterm-screen").getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom), `The last row at ${more}`);
  }
  for (let n = 2; n < 8; n++) {
    await frame.locator("#new").click();
    await until(async () => (await frame.locator(".tab").count()) === n, `Tab ${n}`);
  }
  await until(() => frame.locator(".tab.on").evaluate((el) => {
    const [at, box] = [el, el.parentElement].map((x) => x.getBoundingClientRect());
    return at.left >= box.left - 1 && at.right <= box.right + 1;
  }), "The tab");
});

test("taking a folder from an agent names what would be lost, and Enter keeps it", async () => {
  const a = await make("Two", { "a.js": "a\n" }, { "a.js": "b\n" });
  const other = path.join(top, "other");
  fs.mkdirSync(other);
  git(other, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) git(other, "config", k, v);
  put(other, { ".gitignore": "*.db\n" }, "first");
  const got = await api("POST", `/api/agents/${a.id}/folders`, { folder: other });
  const { name, folder } = got.more[0];
  fs.writeFileSync(path.join(folder, "orders.db"), "1\n");
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await go(`#/agent/${a.id}`);
  const row = page.locator(`[data-act="drop-folder"][data-repo="${name}"]`);
  const sheet = page.locator("#sheet .sheet");
  await row.click();
  await sheet.locator(".warn", { hasText: "orders.db isn't in git, so it goes too." }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel");
  await page.keyboard.press("Enter");
  await sheet.waitFor({ state: "detached" });
  assert.ok(fs.existsSync(path.join(folder, "orders.db")));
  await row.click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  await row.waitFor({ state: "detached" });
  await until(() => !fs.existsSync(folder), "The end of the folder");
});
