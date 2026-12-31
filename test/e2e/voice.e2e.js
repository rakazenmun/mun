import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { fakeVoice } from "../voice/fake.js";
import { args, launch } from "./launch.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-voice-")));
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const fake = await fakeVoice(home);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const errors = [];
const slow = path.join(home, "voice", "engine-1", "slow");
for (const [id, name] of [["a1", "Ada"], ["a2", "Bo"]]) fs.mkdirSync(path.join(home, id)), (fake[id] = { id, keyId: "k1", name, model: "claude-test", role: "", folder: path.join(home, id), added: 1 });
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([fake.a1, fake.a2]));
let app;
let page;

async function open() {
  app = await launch({ args: [...args, "--use-fake-device-for-media-stream"], env: { ...process.env, MUN_HOME: home, MUN_VOICE_PARTS: fake.file, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (err) => errors.push(err));
  await page.locator("#version", { hasText: "mun" }).waitFor();
}

test.before(async () => {
  await open();
  await go("agent/a1");
});

test.after(async () => {
  await app?.close();
  fake.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const go = async (hash) => {
  await page.evaluate((h) => (location.hash = `#/${h}`), hash);
  await page.waitForTimeout(300);
};
const box = () => page.locator(".composer textarea");
const strip = () => page.locator(".voice");
const mic = () => page.getByRole("button", { name: "Type by voice" });
const words = (re) => page.waitForFunction((r) => new RegExp(r).test(document.querySelector(".composer textarea").value), re.source);
const state = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
  return (await fetch(url, { method, headers, body: data && JSON.stringify(data) })).json();
}, [method, url, data]);
const waiting = async () => (await state("GET", "/api/state")).requests.length;
const toast = (text) => page.locator("#toast:not([hidden])", { hasText: text }).waitFor();
const shot = (name) => shots && page.screenshot({ path: path.join(shots, `voice-${name}.png`) });

test("the first press says how big the download is, and starts nothing by itself", async () => {
  await mic().click();
  const sheet = page.getByRole("dialog", { name: "Type by Voice" });
  await sheet.waitFor();
  assert.match(await sheet.innerText(), /one-time download of \d+ MB, and takes \d+ MB of disk space/);
  assert.match(await sheet.innerText(), /doesn't keep recordings/);
  await page.waitForTimeout(500);
  assert.deepEqual(fake.seen, []);
  await shot("setup");
  fake.slow = 1;
  await sheet.getByRole("button", { name: /^Download \d+ MB$/ }).click();
  await sheet.getByRole("button", { name: "Stop Download" }).waitFor();
  await shot("download");
  await sheet.getByRole("button", { name: "Stop Download" }).click();
  await sheet.getByRole("button", { name: /^Download/ }).waitFor();
  fake.slow = 0;
  await sheet.getByRole("button", { name: /^Download/ }).click();
  await sheet.waitFor({ state: "hidden" });
  await toast("Voice typing is ready");
});

test("words show up while you talk, Enter ends it, and nothing is sent", async () => {
  await box().fill("Hey.");
  await mic().click();
  await page.locator(".voice-line", { hasText: "Listening" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Send" }).isDisabled());
  await words(/^Hey\. Fix the login page, Ada\.$/);
  await shot("listening");
  await page.keyboard.press("Enter");
  await strip().waitFor({ state: "detached" });
  assert.equal(await box().inputValue(), "Hey. Fix the login page, Ada.");
  assert.equal(await page.evaluate(() => document.activeElement.name), "text");
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#feed .bubble").count(), 0);
});

test("you can change the words, and then Enter sends them", async () => {
  mock.queue.by.Ada = [[{ text: "On it." }]];
  await page.keyboard.type(" Thanks");
  await page.keyboard.press("Enter");
  await page.locator("#feed .bubble", { hasText: "Hey. Fix the login page, Ada. Thanks" }).waitFor();
  await page.locator("#feed .bubble", { hasText: "On it." }).waitFor();
});

test("the shortcut starts and ends it, and words go in where the cursor is", async () => {
  await box().fill("First.  Last.");
  await box().evaluate((el) => (el.focus(), el.setSelectionRange(7, 7)));
  await page.keyboard.press(`${mod}+Shift+L`);
  await words(/First\. Fix the login page, Ada\. Last\./);
  await page.keyboard.press(`${mod}+Shift+L`);
  await strip().waitFor({ state: "detached" });
  assert.equal(await box().inputValue(), "First. Fix the login page, Ada. Last.");
  await box().evaluate((el) => el.setSelectionRange(0, 6));
  await mic().click();
  await words(/^Fix the login page, Ada\. Fix the/);
  await page.keyboard.press("Enter");
  await strip().waitFor({ state: "detached" });
});

test("Esc puts the box back the way it was and doesn't stop the agent", async () => {
  await box().fill("Keep this");
  await mic().click();
  await words(/Fix the login/);
  await page.keyboard.press("Escape");
  await strip().waitFor({ state: "detached" });
  assert.equal(await box().inputValue(), "Keep this");
  assert.ok(!(await page.locator("#toast").innerText()).includes("Press Esc again"));
});

test("a microphone that goes away leaves its words in the box", async () => {
  await box().fill("");
  await page.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (x) => (window.heard = await real(x));
  });
  await mic().click();
  await words(/Fix the login/);
  await page.evaluate(() => window.heard.getTracks().forEach((t) => (t.stop(), t.dispatchEvent(new Event("ended")))));
  await toast("The microphone stopped. What mun heard so far is in the box.");
  assert.equal(await box().inputValue(), "Fix the login page, Ada.");
  await strip().waitFor({ state: "detached" });
});

test("another page ends the recording and lets the microphone go", async () => {
  await mic().click();
  await words(/Fix the login/);
  await go("agent/a2");
  await page.waitForFunction(() => window.heard.getTracks().every((t) => t.readyState === "ended"));
  assert.equal(await strip().count(), 0);
  assert.equal(await box().inputValue(), "");
  await mic().click();
  await words(/^Fix the login page, Ada\.$/);
  await page.getByRole("button", { name: "Done" }).click();
  await strip().waitFor({ state: "detached" });
});

test("a page that redraws keeps the recording going", async () => {
  await go("chat");
  await mic().click();
  await words(/Fix the login/);
  await page.evaluate(() => fetch("/api/tasks", { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content }, body: JSON.stringify({ title: "Something" }) }));
  await page.evaluate(async () => (await import("./draw.js")).render());
  await strip().waitFor();
  await words(/Fix the login/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await strip().waitFor({ state: "detached" });
  assert.equal(await box().inputValue(), "");
});

test("no microphone, one that's not allowed and one that's busy each say so", async () => {
  const say = { NotFoundError: "can't find a microphone", NotAllowedError: "isn't allowed to use the microphone", NotReadableError: "Another app may be using it" };
  for (const [name, text] of Object.entries(say)) {
    await box().fill("Mine");
    await page.evaluate((n) => (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", n))), name);
    await mic().click();
    await toast(text);
    assert.equal(await strip().count(), 0);
    assert.equal(await box().inputValue(), "Mine");
  }
  await page.evaluate(() => delete navigator.mediaDevices.getUserMedia);
  await box().fill("");
});

test("only sound is let in, never a camera", async () => {
  const got = await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => "yes", (e) => e.name));
  assert.equal(got, "NotAllowedError");
});

test("an engine that breaks keeps the words and says so", async () => {
  await mic().click();
  await words(/Fix the login/);
  fs.writeFileSync(path.join(home, "voice", "engine-1", "crash"), "");
  await toast("stopped by surprise");
  assert.equal(await box().inputValue(), "Fix the login page, Ada.");
  assert.equal(await strip().count(), 0);
  fs.rmSync(path.join(home, "voice", "engine-1", "crash"));
  await box().fill("");
});

test("words said just before you leave go in the box you left, never the one you're at", async () => {
  await go("agent/a1");
  assert.equal(await box().inputValue(), "Fix the login page, Ada.");
  await box().fill("Ada first.");
  fs.writeFileSync(slow, "");
  await mic().click();
  await page.locator(".voice-line", { hasText: "Listening" }).waitFor();
  await page.waitForTimeout(700);
  await go("agent/a2");
  await box().fill("Bo only");
  await page.waitForTimeout(3500);
  assert.equal(await box().inputValue(), "Bo only");
  await go("agent/a1");
  assert.equal(await box().inputValue(), "Ada first. Fix the login page, Ada.");
  await box().fill("");
  await mic().click();
  await page.locator(".voice-line", { hasText: "Listening" }).waitFor();
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "Done" }).click();
  await go("agent/a2");
  await go("agent/a1");
  await words(/^Fix the login page, Ada\.$/);
  fs.rmSync(slow);
  await box().fill("");
  assert.equal((await state("GET", "/api/state")).drafts["agent/a2"].text, "Bo only");
});

test("another project's chat never gets the words", async () => {
  await go("chat");
  await page.locator('.composer select[name="to"]').selectOption({ label: "Bo" });
  await mic().click();
  await words(/Fix the login/);
  const was = (await state("GET", "/api/state")).project;
  const { id } = await state("POST", "/api/projects", { name: "Other" });
  const move = (to) => page.evaluate(async (to) => (await import("./state.js")).api("PATCH", `/api/projects/${to}`, { current: true }), to);
  await move(id);
  await strip().waitFor({ state: "detached" });
  await page.waitForTimeout(500);
  assert.equal(await box().inputValue(), "");
  await move(was);
  await words(/^Fix the login page, Ada\.$/);
  assert.equal(await page.locator('.composer select[name="to"] option:checked').innerText(), "Bo");
  await box().fill("");
});

test("an ask that comes up while you talk isn't answered by Enter, and doesn't get the words", async () => {
  for (const [key, had, left] of [["Enter", "Hey.", "Hey. Fix the login page, Ada."], ["Enter", "", "Fix the login page, Ada."], [`${mod}+Enter`, "", "Fix the login page, Ada."], ["Escape", "", ""]]) {
    await go("agent/a1");
    await box().fill(had);
    fs.writeFileSync(slow, "");
    await mic().click();
    await page.locator(".voice-line", { hasText: "Listening" }).waitFor();
    mock.queue.by.Ada = [[{ tool: "run_command", input: { command: "touch made-by-ada", reason: "x" } }], [{ text: "Fine." }]];
    await state("POST", "/api/chat", { to: "Ada", text: "go", project: "main" });
    await page.locator("#ask").waitFor();
    await page.frameLocator("#ask").locator(".actions:not([inert])").waitFor();
    assert.equal(await box().inputValue(), had);
    if (!had && key === "Enter") await shot("ask");
    const said = await page.locator("#feed .bubble").count();
    await page.keyboard.press(key);
    await strip().waitFor({ state: "detached" });
    fs.rmSync(slow);
    assert.equal(await box().inputValue(), left);
    assert.equal(await waiting(), 1, key);
    assert.equal(await page.frameLocator("#ask").locator("#ask-why").inputValue(), "");
    assert.equal(await page.locator("#feed .bubble").count(), said);
    await page.frameLocator("#ask").locator('[data-c="deny"]').click();
    await page.locator("#ask").waitFor({ state: "detached" });
    await page.locator("#feed .bubble", { hasText: "Fine." }).last().waitFor();
  }
  assert.ok(!fs.existsSync(path.join(home, "a1", "made-by-ada")));
});

test("a message that didn't go out comes back in front of the words", async () => {
  await box().fill("");
  await mic().click();
  await words(/Fix the login/);
  await page.evaluate(async () => {
    const { putBack } = await import("./kept.js");
    putBack({ view: "agent/a1", body: "", old: [], id: "x" }, { text: "Lost one", files: [] });
  });
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  await strip().waitFor({ state: "detached" });
  assert.equal(await box().inputValue(), "Lost one\n\nFix the login page, Ada.");
  await box().fill("");
});

test("words are still there after mun closes in the middle of a recording", async () => {
  await box().fill("Before.");
  await mic().click();
  await words(/Fix the login/);
  await app.close();
  await open();
  await go("agent/a1");
  await words(/^Before\. Fix the login page, Ada\.$/);
  assert.equal(await strip().count(), 0);
  assert.equal(await page.locator("#feed .bubble", { hasText: "Before." }).count(), 0);
  await go("agent/a2");
  assert.equal(await box().inputValue(), "Bo only");
});

test("Cancel while the microphone is still starting leaves nothing open", async () => {
  await go("agent/a1");
  await page.evaluate(() => {
    const [Real, add] = [AudioContext, AudioWorklet.prototype.addModule];
    window.made = [];
    window.AudioContext = class extends Real {
      constructor(o) {
        super(o);
        window.made.push(this);
      }
    };
    AudioWorklet.prototype.addModule = async () => {
      while (window.made.at(-1).state !== "closed") await new Promise((r) => setTimeout(r, 20));
      throw new Error("too late");
    };
    window.back = () => Object.assign(window, { AudioContext: Real }) && (AudioWorklet.prototype.addModule = add);
  });
  await mic().click();
  await page.waitForFunction(() => window.made.length);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => (window.back(), window.made.map((c) => c.state))), ["closed"]);
  assert.deepEqual(errors, []);
});

test("Settings shows the disk space and removes the model", async () => {
  await go("settings/general");
  const row = page.locator("#voice .row");
  assert.match(await row.innerText(), /Uses \d+ MB of disk space/);
  await shot("settings");
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Remove" }).click();
  await row.getByRole("button", { name: "Download" }).waitFor();
  assert.ok(!fs.existsSync(path.join(home, "voice")));
  assert.deepEqual(errors, []);
});
