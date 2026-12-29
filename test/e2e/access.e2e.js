import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-e2e-access-")));
const home = path.join(top, "mun");
const shots = process.env.MUN_E2E_SHOTS;
const node = process.env.MUN_E2E_NODE || process.execPath;
const errors = [];
let app;
let page;
let mock;
let wall;

const docs = path.join(top, "docs");
const kit = path.join(top, "kit");
const secret = path.join(top, "taxes.txt");
for (const d of [docs, kit]) fs.mkdirSync(d);
fs.copyFileSync("test/files/reach-mcp.cjs", path.join(kit, "reach.cjs"));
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

const ask = () => page.frameLocator("#ask");
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];

async function press(name) {
  await page.waitForTimeout(600);
  await ask().getByRole("button", { name }).click();
}

async function tell(text) {
  await go("#/chat");
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
}

test.before(async () => {
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(process.env.CI ? 20000 : 8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  wall = await api("POST", "/api/wall");
  const { servers } = await api("POST", "/api/mcp", { name: "Files", where: `"${node}" "${path.join(kit, "reach.cjs")}" "${docs}"` });
  assert.equal(servers[0].status, "on", servers[0].error);
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Mine", secret: "sk-ant-test" });
  await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", role: "Writes code", mcp: [servers[0].id] });
  await page.reload();
  await page.evaluate(axe);
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const held = () => wall.status === "ready" && wall.system !== "win32";

test("a server's row says what it can reach, and Access changes it", async () => {
  await go("#/settings/mcp");
  const row = page.locator("#mcp .row", { hasText: "Files" });
  if (!held()) {
    assert.match(await row.textContent(), /Runs with your full access\./);
    return;
  }
  assert.match(await row.textContent(), /Can change .*kit and .*docs\. Can only go to sites with packages and git\./);
  await row.scrollIntoViewIfNeeded();
  await both("access-row");
  await row.getByRole("button", { name: "Access of Files" }).click();
  const sheet = page.locator("#sheet");
  await both("access-sheet");
  await sheet.locator(`[name="keep"][value="${docs}"]`).uncheck();
  await sheet.locator('[name="add"]').fill(secret);
  await sheet.locator('[name="net"]').selectOption("off");
  assert.equal(await sheet.locator('[name="sites"]').isVisible(), false);
  await sheet.getByRole("button", { name: "Save" }).click();
  await page.locator("#mcp .row", { hasText: "Has no internet." }).waitFor();
  assert.match(await row.textContent(), /Can change .*kit\. Can read .*taxes\.txt\. Has no internet\./);
  await page.waitForFunction(() => /9 tools/.test(document.querySelector("#mcp").textContent));
  await row.getByRole("button", { name: "Access of Files" }).click();
  await sheet.locator(`[name="keep"][value="${secret}"]`).uncheck();
  await sheet.locator('[name="net"]').selectOption(wall.sites ? "some" : "any");
  await sheet.getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => /9 tools/.test(document.querySelector("#mcp").textContent) && !/taxes/.test(document.querySelector("#mcp").textContent));
});

test("a tool that hits the wall asks, and works after a yes", async (t) => {
  if (!held()) return t.skip("no wall for servers here");
  mock.queue.by.Ada = [[{ tool: "mcp_files_read", input: { path: secret } }], say("Read it.")];
  await tell("Ada, read my taxes");
  await page.locator("#req-pill").click();
  await page.locator("#ask").waitFor();
  await press("Allow Once");
  await page.locator("#req-pill").click();
  await ask().locator("h2", { hasText: "is using Files, which wants to read this" }).waitFor();
  assert.match(await ask().locator(".sheet").textContent(), /Path.*taxes\.txt[\s\S]*Allow Always keeps it for Files/);
  await both("access-ask-server");
  await press("Allow Always");
  await page.locator("#room", { hasText: "Read it." }).waitFor();
  await go("#/settings/mcp");
  if (wall.sites) {
    mock.queue.by.Ada = [[{ tool: "mcp_files_get", input: { url: "https://nowhere.example.com/" } }], say("No luck.")];
    await tell("Ada, try the site");
    await page.locator("#req-pill").click();
    await page.locator("#ask").waitFor();
    await press("Allow Once");
    await page.locator("#req-pill").click();
    await ask().locator("h2", { hasText: "is using Files, which wants to reach nowhere.example.com" }).waitFor();
    await press("Deny");
    await page.locator("#room", { hasText: "No luck." }).waitFor();
    await go("#/settings/mcp");
    const row = page.locator("#mcp .row", { hasText: "It tried to reach nowhere.example.com." });
    await row.getByRole("button", { name: "Access of Files" }).click();
    const sites = page.locator('#sheet [name="sites"]');
    assert.equal(await sites.evaluate((x) => x.value), "", "a site it tried isn't filled in as allowed");
    await page.locator('#sheet [data-act="close"]').click();
  }
  assert.match(await page.locator("#mcp .row", { hasText: "Files" }).textContent(), /Can read .*taxes\.txt\./);
});

test("a command asks before a new site, and not for packages", async (t) => {
  if (!held() || !wall.sites) return t.skip("no asks for each site here");
  await go("#/settings/walls");
  assert.equal(await page.locator('[data-wall="wallNet"]').inputValue(), "ask");
  await page.locator('[data-wall="wallNet"]').scrollIntoViewIfNeeded();
  await both("access-net");
  mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "H=nowhere.example; curl -sS https://$H.com/", reason: "The job needs it." } }], say("It said no.")];
  await tell("Ada, look at that site");
  await page.locator("#req-pill").click();
  await page.locator("#ask").waitFor();
  assert.match(await ask().locator(".sheet").textContent(), /mun asks before it goes to a new site\./);
  await press("Allow Once");
  await page.locator("#req-pill").click();
  await ask().locator("h2", { hasText: "wants to reach nowhere.example.com" }).waitFor();
  assert.match(await ask().locator(".sheet").textContent(), /The command waits while you decide\.[\s\S]*Allow Always lets Ada go there with any command\./);
  await both("access-ask-site");
  await press("Deny");
  await page.locator("#room", { hasText: "It said no." }).waitFor();
  const { events } = await api("GET", `/api/agents/${(await api("GET", "/api/state")).agents[0].id}`);
  assert.match(events.findLast((e) => e.type === "tool" && e.name === "run_command").output, /The user said no to nowhere\.example\.com, so leave it alone\./);
});

