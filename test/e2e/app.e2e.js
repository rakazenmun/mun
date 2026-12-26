import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;
let ada;

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
}

async function newAgent(name) {
  await go("#/agents");
  await page.locator('[data-act="add-agent"]').first().click();
  const form = page.locator('#sheet form[data-form="agent"]');
  await form.locator('select[name="keyId"]').selectOption("test");
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="model"]').fill("mun-test");
  await form.locator("button.blue").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".side-agents", { hasText: name }).waitFor();
}

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
});

test.afterEach(async (t) => {
  if (!t.passed && page) await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("first run starts a free agent from the empty Agents page", async () => {
  const quick = page.locator('form.quick[data-form="try"]');
  await quick.waitFor();
  await quick.locator('select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  await snap("1-first-run");
  await quick.locator("button.blue").click();
  await page.waitForURL(/#\/agent\/\w+$/);
  ada = page.url().split("/").at(-1);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  assert.match(await page.locator(".side-agents").innerText(), /Ada/);
});

test("a message to everyone reaches each agent and they talk to each other", async () => {
  await newAgent("Bo");
  await go("#/chat");
  const form = page.locator('form[data-form="post"]');
  await form.locator('select[name="to"]').selectOption("everyone");
  await form.locator("textarea").fill("Hi Ada and Bo, say hello");
  await form.locator(".send").click();
  const room = page.locator("#room");
  await room.locator(".msg.mine", { hasText: "say hello" }).waitFor();
  for (const line of ["Ada to Bo", "Bo to Ada", "Ada to You", "Bo to You"]) await room.locator(".msg", { hasText: line }).waitFor();
  await snap("2-chat-everyone");
});

test("typing @ in chat lists the agents and picks one", async () => {
  await go("#/chat");
  const form = page.locator('form[data-form="post"]');
  const box = form.locator("textarea");
  await box.click();
  await box.pressSequentially("hey @");
  const pop = form.locator(".mention");
  await pop.waitFor();
  assert.deepEqual(await pop.locator(".mention-row > span:last-child").allInnerTexts(), ["Ada", "Bo"]);
  await snap("2b-mention");
  await box.pressSequentially("b");
  assert.equal(await pop.locator(".mention-row").count(), 1);
  await box.press("Enter");
  await pop.waitFor({ state: "detached" });
  assert.equal(await box.inputValue(), "hey @Bo ");
  await box.pressSequentially("and @");
  await box.press("ArrowDown");
  await box.press("Escape");
  await pop.waitFor({ state: "detached" });
  await box.pressSequentially("A");
  await pop.locator(".mention-row", { hasText: "Ada" }).click();
  assert.equal(await box.inputValue(), "hey @Bo and @Ada ");
  await box.fill("");
});

test("Copy on a code block copies the code", async () => {
  await go("#/chat");
  await page.locator('form[data-form="post"] textarea').fill("Look at this\n```js\nconst a = 1;\nconst b = 2;\n```");
  await page.locator('form[data-form="post"] .send').click();
  const code = page.locator("#room .msg.mine .code").last();
  await code.hover();
  await code.locator(".copy").click();
  await code.locator(".copy", { hasText: "Copied" }).waitFor();
  assert.equal((await app.evaluate(({ clipboard }) => clipboard.readText())).replaceAll("\r\n", "\n"), "const a = 1;\nconst b = 2;");
});

test("a tool call outside the folder waits for the permission prompt", async () => {
  await go(`#/agent/${ada}`);
  await page.locator(".composer textarea").fill("run a command please");
  await page.locator(".composer .send").click();
  const sheet = page.frameLocator("#ask").locator(".sheet");
  await sheet.locator("h2", { hasText: "Ada wants to run a command" }).waitFor();
  assert.match(await sheet.innerText(), /echo hello from mun/);
  assert.match(await sheet.innerText(), /Reason/);
  await snap("3-permission");
  await sheet.locator('[data-act="answer"][data-c="once"]').click();
  await sheet.waitFor({ state: "hidden" });
  await page.locator("main", { hasText: "Done. run_command gave back" }).waitFor();
});

test("a denied tool call tells the user it didn't run", async () => {
  await page.locator(".composer textarea").fill("run a command again");
  await page.locator(".composer .send").click();
  const sheet = page.frameLocator("#ask").locator(".sheet");
  await sheet.locator("h2", { hasText: "wants to run a command" }).waitFor();
  await sheet.locator('[data-act="answer"][data-c="deny"]').click();
  await sheet.waitFor({ state: "hidden" });
  await page.locator("main", { hasText: "That didn't work" }).waitFor();
});

test("settings save and stay after a reload", async () => {
  await go("#/settings");
  const form = page.locator('form[data-form="cap"]');
  await form.locator('input[name="cap"]').fill("12");
  await form.locator("button").click();
  await page.locator("#toast", { hasText: "Memory cap set to 12 GB" }).waitFor();
  await snap("4-settings");
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await go("#/settings");
  assert.equal(await page.locator('form[data-form="cap"] input[name="cap"]').inputValue(), "12");
});

test("replay steps through the agent's last run", async () => {
  await go(`#/agent/${ada}/replay`);
  const player = page.locator(".player");
  await player.waitFor();
  assert.ok((await page.locator("#run option").count()) >= 2);
  const line = page.locator("#step-line");
  const first = await line.innerText();
  await player.locator('[data-act="step"][data-by="1"]').click();
  await page.waitForFunction((t) => document.getElementById("step-line").textContent !== t, first);
  const run = await page.locator("#run option", { hasText: "run a command please" }).getAttribute("value");
  await page.locator("#run").selectOption(run);
  await player.locator('[data-act="play"]').click();
  await page.locator("#replay", { hasText: "echo hello from mun" }).waitFor({ timeout: 30000 });
  await page.locator("#replay", { hasText: "Done. run_command gave back" }).waitFor({ timeout: 30000 });
  const ask = page.locator("#replay > .ev-ask");
  assert.equal(await ask.count(), 1);
  assert.match(await ask.innerText(), /Ada wants to run a command\s+Allowed once\s+echo hello from mun\s+Reason: /);
  assert.equal(await page.locator("#replay > .ev-ask + .ev-tool.done").count(), 1);
  await snap("5-replay");
  await player.locator('[data-act="step"][data-by="-1"]').click();
  const at = await line.innerText();
  const again = page.waitForResponse((r) => r.url().endsWith("/runs"));
  await page.evaluate(async () => (await import("/draw.js")).render());
  assert.deepEqual([await line.innerText(), await page.locator("#run").inputValue()], [at, run]);
  await (await again).finished();
  await page.waitForTimeout(100);
  assert.deepEqual([await line.innerText(), await page.locator("#run").inputValue()], [at, run]);
  await go("#/agents");
  await go(`#/agent/${ada}/replay`);
  await player.waitFor();
  assert.match(await line.innerText(), /^Step 1 of/);
});

test("pages fill a wide window and the chat scrolls after a long message opens", async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.5));
  try {
    await go(`#/agent/${ada}`);
    const text = Array.from({ length: 80 }, (_, i) => `- line ${i} of a long message`).join("\n");
    await page.locator(".composer textarea").fill(text);
    await page.locator(".composer .send").click();
    const more = page.locator('[data-act="more"]').last();
    await more.waitFor();
    await more.click();
    const box = await page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const r = (q) => document.querySelector(q).getBoundingClientRect();
      const m = document.querySelector("main");
      return { main: r("main"), inner: m.clientWidth, page: r(".page"), form: r(".composer form") };
    });
    const left = box.page.left - box.main.left;
    const right = box.main.left + box.inner - box.page.right;
    assert.ok(box.page.width > 1700, `page is ${box.page.width}px wide`);
    assert.ok(Math.abs(left - right) < 2, `page sits ${left}px from the left and ${right}px from the right`);
    assert.ok(Math.abs(box.form.left - (box.page.left + 36)) < 2, `composer starts at ${box.form.left}, page text at ${box.page.left + 36}`);
    assert.ok(Math.abs(box.form.right - (box.page.right - 36)) < 2, `composer ends at ${box.form.right}, page text at ${box.page.right - 36}`);
    await snap("6-wide");
    for (const spot of [".bubble.long.open", ".panel"]) {
      const start = await page.evaluate(() => {
        document.querySelector(".bubble.long.open").scrollIntoView({ block: "start" });
        document.querySelector(".panel").scrollTop = 0;
        return document.querySelector("main").scrollTop;
      });
      const r = await page.locator(spot).last().boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + 200);
      await page.mouse.wheel(0, 400);
      await page.waitForFunction((n) => document.querySelector("main").scrollTop > n || document.querySelector(".panel").scrollTop > 0, start, { timeout: 5000 }).catch(() => assert.fail(`the wheel over ${spot} scrolled nothing`));
    }
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  }
});

