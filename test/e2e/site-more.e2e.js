import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";
import { shop, town } from "../fake-site.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-site-more-")));
const home = path.join(top, ".mun");
const shots = process.env.MUN_E2E_SHOTS;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
const errors = [];
let mock;
let site;
let names;
let app;
let page;
let cdp;
let ada;

const call = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  const res = await fetch(url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
  return res.json();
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
const ask = () => page.frameLocator("#ask");
const answer = async (c) => {
  await page.waitForTimeout(600);
  await ask().locator(`.actions:not([inert]) [data-c="${c}"]`).click();
};
const told = () => page.locator("mun-site .pv-tell").innerText();
const send = (text, ...list) => {
  mock.queue.by.Ada = [...list.map((input) => [{ tool: "use_site", input }]), [{ text: `Done with ${text}` }]];
  return call("POST", "/api/chat", { to: "Ada", text: `${text} on http://${site.at}` });
};
const over = (text) => page.locator("#feed").getByText(`Done with ${text}`).waitFor();

test.before(async () => {
  site = await shop({ body: { "/alert": "<h1>Alert</h1><script>setTimeout(() => (document.body.append(confirm('Leave the shop?') ? 'said yes' : 'said no')), 300)</script>", "/tells": `<h1>Tells</h1><input type="password" id="p" autofocus><p id="o"></p><script>p.oninput = () => (o.textContent = "You typed " + p.value)</script>`, "/tall": `<h1>Tall</h1>${"<p>line</p>".repeat(100)}` } });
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
  cdp = await page.context().newCDPSession(page);
  const key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-site" });
  ada = await call("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test" });
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await page.locator(".composer textarea").waitFor();
});

test.after(async () => {
  await app?.close();
  mock?.server?.close();
  site?.close();
  names?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("you take control, look around and answer the page, with the keyboard alone, in the dark", async () => {
  await page.emulateMedia({ colorScheme: "dark" });
  await send("a look", { page: `http://${site.at}`, reason: "Look" });
  await ask().getByText(`wants to reach ${site.at}`).first().waitFor();
  await answer("always");
  await over("a look");
  await snap("dark-open");
  await page.locator(".ps-take").focus();
  await page.keyboard.press("Enter");
  await until(async () => (await state()).yours, "Control");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("pv-keys")));
  await until(async () => /You have control/.test(await told()));
  await snap("dark-control");
  await page.keyboard.press("Shift+Escape");
  assert.equal(await page.evaluate(() => document.activeElement.className.includes("ps-take")), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement.name), "address");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(`http://${site.at}/alert`);
  await page.keyboard.press("Enter");
  await until(async () => /The page says: Leave the shop\?/.test(await told()), "The question");
  await snap("dark-question");
  await page.locator('mun-site [data-pv="ok"]').click();
  await until(async () => !/The page says/.test(await told()), "The end of the question");
  await page.locator('mun-site [data-pv="back"]').click();
  await until(async () => (await state()).page.endsWith(`${site.at}/`), "The page before");
  const n = site.hits.length;
  await page.locator('mun-site [data-pv="again"]').click();
  await until(() => site.hits.length > n, "The reload");
  await page.locator(".ps-take").click();
  await until(async () => !(await state()).yours);
  await page.emulateMedia({ colorScheme: "light" });
});

test("you close the browser, a sign-in opens it again, and Not Now lets the agent go on", async () => {
  await page.locator('mun-site [data-pv="close"]').click();
  assert.equal(await page.locator("mun-site").count(), 0);
  assert.ok(await page.locator("#site-btn").isVisible());
  assert.ok(await page.evaluate(() => document.activeElement.id === "site-btn"));
  await page.evaluate(() => (location.hash = "#/chat"));
  await send("a sign-in", { page: `http://${site.at}/login`, do: ["sign in"], reason: "Your orders" });
  await page.locator('#ask, #ask-rows button').first().waitFor();
  if (await page.locator("#ask-rows button").count()) await page.locator("#ask-rows button", { hasText: "Ada" }).first().click();
  await ask().getByText(`Ada needs you on ${site.at}`).waitFor();
  await snap("ask-elsewhere");
  await answer("once");
  await page.locator("mun-site").waitFor();
  await until(async () => (await state()).yours, "Control");
  await until(async () => /then press Hand Back/.test(await told()));
  await page.locator('[data-pv="skip"]').click();
  await over("a sign-in");
  assert.match(JSON.stringify(mock.seen.at(-1).body), /handed it back without doing it/);
  assert.deepEqual((await state()).signed, []);
});

