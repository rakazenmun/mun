import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import { mockServer } from "../mock.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-lots-e2e-")));
const home = path.join(top, ".mun");
const work = path.join(top, "work");
const mock = await mockServer();
const errors = [];
const names = ["Ada", "Bo", "Cy", "Di", "Ed", "Flo"];
let app;
let page;

const at = Date.now() - 1e8;
const put = (file, data) => fs.writeFileSync(path.join(home, file), JSON.stringify(data));
fs.mkdirSync(home);
fs.mkdirSync(work);
fs.writeFileSync(path.join(work, "a.txt"), "a");
put("keys.json", [{ id: "k1", provider: "anthropic", label: "one", secret: "sk-ant-first-key-1", added: at }]);
put("agents.json", names.map((name, i) => {
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  return { id: `a${i}`, keyId: "k1", name, model: "claude-test", role: "", folder, full: true, think: "medium", cap: 0, mcp: [], project: "main", lead: !i, added: at };
}));
for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(top, "Flo", `p${i}.txt`), "");
put("chat.json", Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}`, from: names[i % 6], to: "user", text: `Report ${i} is ready.`, hop: 0, at: at + i, room: false, project: "main" })));

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  return (await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);

test.before(async () => {
  app = await _electron.launch({
    cwd: root,
    args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    timeout: 60000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("main h1").first().waitFor();
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("the dashboard shows the newest messages you didn't answer, not all 2,000", async () => {
  await go("#/dashboard");
  await page.locator(".needs .row", { hasText: "Report 1999 is ready." }).waitFor();
  assert.equal(await page.locator(".needs .row").count(), 51);
  await page.locator(".needs .row", { hasText: "1,950 older messages" }).waitFor();
  assert.equal(await page.locator("#dash-needs .count").innerText(), "2000");
  mock.queue.by.Ada = [[{ tool: "send_message", input: { to: "user", text: "Answered." } }]];
  await api("POST", "/api/chat", { to: "everyone", text: "Ada, thanks" });
  await page.locator(".needs .row", { hasText: "Answered." }).waitFor();
  assert.equal(await page.locator(".needs .row").count(), 1);
});

test("a chat left open drops its oldest rows and can still show them", async () => {
  await go("#/chat");
  await page.locator("#room .msg").first().waitFor();
  await api("POST", "/api/agents/a4/pause");
  for (let i = 0; i < 130; i++) await api("POST", "/api/chat", { to: "Ed", text: `Note ${i}.` });
  await page.locator("#room .msg", { hasText: "Note 129." }).waitFor();
  const rows = page.locator("#room .msg");
  const count = await rows.count();
  assert.ok(count >= 300 && count <= 400, `${count} rows`);
  await page.locator('#room [data-act="older"]').click();
  assert.ok((await rows.count()) > count);
  await api("POST", "/api/agents/a4/stop");
});

test("an agent with thousands of files in one folder opens on the first ones", async () => {
  await go("#/agent/a5");
  await page.locator("#files", { hasText: "(2,000 more)" }).waitFor();
  assert.equal(await page.locator("#files > div").count(), 1001);
  assert.equal(await page.locator("#files .file", { hasText: "(2,000 more)" }).count(), 0);
});

test("six agents thinking at once don't freeze the race, and every one shows live", async () => {
  const text = Array.from({ length: 400 }, (_, i) => `Point ${i}: the \`file${i}.js\` needs a look because **it** broke in src/a/b${i}.js.`).join("\n");
  for (const n of names) mock.queue.by[n] = [Object.assign([{ thinking: text, step: 24 }, { tool: "send_message", input: { to: "user", text: `${n} is done.` } }], { pace: 4 })];
  await go("#/race");
  await page.locator('form[data-form="race"]').waitFor();
  await page.evaluate(() => {
    let last = performance.now();
    window.worst = 0;
    window.live = new Set();
    window.beat = setInterval(() => {
      const now = performance.now();
      window.worst = Math.max(window.worst, now - last);
      last = now;
      document.querySelectorAll(".lane").forEach((l) => l.querySelector(".ev-think.live .body")?.textContent.includes("Point 5") && live.add(l.dataset.lane));
    }, 10);
  });
  await api("POST", "/api/races", { job: "think", ids: names.map((_, i) => `a${i}`), folder: work, project: "main" });
  await page.waitForFunction(() => document.querySelectorAll(".lane .lane-end .bubble").length === 6);
  const got = await page.evaluate(() => (clearInterval(window.beat), { worst: window.worst, live: window.live.size }));
  console.log(`# froze for ${Math.round(got.worst)} ms at most`);
  assert.equal(got.live, 6);
  assert.ok(got.worst < 4000, `froze for ${got.worst} ms`);
  for (let i = 0; i < 6; i++) assert.match(await page.locator(`.lane[data-lane="${i}"] .ev-think .body`).textContent(), /Point 0:[\s\S]*Point 399:/);
  page.once("dialog", (d) => d.accept());
  await page.locator('[data-act="race-drop"]').click();
  await page.locator("#race-line", { hasText: "You kept none of them" }).waitFor();
});

test("opening an agent in the middle of a thought misses none of it", async () => {
  const text = Array.from({ length: 300 }, (_, i) => `w${i} `).join("");
  mock.queue.by.Bo = [Object.assign([{ thinking: text, step: 6 }, { tool: "send_message", input: { to: "user", text: "Thought done." } }], { pace: 12 })];
  await go("#/tasks");
  await page.route("**/api/agents/a1", async (r) => {
    const res = await r.fetch();
    await new Promise((done) => setTimeout(done, 700));
    await r.fulfill({ response: res });
  });
  await api("POST", "/api/chat", { to: "Bo", text: "think" });
  await page.waitForTimeout(400);
  await go("#/agent/a1");
  const live = page.locator("#feed .ev-think.live");
  await live.locator("summary").click();
  await live.locator(".body", { hasText: "w200 " }).waitFor();
  const said = await live.locator(".body").textContent();
  const all = said.trim().split(/\s+/);
  assert.deepEqual(all.slice(0, 200), text.trim().split(" ").slice(0, 200));
  assert.deepEqual(errors, []);
});