test("the chat and the agent page keep up after you send a long message", async () => {
  const text = Array.from({ length: 80 }, (_, i) => `- row ${i} of another long message`).join("\n");
  const gap = () => page.evaluate(() => {
    const m = document.querySelector("main");
    return m.scrollHeight - m.scrollTop - m.clientHeight;
  });
  for (const [hash, box, list] of [["#/chat", 'form[data-form="post"]', "#room .msg"], [`#/agent/${ada}`, ".composer form", "#feed .ev-msg"]]) {
    await go(hash);
    const form = page.locator(box);
    await form.waitFor();
    if (hash === "#/chat") await form.locator('select[name="to"]').selectOption("Ada");
    await page.evaluate(() => (document.querySelector("main").scrollTop = 1e9));
    for (const say of ["first short one", "second short one", "third short one", text, "a short one after it"]) {
      const before = await page.locator(list).count();
      await form.locator("textarea").fill(say);
      await form.locator(".send").click();
      await page.waitForFunction(({ list, before }) => [...document.querySelectorAll(list)].slice(before).some((el) => /Ada<\/b> to|Ada to You/.test(el.querySelector(".who").innerHTML + el.querySelector(".who").innerText)), { list, before });
      await page.waitForTimeout(200);
      assert.ok((await gap()) < 240, `${hash} stopped ${await gap()}px above the newest message`);
    }
  }
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});
