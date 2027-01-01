import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";
import { CODE, PASSWORD, shop, town } from "../fake-site.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-site-")));
const home = path.join(top, ".mun");
const shots = process.env.MUN_E2E_SHOTS;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const errors = [];
let mock;
let site;
let names;
let app;
let page;
let ada;

const call = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  const res = await fetch(url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}, [method, url, data]);

async function until(fn, what = "It") {
  for (const end = Date.now() + LATE; Date.now() < end; await page.waitForTimeout(50)) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came. ${await page.evaluate(() => JSON.stringify(document.querySelector("mun-site")?.state))}`);
}

const state = () => page.evaluate(() => document.querySelector("mun-site")?.state || {});
const snap = async (name) => shots && (await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, `${name}.png`) }));
const spot = (x, y) => page.evaluate(([x, y]) => {
  const el = document.querySelector("mun-site");
  const r = el.canvas.getBoundingClientRect();
  return [r.left + x * el.scale, r.top + y * el.scale];
}, [x, y]);
const press = async (x, y) => page.mouse.click(...(await spot(x, y)));
const ask = () => page.frameLocator("#ask");
const steps = (...list) => list.map((input) => [{ tool: "use_site", input }]);

async function audit() {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run("mun-site", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
  assert.deepEqual(found, []);
}

test.before(async () => {
  site = await shop();
  names = await town({ "shop.test": site, "ada.github.io": site });
  site.at = "shop.test";
  mock = await mockServer();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: home, MUN_CHROME_BIN: "", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(LATE);
  // a small screen starts with a window too narrow for two columns
  await page.setViewportSize({ width: 1240, height: 790 });
  page.on("pageerror", (e) => errors.push(e.stack));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(axe);
  const key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-site" });
  ada = await call("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await page.locator('.composer textarea').waitFor();
});

test.after(async () => {
  await app?.close();
  mock?.server?.close();
  site?.close();
  names?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("you sign in yourself, hand it back, and nothing the agent gets has your password", async () => {
  mock.queue.anthropic = [
    ...steps({ page: `http://${site.at}`, reason: "Find your order" }, { page: `http://${site.at}/account`, do: ["sign in"], reason: "Your orders are behind a sign-in" }, { do: ["all"], picture: true }),
    [{ text: "Order 12 comes on Friday." }],
  ];
  await page.locator(".composer textarea").fill(`When does my order from http://${site.at} come? Use the website.`);
  await page.keyboard.press("Enter");
  await ask().getByText(`wants to reach ${site.at}`).first().waitFor();
  await page.waitForTimeout(600);
  await ask().locator('.actions:not([inert]) [data-c="always"]').click();
  await page.locator("mun-site").waitFor();
  await ask().getByText(`Ada needs you on ${site.at}`).waitFor();
  await snap("ask-sign-in");
  assert.equal(await ask().locator('[data-c="always"]').count(), 0);
  await page.waitForTimeout(600);
  await ask().locator('.actions:not([inert]) [data-c="once"]').click();
  await until(async () => (await state()).yours, "Control");
  await until(async () => (await state()).host === site.at, "The site");
  await page.waitForTimeout(800);
  assert.match(await page.locator("#now").innerText(), /^Waiting for you to hand back the browser/);
  await snap("your-turn");
  await audit();
  await until(() => page.evaluate(() => document.querySelector("mun-site").w < 1280), "The page at your size");
  await press(100, 205);
  await page.keyboard.type(PASSWORD);
  await page.waitForTimeout(300);
  await snap("typed");
  await page.keyboard.press("Enter");
  await until(() => site.hits.some((h) => h.url === "/code"), "The code page");
  await page.waitForTimeout(700);
  await page.keyboard.type(CODE);
  await page.keyboard.press("Enter");
  await until(() => site.hits.some((h) => h.url === "/account" && /sid=/.test(h.cookie)), "The account");
  await page.waitForTimeout(500);
  assert.equal(mock.seen.filter((x) => x.url.startsWith("/v1/messages")).length, 2);
  await page.locator(".ps-take").click();
  await page.locator("#feed").getByText("Order 12 comes on Friday.").waitFor();
  await until(async () => !(await state()).yours && (await state()).signed?.length, "The end of your turn");
  await snap("signed-in");
  await audit();
  const all = JSON.stringify(mock.seen);
  assert.match(all, /Hello Ben/);
  for (const bad of [PASSWORD, CODE, encodeURIComponent(PASSWORD)]) assert.ok(!all.includes(bad), bad);
  const kept = fs.readdirSync(home, { recursive: true }).map((f) => path.join(home, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "latin1")).join("\n");
  assert.match(kept, /Hello Ben/);
  for (const bad of [PASSWORD, CODE, [...site.ins.keys()][0]]) assert.ok(!kept.includes(bad), `${bad} is in mun's folder`);
});

test("a press that sends something asks, and Forget Sign-In ends it", async () => {
  mock.queue.anthropic = [...steps({ page: `http://${site.at}`, do: ["type Address 12 Main St", "type Note Leave it at the door", "click Place order"], reason: "Order the socks" }), [{ text: "Not ordered." }]];
  await page.locator(".composer textarea").fill("Order them");
  await page.keyboard.press("Enter");
  await ask().getByText('press "Place order"').first().waitFor();
  await snap("ask-press");
  assert.match(await ask().locator("dl").innerText(), /Address: 12 Main St\s+Note: Leave it at the door/);
  assert.equal(await ask().locator('[data-c="always"]').count(), 0);
  await page.waitForTimeout(600);
  await ask().locator('.actions:not([inert]) [data-c="deny"]').click();
  await page.locator("#feed").getByText("Not ordered.").waitFor();
  assert.deepEqual(site.sent().filter((x) => /order/.test(x)), []);
  await page.locator('[data-pv="forget"]').click();
  await until(() => page.evaluate(() => !document.querySelector("mun-site")), "The end");
  assert.equal(await page.locator("#site-btn").isVisible(), false);
  mock.queue.anthropic = [...steps({ page: `http://${site.at}/account` }), [{ text: "It wants a sign-in again." }]];
  await page.locator(".composer textarea").fill("Check again");
  await page.keyboard.press("Enter");
  await page.locator("#feed").getByText("It wants a sign-in again.").waitFor();
  assert.ok(!site.hits.findLast((h) => h.url === "/account").cookie);
  assert.deepEqual(errors, []);
});
