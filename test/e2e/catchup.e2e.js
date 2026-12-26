import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";
import { night, busy, wrong } from "../nights.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const bin = fileURLToPath(new URL("../../bin/mun.js", import.meta.url));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const homes = [];
let app;
let page;
let served;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const rows = () => page.locator("#dash-catchup .row.go");
const text = (sel) => page.locator(sel).innerText();
const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await wait(250);
};

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `catchup-${name}.png`) }).catch(() => {});
}

async function audit(where) {
  await page.evaluate(axe);
  const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`));
  assert.deepEqual(bad, [], where);
}

// a window nobody clicked yet has no focus on some computers, and then nobody is there
async function come() {
  await page.evaluate(() => (document.hasFocus = () => true));
  await page.mouse.move(500, 300);
  await page.mouse.move(520, 310);
  await page.locator("#dash-catchup h2").waitFor();
}

async function open(kind, { far } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-catchup-")));
  homes.push(home);
  const made = night(home, kind);
  const env = { ...process.env, MUN_HOME: home, MUN_NO_OPEN: "1", PORT: "0", MUN_ANTHROPIC_URL: "http://127.0.0.1:9", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" };
  if (far) await new Promise((done) => (served = spawn(process.execPath, [bin, "serve"], { env })).stdout.on("data", (d) => /mun is running/.test(d) && done()));
  app = await launch({ env });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#side-agents a").first().waitFor({ state: "attached" });
  return made;
}

async function shut() {
  await app?.close();
  app = null;
}

test.after(async () => {
  await shut();
  if (served && served.exitCode === null) {
    served.kill();
    await new Promise((done) => served.on("exit", done));
  }
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

let ids;

test("after a night mun opens on what happened, what needs you first", async () => {
  ({ ids } = await open(wrong));
  await come();
  assert.equal(await page.evaluate(() => location.hash), "#/dashboard");
  assert.match(await text("#dash-catchup p"), /^Zed needs you, 4 agents aren't done, Rex finished, and Uma wrote back\. It cost \$4\.80\.$/);
  assert.deepEqual(await rows().locator("b").allInnerTexts(), ["Zed", "Sam", "Lou", "Kit", "Ivy", "Rex", "Uma"]);
  assert.match(await rows().nth(3).innerText(), /isn't done with "Make slug change every space, not only the first one"\.\s+npm test hasn't passed\. It still fails after 5 tries\. Changed src\/slug\.js/);
  await snap("wrong");
  await audit("the dashboard after a night");
});

test("Needs You doesn't say it a second time", async () => {
  const names = await page.locator("#dash-needs .row b").allInnerTexts();
  assert.deepEqual(names.filter((n) => n !== "Walls"), []);
});

test("a press on a row goes there, and the card in the side menu comes back", async () => {
  await rows().nth(3).locator(".open").click();
  await page.waitForURL(new RegExp(`#/agent/${ids.Kit}$`));
  await page.locator("#catchup-pill").waitFor();
  assert.match(await text("#catchup-pill"), /^While you were away\s+Zed needs you, 4 agents aren't done, Rex finished, and Uma wrote back\.$/);
  const dots = await page.locator("#side-agents a").evaluateAll((l) => l.map((a) => [a.firstChild.textContent, a.querySelector(".dot").title]));
  assert.deepEqual(Object.fromEntries(dots), { Kit: "Not done", Lou: "Over budget", Sam: "Error", Ivy: "Not done", Zed: "Asked you", Rex: "Done", Uma: "No changes", Ned: "New" });
  await snap("card");
  await audit("the card in the side menu");
  await page.locator("#catchup-pill").click();
  await rows().first().waitFor();
  assert.equal(await page.locator("#catchup-pill").isVisible(), false);
  await rows().nth(3).locator(".link").click();
  await page.waitForURL(new RegExp(`#/agent/${ids.Kit}/changes$`));
});

test("it fits on a phone", async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
  await go("#/chat");
  const pill = await page.locator("#catchup-pill").boundingBox();
  assert.ok(pill.x >= 0 && pill.x + pill.width < 200 && pill.height >= 44, JSON.stringify(pill));
  await snap("phone-card");
  await page.locator("#catchup-pill").click();
  await rows().first().waitFor();
  const wide = await page.evaluate(() => [...document.querySelectorAll("#dash-catchup *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.outerHTML.slice(0, 80)));
  assert.deepEqual(wide, []);
  const x = await page.locator('[data-act="catchup-close"]').boundingBox();
  assert.ok(x.width >= 44 && x.height >= 44);
  await snap("phone");
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

test("closing it keeps it closed, and what waits on you is under Needs You again", async () => {
  await go("#/dashboard");
  await page.locator('[data-act="catchup-close"]').click();
  await page.locator("#dash-catchup h2").waitFor({ state: "detached" });
  const needs = await text("#dash-needs");
  assert.match(needs, /Zed wrote to you: .*Should I set it to the order date/);
  assert.match(needs, /mun wrote to you: Kit: npm test hasn't passed/);
  assert.match(needs, /Lou is over its budget/);
  assert.doesNotMatch(needs, /Rex|Done!/);
  await page.evaluate(() => location.reload());
  await page.locator("#dash-needs .row").first().waitFor();
  assert.equal(await page.locator("#dash-catchup h2").count(), 0);
  await go("#/chat");
  assert.equal(await page.locator("#catchup-pill").isVisible(), false);
  await shut();
});

test("a very busy night on another computer's mun stays short", async () => {
  await open(busy, { far: true });
  await come();
  assert.equal(await page.evaluate(() => window.mun.far), true);
  assert.equal(await rows().count(), 6);
  assert.match(await text("#dash-catchup p"), /^Bo and Ines need you, 3 agents aren't done, 3 finished, and 16 wrote back\./);
  assert.match(await text("#dash-catchup .list"), /Cy, Fay, Ida and 9 more helped and changed 72 files\./);
  await snap("busy");
  await page.getByRole("button", { name: "Show 18 More" }).click();
  assert.equal(await rows().count(), 24);
  await rows().filter({ hasText: "Ines" }).locator(".open").click();
  await page.waitForFunction(() => document.getElementById("side-project").textContent === "Website");
  assert.match(await page.locator("main h1").innerText(), /^Ines/);
});

test("nothing broke on the page", () => assert.deepEqual(errors, []));
