import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-read-"));
const work = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-read-work-"))), "shop");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;
let ada;
let folder;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  return (await fetch(url, { method, headers, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
const until = async (check) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
};
const file = (name) => page.locator(`#branch .rv[data-k="${name}"]`);
const read = (name) => fs.readFileSync(path.join(folder, name), "utf8");
const lines = (n, more = {}) => Array.from({ length: n }, (_, i) => more[i + 1] ?? `const n${i + 1} = ${i + 1};`).join("\n") + "\n";
const hash = () => page.evaluate(() => location.hash);
const swap = (old, now) => [{ tool: "edit_file", input: { path: "long.js", old, new: now } }];
const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);

async function clean() {
  const bad = await page.evaluate(async () => (await window.axe.run("#main", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
  assert.deepEqual(bad, []);
}

async function ask(text, ...script) {
  mock.queue.anthropic = [...script, [{ tool: "send_message", input: { to: "user", text: `Did ${text}` } }]];
  await api("POST", "/api/chat", { to: "Ada", text });
  await until(async () => !mock.queue.anthropic.length && (await api("GET", "/api/state")).agents.find((a) => a.id === ada.id).status === "idle");
}

test.before(async () => {
  fs.mkdirSync(work, { recursive: true });
  git(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) git(work, "config", k, v);
  fs.writeFileSync(path.join(work, "long.js"), lines(200));
  fs.writeFileSync(path.join(work, "notes.md"), "# Notes\n");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "feat: numbers");
  mock = await mockServer();
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(axe);
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-read-e2e-1" });
  ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", repo: work, full: true });
  folder = (await api("GET", "/api/state")).agents.find((a) => a.id === ada.id).folder;
  await ask("the first job", swap("const n20 = 20;", 'const n20 = "twenty"; // big'), swap("const n150 = 150;", "const n150 = 1500;"), [{ tool: "write_file", input: { path: "new.py", content: "def hi(name):\n    return 'hi'\n" } }]);
  await ask("the last job", swap("const n60 = 60;", "const n60 = 600;"));
  await page.evaluate((h) => (location.hash = h), `#/agent/${ada.id}/branch`);
  await file("long.js").locator("mun-lines").waitFor();
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  for (const d of [home, path.dirname(work)]) fs.rmSync(d, { recursive: true, force: true });
});

test("code has colors, one column or side by side, light and dark", async () => {
  await file("long.js").locator(".ln.add .t-str", { hasText: '"twenty"' }).waitFor();
  await file("long.js").locator(".ln.add .t-com", { hasText: "// big" }).waitFor();
  await file("new.py").locator(".t-key", { hasText: "def" }).waitFor();
  await clean();
  // a small screen starts with a window too narrow for two columns
  await size(1300, 900);
  await page.getByRole("button", { name: "Side by Side" }).click();
  const pair = file("long.js").locator(".pair", { hasText: "twenty" });
  await pair.waitFor();
  const [a, b] = await Promise.all([pair.locator(".del").boundingBox(), pair.locator(".add").boundingBox()]);
  assert.ok(Math.abs(a.y - b.y) < 2 && b.x > a.x + 100, JSON.stringify([a, b]));
  await clean();
  await snap("read-split");
  await page.emulateMedia({ colorScheme: "dark" });
  await clean();
  await snap("read-split-dark");
  await page.emulateMedia({ colorScheme: "light" });
});

test("side by side is one column in a narrow window, and nothing sticks out", async () => {
  await size(700, 900);
  await until(async () => (await page.evaluate(() => innerWidth)) <= 700);
  await until(async () => (await file("long.js").locator(".pair").count()) === 0);
  assert.ok(await page.evaluate(() => document.getElementById("main").scrollWidth <= document.getElementById("main").clientWidth + 1));
  await snap("read-narrow");
  await size(1300, 900);
  await file("long.js").locator(".pair").first().waitFor();
  await page.getByRole("button", { name: "One Column" }).click();
  await until(async () => (await file("long.js").locator(".pair").count()) === 0);
});

test("accept and undo work on one part from the keyboard, and Put Back takes the undo back", async () => {
  const acts = (name) => file("long.js").locator(`[data-note-act="${name}"]`);
  assert.equal(await acts("undo").count(), 3);
  const was = read("long.js");
  await acts("undo").nth(1).focus();
  await page.keyboard.press("Enter");
  await page.locator("#rv-undid", { hasText: "You undid part of long.js" }).waitFor();
  assert.equal(read("long.js"), was.replace("n60 = 600", "n60 = 60"));
  await until(async () => (await acts("undo").count()) === 2);
  await page.getByRole("button", { name: "Put Back long.js" }).click();
  await until(async () => (await acts("undo").count()) === 3);
  assert.equal(read("long.js"), was);
  for (let i = 0; i < 3; i++) {
    await acts("accept").nth(i).focus();
    await page.keyboard.press("Enter");
    await until(async () => (await file("long.js").locator('[data-note-act="accept"][aria-pressed="true"]').count()) === i + 1 || (await file("long.js").locator("[data-seen]").isChecked()));
  }
  await until(() => file("long.js").locator("[data-seen]").isChecked());
  assert.equal(await page.locator("#rv-count").textContent(), "1 of 2 files viewed");
  assert.equal(await file("long.js").locator(".cf").getAttribute("aria-expanded"), "false");
  await file("long.js").locator("[data-seen]").uncheck();
  await file("long.js").locator("mun-lines").waitFor();
});

test("the last job shows only its own lines", async () => {
  await page.getByRole("button", { name: "Last Job" }).click();
  await page.locator("#branch-line", { hasText: "the last job" }).waitFor();
  await file("long.js").locator(".ln.add", { hasText: "n60 = 600" }).waitFor();
  assert.deepEqual([await page.locator("#branch .rv").count(), await page.locator("#branch .ln.add").count()], [1, 1]);
  await page.getByRole("button", { name: "Whole Branch" }).click();
  await file("new.py").waitFor();
});

test("your own edits stand apart, saved or not", async () => {
  assert.equal(await page.locator("#rv-mine .rv").count(), 0);
  fs.writeFileSync(path.join(folder, "notes.md"), "# Notes\n\nmine\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const mine = page.locator("#rv-mine");
  await mine.getByRole("heading", { name: "Your edits" }).waitFor();
  await mine.locator(".cf", { hasText: "notes.md" }).click();
  await mine.locator(".ln.add", { hasText: "mine" }).waitFor();
  assert.equal(await mine.locator('[data-note-act="undo"], [data-note-act="accept"]').count(), 0);
  await clean();
  await snap("read-mine");
  fs.writeFileSync(path.join(folder, "new.py"), `${read("new.py")}# mine too\n`);
  git(folder, "add", "-A");
  git(folder, "-c", "user.name=mun", "-c", "user.email=agent@mun.local", "commit", "-qm", "edit 2 files by hand", "--author=Me <me@x>");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await file("notes.md").locator(".tag", { hasText: /^You edited this$/ }).waitFor();
  await file("new.py").locator(".tag", { hasText: "You edited this too" }).waitFor();
  await until(async () => (await mine.locator(".rv").count()) === 0);
  await file("new.py").getByText("Partly your edit").waitFor();
  await file("notes.md").getByText("Your edit", { exact: true }).waitFor();
  await clean();
  await snap("read-yours");
});

test("find a file, look at any other one, and Esc and Back leave the page", async () => {
  await page.keyboard.press("ControlOrMeta+p");
  await page.locator("#pal-q").waitFor();
  await page.keyboard.type("new.py");
  await page.locator('#pal-list [aria-selected="true"]', { hasText: "new.py" }).waitFor();
  await page.keyboard.press("Enter");
  await until(() => page.evaluate(() => document.activeElement.dataset.file === "new.py"));
  await page.keyboard.press("Escape");
  await until(async () => (await hash()) === `#/agent/${ada.id}`);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+BracketLeft" : "Alt+ArrowLeft");
  await until(async () => (await hash()) === `#/agent/${ada.id}/branch`);
  await file("long.js").locator("mun-lines").waitFor();
});

test("code from a repo can't become part of the page", async () => {
  const evil = `<img src=x onerror="document.title='bad'"><button data-act="rv-kind">Merge</button>`;
  await ask("the odd job", [{ tool: "write_file", input: { path: "odd.html", content: `${evil}\n<script>document.title = "bad"</script>\n` } }], [{ tool: "write_file", input: { path: process.platform === "win32" ? "b.js" : "<b>x.js", content: "let a;\n" } }]);
  await file("odd.html").locator("mun-lines .t-str").first().waitFor();
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll("#branch img, #branch script, #branch b, #branch .txt button").length, document.title.includes("bad")]), [0, false]);
  assert.ok((await file("odd.html").locator(".ln.add .txt").first().textContent()).includes(evil));
  await ask("the wide job", [{ tool: "write_file", input: { path: "wide.js", content: `const a = "${"wide ".repeat(400)}";\n` } }]);
  await file("wide.js").locator('[data-note-act="undo"]').waitFor();
  assert.ok(await file("wide.js").evaluate((el) => el.querySelector("mun-lines").scrollWidth > innerWidth && el.querySelector('[data-note-act="undo"]').getBoundingClientRect().right <= el.getBoundingClientRect().right));
  assert.deepEqual(errors, []);
});
