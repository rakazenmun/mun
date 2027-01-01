import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-archive-")));
const home = path.join(top, ".mun");
const repo = path.join(top, "shop");
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
fs.mkdirSync(home);
fs.mkdirSync(repo);
sh(repo, "init", "-q", "-b", "main");
for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"]]) sh(repo, "config", k, v);
fs.writeFileSync(path.join(repo, "cart.js"), "export const total = 0;\n");
fs.writeFileSync(path.join(repo, ".gitignore"), "*.db\n");
sh(repo, "add", "-A");
sh(repo, "commit", "-qm", "first");
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "sk-ant-test-archive-2", added: 1 }]));
fs.mkdirSync(path.join(top, "Bo"));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([{ id: "b1", keyId: "k1", name: "Bo", model: "claude-test", role: "", folder: path.join(top, "Bo"), added: 1 }]));
let app;
let page;
let id;

const go = (name) => page.evaluate((h) => (location.hash = h), `#/${name}`);
const hash = () => page.evaluate(() => location.hash);
const snap = async (name) => {
  if (!shots) return;
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity));
  await page.screenshot({ path: path.join(shots, `archive-${name}.png`) });
};
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => (await import("/state.js")).api(method, url, data), [method, url, data]);
const look = (theme) => page.emulateMedia({ colorScheme: theme });

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_QUIT: "stop", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
  const a = await api("POST", "/api/agents", { name: "Ada", keyId: "k1", model: "claude-test", repo, branch: "ada/cart" });
  id = a.id;
  fs.writeFileSync(path.join(a.folder, "cart.js"), "export const total = 12;\n");
  sh(a.folder, "commit", "-qam", "count the cart");
  fs.writeFileSync(path.join(a.folder, "orders.db"), Buffer.alloc(3e6, 1));
  mock.queue.by.Ada = [[{ text: "The cart counts now." }]];
  await api("POST", "/api/chat", { to: "Ada", text: "Fix the cart", project: "main" });
});

test.after(async () => {
  await app?.close().catch(() => {});
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("Archive puts an agent away, and Undo brings it straight back", async () => {
  await go(`agent/${id}`);
  await page.locator("#feed", { hasText: "The cart counts now." }).waitFor();
  await page.getByRole("button", { name: "Actions" }).click();
  await snap("menu");
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.locator("#toast", { hasText: "Ada is in the archive" }).waitFor();
  assert.equal(await hash(), "#/agents");
  assert.equal(await page.locator(`#main [data-agent="${id}"]`).count(), 0);
  await page.locator('a[href="#/archived"]', { hasText: "1 agent" }).waitFor();
  await snap("away");
  await page.locator("#toast button").click();
  await page.waitForURL(new RegExp(`#/agent/${id}$`));
  await page.locator("#feed", { hasText: "The cart counts now." }).waitFor();
});

test("you can read an archived agent's chat, find it from the keyboard and bring it back", async () => {
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await page.waitForURL(/#\/agents$/);
  await page.locator('a[href="#/archived"]').click();
  await page.locator(".row.shelved", { hasText: "Ada" }).getByText("3 MB", { exact: true }).waitFor();
  for (const theme of ["light", "dark"]) {
    await look(theme);
    await snap(`list-${theme}`);
  }
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("Ada");
  await page.locator("#palette .on, .pal .on", { hasText: "Ada" }).first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`#/archived/${id}$`));
  await page.locator("#shelved", { hasText: "The cart counts now." }).waitFor();
  assert.equal(await page.locator(".composer").count(), 0);
  assert.deepEqual((await page.locator("#shelved .who button:visible").allTextContents()), ["Copy", "Copy"]);
  await snap("chat-dark");
  await look("light");
  await snap("chat-light");
  await page.getByRole("button", { name: "Bring Back" }).click();
  await page.waitForURL(new RegExp(`#/agent/${id}$`));
  await page.locator("#feed", { hasText: "The cart counts now." }).waitFor();
});

test("freeing space says what goes with the folder, and the branch is still there after", async () => {
  await api("POST", `/api/agents/${id}/archive`);
  await go("archived");
  await page.getByRole("button", { name: /^Free/ }).click();
  const sheet = page.locator(".sheet");
  await sheet.locator(".warn", { hasText: "orders.db isn't in git, so it goes too." }).waitFor();
  await snap("free");
  await sheet.getByRole("button", { name: "Remove Folder" }).click();
  await sheet.waitFor({ state: "hidden" });
  await page.locator(".row.shelved", { hasText: "Folder removed" }).waitFor();
  assert.equal(sh(repo, "log", "-1", "--format=%s", "ada/cart"), "count the cart");
  await page.getByRole("button", { name: "Bring Ada back" }).click();
  await page.waitForURL(new RegExp(`#/agent/${id}$`));
  const a = (await api("GET", "/api/state")).agents.find((x) => x.id === id);
  assert.equal(fs.readFileSync(path.join(a.folder, "cart.js"), "utf8"), "export const total = 12;\n");
});

test("Delete says which commits aren't merged, and offers the archive", async () => {
  const { folder } = (await api("GET", "/api/state")).agents.find((x) => x.id === id);
  fs.writeFileSync(path.join(folder, "orders.db"), "1");
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const sheet = page.locator(".sheet");
  await sheet.locator(".warn", { hasText: "1 commit on ada/cart isn't in main yet." }).waitFor();
  await sheet.locator(".warn", { hasText: "orders.db isn't in git, so it goes too." }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel");
  await page.keyboard.press("Enter");
  await sheet.waitFor({ state: "detached" });
  assert.ok((await api("GET", "/api/state")).agents.some((x) => x.id === id));
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await sheet.locator(".warn").first().waitFor();
  await snap("delete-light");
  await look("dark");
  await snap("delete-dark");
  await look("light");
  await sheet.getByRole("button", { name: "Archive Instead" }).click();
  await page.locator("#toast", { hasText: "Ada is in the archive" }).waitFor();
  await go("archived");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator(".row.shelved").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await snap("phone");
  await page.getByRole("button", { name: "Delete Ada" }).click();
  await sheet.getByRole("button", { name: "Delete", exact: true }).click();
  await page.locator("#shelf", { hasText: "Nothing in the archive" }).waitFor();
  assert.equal(sh(repo, "branch", "--list", "ada/cart").replace(/^\W+/, ""), "ada/cart");
});

test("archiving an agent in the middle of work asks first, and it waits for Resume when it's back", async () => {
  await page.setViewportSize({ width: 1240, height: 790 });
  await go("agent/b1");
  mock.queue.by.Bo = [Object.assign([{ thinking: "one moment" }, { text: "Sorted." }], { pace: 5000 })];
  await page.locator(".composer textarea").fill("Sort the files");
  await page.keyboard.press("Enter");
  await page.locator("#live-pill .pill.working").waitFor();
  const asked = [];
  page.once("dialog", (d) => (asked.push(d.message()), d.dismiss()));
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await page.locator("#live-pill .pill.working").waitFor();
  assert.deepEqual(asked, ["Bo is still working. Archive it anyway? It stops, and you can resume it when you bring it back."]);
  page.once("dialog", (d) => d.accept());
  await page.keyboard.press("ControlOrMeta+Shift+E");
  await page.waitForURL(/#\/agents$/);
  await page.locator("#toast", { hasText: "Bo is in the archive" }).locator("button").click();
  await page.locator("#feed", { hasText: "Archived while Bo was working" }).waitFor();
  mock.queue.by.Bo = [[{ text: "All sorted." }]];
  await page.locator('.head [data-act="resume"]').click();
  await page.locator("#feed", { hasText: "All sorted." }).waitFor();
});
