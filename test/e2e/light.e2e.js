import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const skip = process.platform === "win32" && "the fake engine is a shell script";
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-light-e2e-")));
const home = path.join(top, ".mun");
const calls = path.join(top, "calls.txt");
const fake = path.join(top, "engine.sh");
const errors = [];
let app;
let page;

fs.mkdirSync(home);
fs.mkdirSync(path.join(top, "sky"));
fs.writeFileSync(calls, "");
fs.writeFileSync(path.join(top, "frame.jpg"), Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z", "base64"));
fs.writeFileSync(fake, `#!/bin/sh
echo "$*" >> "${calls}"
case "$1 $2" in
  "run -d") echo "$4" > "${top}/made" ;;
  "ps -a") [ -f "${top}/made" ] && echo "$(cat "${top}/made") running" ;;
  "ps --format") [ -f "${top}/made" ] && printf 'aaa\\t%s\\n' "$(cat "${top}/made")" ;;
  "stats "*) printf 'aaa\\t64MiB / 1GiB\\n' ;;
  "exec "*) case "$*" in *x11grab*) for i in 1 2 3 4 5 6 7 8; do cat "${top}/frame.jpg"; sleep 0.2; done; exec sleep 60 ;; esac ;;
esac
exit 0
`, { mode: 0o755 });
const put = (file, data) => fs.writeFileSync(path.join(home, file), JSON.stringify(data));
put("settings.json", { boxes: true, skipSmall: true });
put("keys.json", [{ id: "k1", provider: "anthropic", label: "one", secret: "sk-ant-light-key-1", added: 1 }]);
put("agents.json", [{ id: "sky1", keyId: "k1", name: "Sky", model: "claude-test", role: "", folder: path.join(top, "sky"), full: false, screen: true, think: "medium", cap: 0, mcp: [], project: "main", lead: true, added: 1 }]);

const ran = (what) => fs.readFileSync(calls, "utf8").split("\n").filter((l) => l.includes(what)).length;
const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
const hide = (on) => page.evaluate((on) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => on });
  document.dispatchEvent(new Event("visibilitychange"));
}, on);
async function until(ok) {
  for (let i = 0; i < 200; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${ok}\n${fs.readFileSync(calls, "utf8").split("\n").slice(-12).join("\n")}`);
}

test.before(async () => {
  if (skip) return;
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_BOX_ENGINE: fake, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install();
  await page.reload();
  await page.locator("main h1").first().waitFor();
});

test.after(async () => {
  await app?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
});

test("an agent's live screen rests in a hidden window and comes back", { skip }, async () => {
  await go("#/agent/sky1");
  await page.locator(".screen[data-id]").waitFor();
  await page.locator(".screen-tools .screen-ctl button").click();
  await page.locator(".screen.held").waitFor();
  await page.locator(".screen img").dispatchEvent("mousedown", { button: 0 });
  await page.clock.runFor(6000);
  await page.locator(".screen.on").waitFor();
  const at = ran("x11grab");

  await hide(true);
  await page.clock.runFor(6000);
  assert.ok(await page.locator(".screen img[src]").count());
  await page.clock.runFor(15000);
  assert.equal(await page.locator(".screen img[src]").count(), 0);
  await until(() => ran("pkill") > 0);
  await page.clock.runFor(60000);
  assert.equal(ran("x11grab"), at);

  await hide(false);
  await until(() => ran("x11grab") > at);
  await page.clock.runFor(6000);
  await page.locator(".screen.on img[src]").waitFor();
});

test("the buttons over a fullscreen page can be read on white and on black", { skip }, async () => {
  const screen = page.locator(".screen[data-id]");
  await page.locator(".screen-tools .screen-ctl button", { hasText: "Hand Back" }).click();
  await page.locator('.screen-tools [data-act="full"]').click();
  await page.locator('.screen-bar [data-act="unfull"]').waitFor();
  assert.ok(await screen.evaluate((el) => el.matches(":fullscreen")));
  const seen = await screen.locator(".screen-bar button").evaluateAll((all) => all.map((el) => {
    const nums = (c) => c.match(/[\d.]+/g).map(Number);
    const light = (c) => c.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
    const { color, backgroundColor } = getComputedStyle(el);
    const [r, g, b, a = 1] = nums(backgroundColor);
    const ink = light(nums(color).slice(0, 3));
    return [el.textContent, ...[255, 0].map((under) => {
      const back = light([r, g, b].map((x) => x * a + under * (1 - a)));
      return (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05);
    })];
  }));
  assert.deepEqual(seen.map(([name]) => name), ["Take Control", "Exit Fullscreen"]);
  for (const [name, ...on] of seen) assert.ok(Math.min(...on) >= 4.5, `${name}: ${on.map((x) => x.toFixed(1)).join(" on white, ")} on black`);
  if (process.env.MUN_E2E_SHOTS) for (const c of ["white", "black"]) {
    await screen.evaluate((el, c) => ((el.style.background = c), (el.querySelector("img").style.visibility = "hidden")), c);
    await page.screenshot({ path: path.join(process.env.MUN_E2E_SHOTS, `full-${c}.png`), clip: { x: 1000, y: 0, width: 440, height: 80 } });
  }
  await page.locator('.screen-bar [data-act="unfull"]').click();
  await page.waitForFunction(() => !document.fullscreenElement);
});

test("the dashboard counts boxes while it's in view and stops when it's hidden", { skip }, async () => {
  const asked = [];
  page.on("request", (r) => r.url().endsWith("/api/box/look") && asked.push(r.url()));
  await go("#/dashboard");
  await page.locator("#dash-stats", { hasText: "RAM in 1 box" }).waitFor();
  await until(() => asked.length);
  await hide(true);
  const at = asked.length;
  await page.clock.runFor(60000);
  assert.equal(asked.length, at);
  await hide(false);
  await until(() => asked.length > at);
  assert.deepEqual(errors, []);
});
