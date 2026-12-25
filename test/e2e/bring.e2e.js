import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const root = fileURLToPath(new URL("../..", import.meta.url));
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-bring-")));
const roam = path.join(home, "AppData", "Roaming");
const echo = path.join(root, "test", "files", "echo-mcp.js");
const work = path.join(home, "my work");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
}

const base = process.platform === "darwin" ? path.join(home, "Library", "Application Support") : roam;
const row = (name) => page.locator("#sheet .fix").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
const state = () => page.evaluate(async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).mcp);

test.before(async () => {
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(home, "AppData", "Local"), { recursive: true });
  put(path.join(base, "Claude", "claude_desktop_config.json"), { mcpServers: { files: { command: "npx", args: ["-y", "files-mcp", path.join(home, "My Files")] } } });
  put(path.join(home, ".claude.json"), { mcpServers: {}, projects: { [work]: { mcpServers: { echo: { command: "node", args: [echo], env: { END: "${END_WITH}", MY_TOKEN: "s3cret-value-1" }, timeout: 5 } } } } });
  put(path.join(home, ".cursor", "mcp.json"), `{\n  // mine\n  "mcpServers": { "old": { "type": "sse", "url": "https://a.example/sse" }, "<img src=x onerror=boom()>": { "command": "x", "args": ["<b>y</b>"] }, },\n}`);
  put(path.join(base, "Code", "User", "mcp.json"), { inputs: [{ id: "github-token", type: "promptString", password: true }], servers: { github: { type: "http", url: "http://127.0.0.1:9/mcp", headers: { Authorization: "Bearer ${input:github-token}" } } } });
  put(path.join(home, ".codex", "config.toml"), 'model = "x"\n[mcp_servers.docs\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: roam, LOCALAPPDATA: path.join(home, "AppData", "Local"), XDG_CONFIG_HOME: roam, MUN_HOME: path.join(home, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" };
  for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME"]) delete env[k];
  app = await _electron.launch({ cwd: root, args: [".", ...(process.platform === "linux" ? ["--no-sandbox"] : [])], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("main h1");
});

test.after(async () => {
  await app?.close();
});

test("the import sheet lists servers by app with nothing ticked", async () => {
  await page.evaluate(() => (location.hash = "#/settings"));
  await page.click('[data-act="bring-mcp"]');
  await page.waitForSelector("#sheet .bring");
  assert.deepEqual(await page.$$eval("#sheet h3", (all) => all.map((h) => h.firstChild.textContent.trim())), ["Claude Desktop", "Claude Code", "Cursor", "VS Code", "Codex"]);
  assert.equal(await page.locator('#sheet [name="pick"]:checked').count(), 0);
  assert.match(await row("files").innerText(), /npx -y files-mcp ".*My Files"/);
  assert.match(await row("old").innerText(), /It uses SSE/);
  assert.match(await page.innerText("#sheet .warn"), /mistake on line 2/);
  assert.equal(await page.locator("#sheet img, #sheet .mono b").count(), 0);
  assert.equal((await page.content()).includes("s3cret-value-1"), false);
  const wide = await page.$$eval("#sheet .sheet, #sheet .bring", (all) => all.filter((b) => b.scrollWidth > b.clientWidth).length);
  assert.equal(wide, 0);
  await snap("bring");
  assert.deepEqual(await state(), []);
});

test("picking a server asks for the keys it needs, then adds only that one", async () => {
  await row("github").locator("input").check();
  assert.equal(await page.locator("#sheet .asks:visible input").getAttribute("type"), "password");
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet .err:visible");
  assert.match(await page.innerText("#sheet .err"), /Type github-token for github/);
  await row("github").locator("input").uncheck();
  assert.equal(await page.locator("#sheet .asks:visible").count(), 0);
  await row("echo").locator("input").check();
  await page.locator("#sheet .asks:visible input").fill("?!");
  assert.equal(await page.innerText("#sheet .btn.blue"), "Add 1 Server");
  await page.evaluate(axe);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await snap(`bring-${colorScheme}`);
    const bad = await page.evaluate(async () => (await window.axe.run("#sheet", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
    assert.deepEqual(bad, [], colorScheme);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.click("#sheet .btn.blue");
  await page.waitForSelector("#sheet", { state: "hidden" });
  await page.waitForSelector("#mcp .dot.on", { timeout: 60000 });
  const [s, more] = await state();
  assert.equal(more, undefined);
  assert.deepEqual([s.name, s.tools, s.env, s.cwd], ["echo", ["shout", "fail"], ["END", "MY_TOKEN"], work]);
  await snap("bring-done");
});

test("a server that runs in an agent's folder says who can change its files", async () => {
  await page.evaluate(async (folder) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const post = async (url, data) => (await fetch(url, { method: "POST", headers, body: JSON.stringify(data) })).json();
    const key = await post("/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-bring-1122334455" });
    await post("/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", folder });
  }, work);
  await page.waitForSelector("#mcp .red");
  assert.equal(await page.innerText("#mcp .red"), "Ada can change the files this runs.");
  await snap("bring-ada");
  await page.click('[data-act="bring-mcp"]');
  await page.waitForSelector("#sheet .bring");
  assert.match(await row("echo").innerText(), /Ada can change the files this runs\./);
  assert.doesNotMatch(await row("files").innerText(), /Ada/);
  await snap("bring-ada-sheet");
  await page.keyboard.press("Escape");
});

test("a server that's already in mun can't be added twice", async () => {
  await page.click('[data-act="bring-mcp"]');
  await page.waitForSelector("#sheet .bring");
  assert.equal(await row("echo").locator("input").isDisabled(), true);
  assert.match(await row("echo").innerText(), /Already in mun/);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
});