test("a plugin's row says what it tried, and Allow gives it that", async () => {
  const from = path.join(top, "plug");
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, "mun-plugin.json"), JSON.stringify({ id: "nosy", name: "Nosy", version: "1.0.0", author: "you", description: "Reads a file.", main: "main.mjs", access: ["tools"] }));
  fs.writeFileSync(path.join(from, "main.mjs"), `import fs from "node:fs"; export function activate(mun) { mun.log(fs.readFileSync(${JSON.stringify(secret)}, "utf8")); }`);
  await go("#/plugins");
  await page.locator('[data-act="plug-add"]').click();
  await page.locator('#sheet [name="from"]').fill(from);
  await page.locator("#sheet .btn.blue").click();
  await page.locator('[data-act="plug-install"]').waitFor();
  if (held()) assert.match(await page.locator("#sheet").textContent(), /mun keeps it to this list\. Only add ones you trust\./);
  await both("access-plugin-add");
  await page.locator('[data-act="plug-install"]').click();
  const row = page.locator("#plugins .row", { hasText: "Nosy" });
  await row.locator(".wants").waitFor().catch(async () => assert.fail(JSON.stringify((await api("GET", "/api/plugins")).plugins.find((p) => p.id === "nosy"))));
  await row.getByText("It isn't allowed to open files outside its own folder:").waitFor();
  assert.match(await row.textContent(), /It tried to open files outside its own folder, which it doesn't list\. AllowIt isn't allowed to open files outside its own folder: .*taxes\.txt/);
  if (held()) assert.ok(!(await api("GET", "/api/plugins")).plugins.find((p) => p.id === "nosy").access.some((x) => x.free), "the wall holds it");
  await row.scrollIntoViewIfNeeded();
  await both("access-plugin");
  await row.getByRole("button", { name: "Allow Nosy to open files outside its own folder" }).click();
  await row.locator(".access", { hasText: "because you allowed it" }).waitFor();
  assert.equal(await row.locator(".wants, .danger").count(), 0);
  if (held()) assert.ok(!(await api("GET", "/api/plugins")).plugins.find((p) => p.id === "nosy").access.some((x) => x.free), "the wall holds it");
  assert.deepEqual((await api("GET", "/api/plugins")).plugins.find((p) => p.id === "nosy").log.map((l) => l.text), ["from outside"]);
});

test("nothing broke in the window", () => assert.deepEqual(errors, []));
