import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-quit-")));
const home = path.join(top, ".mun");
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
fs.mkdirSync(home);
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "sk-ant-test-quit-1", added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify(["Ada", "Bo"].map((name, i) => {
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  return { id: `a${i + 1}`, keyId: "k1", name, model: "claude-test", role: "", folder, added: 1 };
})));
let app;
let page;

async function open() {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_QUIT: "", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.locator("#version", { hasText: "mun" }).waitFor();
}

const go = (name) => page.evaluate((h) => (location.hash = h), `#/${name}`);
const snap = (name) => shots && page.screenshot({ path: path.join(shots, `quit-${name}.png`) });
const box = () => page.locator(".composer textarea");
const slow = (parts, pace) => Object.assign(parts, { pace });
const say = async (text) => {
  await box().fill(text);
  await box().press("Enter");
};

// what the system's own window says, and the button that gets pressed there
async function quit(press) {
  const gone = new Promise((done) => app.process().once("exit", done));
  const said = await app.evaluate(({ app, dialog }, press) => new Promise((done) => {
    const real = dialog.showMessageBox;
    dialog.showMessageBox = async (...a) => {
      dialog.showMessageBox = real;
      done(a.at(-1));
      return { response: press };
    };
    setTimeout(() => app.quit(), 50);
  }), press);
  return { said, gone };
}

test.before(open);

test.after(async () => {
  await app?.evaluate(() => (process.env.MUN_TEST_QUIT = "stop")).catch(() => {});
  await app?.close().catch(() => {});
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("quitting with agents at work asks first, and can wait until they're done", async () => {
  await go("agent/a1");
  mock.queue.by.Ada = [slow([{ thinking: "one moment" }, { text: "All sorted." }], 1000)];
  await say("Sort the files");
  await page.locator("#live-pill .pill.working").waitFor();
  const { said } = await quit(2);
  assert.deepEqual([said.message, said.detail, said.buttons], ["Ada is still working", "If you stop now, nothing is lost. Press Resume when you open mun again.", ["Stop and Quit", "Quit When Done", "Keep Open"]]);
  assert.equal(await page.locator("#saves").isVisible(), false);
  const { gone } = await quit(1);
  await page.locator("#saves", { hasText: "mun quits when everyone is done." }).waitFor();
  await snap("waits");
  await page.getByRole("button", { name: "Keep it open" }).click();
  await page.locator("#saves").waitFor({ state: "hidden" });
  await quit(1);
  await page.locator("#saves", { hasText: "mun quits when everyone is done." }).waitFor();
  await gone;
});

test("work you stopped by quitting waits for you and goes on where it was", async () => {
  await open();
  await go("agent/a1");
  await page.locator(".bubble", { hasText: "All sorted." }).waitFor();
  mock.queue.by.Ada = [slow([{ thinking: "half of" }, { text: "Never said." }], 5000)];
  await say("Now count them");
  await page.locator("#live-pill .pill.working").waitFor();
  const { gone } = await quit(0);
  await gone;
  await open();
  const calls = mock.seen.length;
  await go("agent/a1");
  await page.locator("#feed > .ev-note:last-child", { hasText: "mun closed while Ada was working." }).waitFor();
  assert.equal(await page.locator("#live-pill").innerText(), "Stopped");
  await snap("stopped");
  await page.waitForTimeout(500);
  assert.equal(mock.seen.length, calls);
  mock.queue.by.Ada = [[{ text: "Twelve files." }]];
  await page.locator(".head [data-act=resume]").click();
  await page.locator(".bubble", { hasText: "Twelve files." }).waitFor();
});

test("a half typed message, the page you were on and Up are the same after a restart", async () => {
  await go("agent/a2");
  mock.queue.by.Bo = [[{ text: "First answer." }]];
  await say("what I asked first");
  await page.locator(".bubble", { hasText: "First answer." }).waitFor();
  await page.locator("#live-pill .pill.idle").waitFor();
  await box().fill("half a thought for Bo");
  await go("agent/a1");
  await box().fill("and one for Ada");
  await go("chat");
  await box().fill("one for the room");
  await page.locator('[name="to"]').selectOption("Bo");
  await go("agent/a2");
  assert.equal(await box().inputValue(), "half a thought for Bo");
  await box().press("End");
  await box().pressSequentially(", to the end");
  const over = new Promise((done) => app.process().once("exit", done));
  await app.close();
  await over;
  assert.ok(!fs.existsSync(path.join(home, "good", "drafts.json")));
  await open();
  await page.locator("main h1", { hasText: "Bo" }).waitFor();
  assert.equal(await box().inputValue(), "half a thought for Bo, to the end");
  await snap("draft");
  await box().fill("");
  await box().press("ArrowUp");
  assert.equal(await box().inputValue(), "what I asked first");
  await go("agent/a1");
  assert.equal(await box().inputValue(), "and one for Ada");
  await go("chat");
  assert.deepEqual([await box().inputValue(), await page.locator('[name="to"]').inputValue()], ["one for the room", "Bo"]);
  mock.queue.by.Bo = [[{ text: "Got it." }]];
  await box().press("Enter");
  await page.locator(".bubble, .msg", { hasText: "Got it." }).first().waitFor();
  await page.waitForTimeout(1500);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(home, "drafts.json"), "utf8"))).sort(), ["agent/a1", "agent/a2"]);
});
