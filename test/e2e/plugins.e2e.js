import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-plugins-")));
const home = path.join(top, ".mun");
let app;
let page;

test.before(async () => {
  const add = (id, name, code) => {
    fs.mkdirSync(path.join(home, "plugins", id), { recursive: true });
    fs.writeFileSync(path.join(home, "plugins", id, "mun-plugin.json"), JSON.stringify({ id, name, web: "w.js", access: ["ui"] }));
    fs.writeFileSync(path.join(home, "plugins", id, "w.js"), code);
  };
  add("stuck", "Stuck", "export default () => new Promise(() => {});");
  add("wrong", "Wrong", `export default () => { throw new Error("no such door"); };`);
  add("good", "Good", `export default (mun) => mun.page({ id: "x", title: "Good Page", render: (el) => (el.innerHTML = "<h1>Good Page</h1>") });`);
  fs.writeFileSync(path.join(home, "plugins.json"), JSON.stringify(Object.fromEntries(["stuck", "wrong", "good"].map((id) => [id, { on: true, from: "/x" }]))));
  app = await launch({ env: { ...process.env, HOME: top, USERPROFILE: top, MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a plugin stuck in its window code doesn't keep the window empty, and its row says so", async () => {
  await page.locator("main h1").first().waitFor();
  await page.evaluate(() => (location.hash = "#/plugins"));
  const row = (name) => page.locator("#plugins .plug", { hasText: name });
  await row("Stuck").getByText("It's still starting.").waitFor();
  await row("Wrong").getByText("no such door").waitFor();
  assert.equal(await row("Good").locator(".danger").count(), 0);
  await page.locator("nav, aside").getByText("Good Page").first().waitFor();
});

test("turning it off takes the message away", async () => {
  await page.getByRole("checkbox", { name: "Wrong on" }).click();
  await page.locator("#plugins .plug", { hasText: "Wrong" }).locator(".danger").waitFor({ state: "detached" });
});