test("a page that shows your password, and one an agent could have made, stay yours", async () => {
  await send("a secret", { page: `http://${site.at}/tells`, do: ["sign in"], reason: "Your orders" });
  await ask().getByText(`Ada needs you on ${site.at}`).waitFor();
  await answer("once");
  await until(async () => (await state()).yours, "Control");
  await page.waitForTimeout(500);
  await page.locator("mun-site .pv-keys").focus();
  await page.keyboard.type("made-Up 1234");
  await page.waitForTimeout(1500);
  await page.locator(".ps-take").click();
  await until(async () => /This page shows something you typed in private/.test(await told()), "The warning");
  await snap("shows");
  assert.ok((await state()).yours);
  await page.locator('mun-site [data-pv="anyway"]').click();
  await over("a secret");
  await page.locator(".ps-take").click();
  await until(async () => (await state()).yours, "Control");
  await page.locator('[name="address"]').click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(`http://${site.at}/bye?to=ada`);
  await page.keyboard.press("Enter");
  await until(async () => (await state()).page.includes("/bye"), "The next page");
  await page.locator(".ps-take").click();
  await until(async () => !(await state()).yours);
  await send("a github page", { page: "http://ada.github.io/login", reason: "Look" });
  await ask().getByText("wants to reach ada.github.io").first().waitFor();
  await answer("once");
  await over("a github page");
  await page.locator(".ps-take").click();
  await until(async () => /Typing is off here/.test(await told()), "The note");
  await snap("typing-off");
  await page.keyboard.type("secret");
  await page.locator(".ps-take").click();
  await until(async () => !(await state()).yours);
});

test("on a phone you sign in with your finger", async () => {
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page.setViewportSize({ width: 390, height: 844 });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await page.reload();
  await page.waitForFunction(() => innerWidth === 390 && document.querySelector(".composer textarea"));
  await send("the phone", { page: `http://${site.at}/login`, do: ["sign in"], reason: "Your orders" });
  await ask().getByText(`Ada needs you on ${site.at}`).waitFor();
  await snap("phone-ask");
  await answer("once");
  await page.locator("mun-site").waitFor();
  await until(async () => (await state()).yours, "Control");
  await until(() => page.evaluate(() => !!document.querySelector("mun-site")?.drawn && document.querySelector("mun-site").w < 500), "A phone's page");
  await until(() => page.evaluate(() => document.querySelector("mun-site").state.boxes?.length > 0), "The boxes");
  await page.waitForTimeout(500);
  await snap("phone-turn");
  assert.equal(await page.locator("mun-site .pv-keys").getAttribute("type"), "password");
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, ...[...document.querySelectorAll("mun-site button, mun-site input:not(.pv-keys)")].filter((b) => b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().right))]);
  assert.ok(Math.max(...wide) <= 390, `${wide}`);
  const [x, y] = await page.evaluate(() => {
    const el = document.querySelector("mun-site");
    const r = el.canvas.getBoundingClientRect();
    const b = el.state.boxes.at(-1);
    return [r.left + (b[0] + b[2] / 2) * el.scale, r.top + (b[1] + b[3] / 2) * el.scale];
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
  await page.keyboard.type("made up");
  await page.waitForTimeout(400);
  await snap("phone-typed");
  await page.keyboard.press("Enter");
  await until(() => site.hits.some((h) => h.method === "POST" && /password=made\+up/.test(h.sent)), "What you typed");
  await page.locator(".ps-take").click();
  await over("the phone");
  assert.ok(!JSON.stringify(mock.seen).includes("made up"));
  assert.deepEqual(errors, []);
});
