import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-e2e-walls-")));
const home = path.join(top, "mun");
const shots = process.env.MUN_E2E_SHOTS;
const win = process.platform === "win32";
const errors = [];
let app;
let page;
let mock;
let up;

const vault = win ? path.join(os.homedir(), ".aws", `mun-e2e-${process.pid}`) : top;
const secret = path.join(vault, "taxes.txt");
fs.mkdirSync(vault, { recursive: true });
fs.writeFileSync(secret, "from outside");

async function both(name) {
  const bad = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(80);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) }).catch(() => {});
    }
    bad.push(...(await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)))));
  }
  assert.deepEqual(bad, [], name);
}

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(250);
}

const sheet = () => page.frameLocator("#ask");
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const use = (command) => [{ tool: "run_command", input: { command, reason: "The job needs it." } }];

async function press(name) {
  await page.waitForTimeout(600);
  await sheet().getByRole("button", { name }).click();
}

test.before(async () => {
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret: "sk-ant-test" });
  await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", role: "Writes code" });
  up = (await api("POST", "/api/wall")).status === "ready";
  await page.reload();
  await page.evaluate(axe);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  for (const d of [top, vault]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("Settings says if commands are walled in and turns it off and on", async () => {
  await go("#/settings/walls");
  const row = page.locator("#wall");
  if (process.env.CI) assert.ok(up, await row.textContent());
  assert.match(await row.textContent(), up ? /^On\./ : /aren't walled in/);
  await both("walls-settings");
  await page.locator('[data-wall="walls"]').click();
  await page.waitForFunction(() => /^Off\./.test(document.querySelector("#wall").textContent));
  await page.locator('[data-wall="walls"]').click();
  await page.waitForFunction(() => !/^Off\./.test(document.querySelector("#wall").textContent));
});

test("the ask says what a command can reach, and a stopped one asks for the file", async (t) => {
  if (!up) return t.skip("no wall here");
  mock.queue.by.Ada = [use(`${win ? "type" : "cat"} "${secret}"`), say("Read it.")];
  await go("#/chat");
  await page.locator(".composer textarea").fill("Ada, look at my taxes");
  await page.locator(".composer .send").click();
  await page.locator("#ask-rows button", { hasText: "Ada" }).click();
  await page.locator("#ask").waitFor();
  assert.match(await sheet().locator(".sheet").textContent(), win ? /can only change files in your agents' folders, and it can't read your keys or browser data/ : /can only change files in its folder, and it can't read the rest of your home folder/);
  await both("walls-ask");
  await press("Allow Once");
  await page.locator("#ask-rows button", { hasText: "wants to let a command read this" }).click();
  await sheet().locator("h2", { hasText: "wants to let a command read this" }).waitFor();
  assert.match(await sheet().locator(".sheet").textContent(), /taxes\.txt[\s\S]*The wall stopped the command here/);
  await both("walls-more");
  await press("Allow Once");
  await page.locator("#ask").waitFor({ state: "detached" });
  await page.locator("#room", { hasText: "Read it." }).waitFor();
  const { runs } = await api("GET", `/api/agents/${(await api("GET", "/api/state")).agents[0].id}`);
  assert.ok(runs !== null);
});

test("the list says which command already ran, and an answer there runs nothing twice", async (t) => {
  if (!up) return t.skip("no wall here");
  const [{ keyId }] = (await api("GET", "/api/state")).agents;
  const bo = await api("POST", "/api/agents", { keyId, name: "Bo", model: "claude-test", role: "Writes code" });
  mock.queue.by.Bo = [use("echo one>> first.txt"), say("Done.")];
  mock.queue.by.Ada = [use("echo two>> plain.txt"), say("Done.")];
  const waiting = async (n) => {
    for (let i = 0; i < 100 && (await api("GET", "/api/state")).requests.length !== n; i++) await page.waitForTimeout(50);
    return (await api("GET", "/api/state")).requests;
  };
  await api("POST", "/api/chat", { to: "Bo", text: "go", project: "main" });
  await waiting(1);
  await page.locator("#ask-rows button", { hasText: "Bo" }).click();
  const text = `echo ran>> times.txt && ${win ? "type" : "cat"} "${secret}"`;
  await sheet().locator('[data-act="ask-change"]').click();
  await sheet().getByRole("textbox", { name: "Command" }).fill(text);
  await press("Allow Once");
  await page.locator("#ask-rows button", { hasText: "wants to let a command read this" }).click();
  await sheet().locator("h2", { hasText: "wants to let a command read this" }).waitFor();
  assert.equal(await sheet().locator('[data-act="ask-change"]').count(), 0);
  await api("POST", "/api/chat", { to: "Ada", text: "go", project: "main" });
  await waiting(2);
  await sheet().locator('[data-act="ask-all"]', { hasText: "See all 2 waiting" }).click();
  const row = (name) => sheet().locator(".ask-one", { hasText: name });
  assert.match(await row("Bo").textContent(), /The wall stopped the command here\. If you allow this, it runs again\./);
  assert.ok((await row("Bo").textContent()).includes(text));
  assert.match(await row("Ada").textContent(), /echo two>> plain\.txt[\s\S]*It can only change files in/);
  await both("walls-several");
  await row("Bo").locator("input").check();
  await press("Deny 1");
  await waiting(1);
  await row("Ada").locator("input").check();
  await press("Allow 1 Once");
  await page.locator("#ask").waitFor({ state: "detached" });
  await waiting(0);
  const file = (a, f) => path.join(a.folder, f);
  const ada = (await api("GET", "/api/state")).agents.find((a) => a.name === "Ada");
  for (let i = 0; i < 100 && !fs.existsSync(file(ada, "plain.txt")); i++) await page.waitForTimeout(50);
  assert.equal(fs.readFileSync(file(ada, "plain.txt"), "utf8").trim(), "two");
  assert.equal(fs.readFileSync(file(bo, "times.txt"), "utf8").trim(), "ran");
  assert.ok(!fs.existsSync(file(bo, "first.txt")));
});

test("no page errors", () => assert.deepEqual(errors, []));
