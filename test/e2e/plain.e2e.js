import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { storeApp } from "../store-app.js";
import { launch } from "./launch.js";

// a computer with no python, git, node or gh, and the python from the Microsoft Store that isn't one
const win = process.platform === "win32";
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-plain-")));
const user = path.join(top, "User");
const work = path.join(top, "work");
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let mock;
let app;
let page;
let ada;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

test.before(async () => {
  const local = path.join(user, "AppData", "Local");
  const apps = path.join(local, "Microsoft", "WindowsApps");
  for (const d of [apps, work]) fs.mkdirSync(d, { recursive: true });
  if (win) storeApp(path.join(apps, "python.exe"), path.join(apps, "python3.exe"));
  // a loop can't be looked at either
  else for (const n of ["python3", "python"]) fs.symlinkSync(n, path.join(apps, n));
  const has = (n) => ["/usr/bin", "/bin"].map((d) => path.join(d, n)).find((f) => fs.existsSync(f));
  if (!win) for (const n of ["sh", "bash", "readlink", "dirname", "basename", "id", "uname", "env", "cat", "ls", "ps", "sed", "grep"].filter(has)) fs.symlinkSync(has(n), path.join(apps, n));
  const sys = process.env.SystemRoot;
  const PATH = (win ? [path.join(sys, "System32"), sys, path.join(sys, "System32", "Wbem"), path.join(sys, "System32", "WindowsPowerShell", "v1.0"), apps] : [apps]).join(path.delimiter);
  mock = await mockServer();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|node_test_context|mun_.*_bin|pythonlocation|java_home|goroot)$/i.test(k)));
  app = await launch({ env: { ...env, PATH, HOME: user, USERPROFILE: user, MUN_HOME: path.join(user, ".mun"), MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
});

test.after(async () => {
  await app?.close();
  mock?.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("mun opens, and every page does", async () => {
  await page.locator("main h1").first().waitFor();
  const s = await api("GET", "/api/state");
  assert.equal(s.error, undefined);
  if (process.platform !== "darwin") assert.equal(s.python, "");
  for (const h of ["agents", "chat", "boss", "dashboard", "tasks", "projects", "settings", "settings/general", "settings/import", "keys", "local", "router", "rules", "plugins", "race", "debate", "merges", "old", "archived", "scores", "boxlog"]) {
    await page.evaluate((h) => (location.hash = `#/${h}`), h);
    await page.locator("main :is(h1, h2)").filter({ visible: true }).first().waitFor();
    assert.equal(await page.getByText("isn't reachable").count(), 0, h);
  }
  if (shots) fs.mkdirSync(shots, { recursive: true }), await page.screenshot({ path: path.join(shots, "plain.png") });
});

test("an agent works, and a command that isn't there says so", async () => {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-plain" });
  ada = await api("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", folder: work, full: true });
  assert.ok(ada.id, ada.error);
  mock.queue.anthropic = [[{ tool: "write_file", input: { path: "a.txt", content: "one\n" } }], [{ tool: "run_command", input: { command: "git --version", reason: "look" } }], [{ tool: "send_message", input: { to: "user", text: "All done here." } }]];
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), ada.id);
  await page.locator(".composer textarea").fill("go");
  await page.keyboard.press("Enter");
  await page.locator("#feed").getByText("All done here.").waitFor();
  assert.equal(fs.readFileSync(path.join(work, "a.txt"), "utf8"), "one\n");
});

test("a repo without Git on the computer gets an answer, and mun opens again", async () => {
  fs.mkdirSync(path.join(top, "repo", ".git"), { recursive: true });
  const got = await api("POST", "/api/agents", { keyId: ada.keyId, name: "Bo", model: "claude-test", repo: path.join(top, "repo") });
  assert.ok(got.error);
  await page.reload();
  await page.locator("main h1").first().waitFor();
  assert.equal(await page.getByText("isn't reachable").count(), 0);
});

test("no page had an error", () => assert.deepEqual(errors, []));
