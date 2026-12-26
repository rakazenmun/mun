import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

process.env.MUN_CLAUDE_BIN = "";
process.env.MUN_CODEX_BIN = "";
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-saves-")));
const shots = process.env.MUN_E2E_SHOTS;
const put = (name, text) => (fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true }), fs.writeFileSync(path.join(home, name), text));
const keys = JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]);
put("good/keys.json", keys);
put("keys.json", keys.slice(0, 30));
put("agents.json", JSON.stringify([{ id: "a1", keyId: "k1", name: "Ada", model: "claude-test", role: "", folder: home, added: 1 }]));
const errors = [];
let app;
let page;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `saves-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function audit(where) {
  const found = await page.evaluate(async () => (await window.axe.run({ exclude: ["#menu"] }, { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`)));
  assert.deepEqual(found, [], where);
}

const bar = () => page.locator("#saves");
const pick = (theme) => page.evaluate(async (theme) => (await import("/state.js")).api("PATCH", "/api/settings", { theme }), theme);

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_SAVE_MS: "200", MUN_ANTHROPIC_URL: "http://127.0.0.1:9", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator('.side [data-agent], .card[data-agent]').first().waitFor();
  await page.evaluate(axe);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

test("a damaged file is said until you've read it", async () => {
  await bar().getByText("The file with your API keys was damaged. mun had a copy and put it back.").waitFor();
  await snap("1-damaged");
  await audit("damaged file");
  await bar().locator('[data-act="saves-seen"]').click();
  await bar().waitFor({ state: "hidden" });
  await page.reload();
  await page.locator('.side [data-agent], .card[data-agent]').first().waitFor();
  assert.equal(await bar().isVisible(), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "keys.json"), "utf8")).map((k) => k.id), ["k1"]);
});

test("a full disk is said while it lasts, and what you changed is saved after", async () => {
  await app.evaluate(() => {
    const fs = process.getBuiltinModule("node:fs");
    globalThis.write = fs.writeFileSync;
    fs.writeFileSync = () => {
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    };
  });
  await pick("candy");
  await bar().getByText("mun can't save right now. Your disk is full, so free up some space. Keep mun open and it saves once it can.").waitFor();
  await snap("2-full");
  await page.evaluate(() => (location.hash = "#/agent/a1"));
  for (const width of [1280, 700]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 640), width);
    await page.waitForTimeout(400);
    const box = await bar().boundingBox();
    const nav = await page.locator(".side").boundingBox();
    assert.ok(nav.y >= box.y + box.height, `${width} is under the menu`);
    assert.ok((await page.locator("main").boundingBox()).y >= nav.y + (width > 700 ? 0 : nav.height), `${width} hides the menu`);
    const typing = await page.locator("textarea").first().boundingBox();
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `${width} scrolls`);
    assert.ok(box.y >= 0 && box.x >= 0 && box.x + box.width <= (await page.evaluate(() => innerWidth)), `${width}`);
    assert.ok(!typing || box.y + box.height <= typing.y || box.x + box.width <= typing.x, `${width} covers the box you type in`);
    await snap(`3-${width}`);
  }
  const asked = await app.evaluate(({ app, dialog }) => {
    const said = [];
    const real = dialog.showMessageBoxSync;
    dialog.showMessageBoxSync = (o) => (said.push(o), 0);
    app.quit();
    dialog.showMessageBoxSync = real;
    return said;
  });
  assert.deepEqual(asked.map((o) => [o.message, o.detail, o.buttons]), [["mun couldn't save everything yet", "Your disk is full, so free up some space. If you quit now, what isn't saved is lost.", ["Keep Open", "Quit Anyway"]]]);
  await app.evaluate(() => (process.getBuiltinModule("node:fs").writeFileSync = globalThis.write, 1));
  await page.getByText("Everything is saved again").first().waitFor();
  await bar().waitFor({ state: "hidden" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")).theme, "candy");
  assert.deepEqual(errors, []);
});
