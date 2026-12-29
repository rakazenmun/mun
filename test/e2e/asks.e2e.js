import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";

const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-asks-"));
const shots = process.env.MUN_E2E_SHOTS;
const names = ["Ada", "Bo", "Cy", "Di", "Eve", "Flo", "Gus"];
const errors = [];
let app;
let page;

const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const token = document.querySelector('meta[name="mun-token"]').content;
  const res = await fetch(url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);

const ask = () => page.frameLocator("#ask");
const waiting = async () => (await api("GET", "/api/state")).requests;
const tell = (to) => api("POST", "/api/chat", { to, text: "run a command", project: "main" });
const row = (name) => ask().locator(".ask-one", { hasText: name });
const live = () => ask().locator(".actions:not([inert])").waitFor();

async function until(check) {
  for (let i = 0; i < 200; i++) {
    const out = await check();
    if (out) return out;
    await page.waitForTimeout(50);
  }
  throw new Error("timed out");
}

async function open(...who) {
  const { id } = (await api("GET", "/api/state")).agents.find((a) => a.name === who[0]);
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), id);
  await page.waitForTimeout(200);
  for (const n of who) {
    await until(async () => (await api("GET", "/api/state")).agents.find((a) => a.name === n).status === "idle");
    const had = (await waiting()).length;
    await tell(n);
    await until(async () => (await waiting()).length > had);
  }
  await live();
}

async function snap(name) {
  const bad = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.waitForTimeout(150);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) });
    }
    bad.push(...(await page.locator("#ask").evaluate(async (f, axe) => {
      f.contentWindow.eval(axe);
      return (await f.contentWindow.axe.run()).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`));
    }, axe)));
  }
  assert.deepEqual(bad, [], name);
}

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  await page.locator('form.quick[data-form="try"] select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  for (const name of names) await api("POST", "/api/agents", { keyId: "test", name, model: "mun-test" });
  await page.reload();
});

test.afterEach(async () => {
  for (const r of await waiting()) await api("POST", `/api/requests/${r.id}`, { choice: "deny" });
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("you can change a command before you allow it, and only that runs", async () => {
  await open("Ada");
  assert.equal(await ask().locator('[data-act="ask-all"]').isVisible(), false);
  await ask().locator('[data-act="ask-change"]').click();
  const box = ask().getByRole("textbox", { name: "Command" });
  assert.equal(await box.inputValue(), "echo hello from mun");
  await snap("change");
  await box.fill("   ");
  await ask().locator('[data-c="once"]').click();
  await ask().locator(".err", { hasText: "Write a command first." }).waitFor();
  await box.fill("echo a\u202eb");
  await ask().locator('[data-c="once"]').click();
  await ask().locator(".err", { hasText: "hidden characters" }).waitFor();
  assert.equal((await waiting()).length, 1);
  await box.fill("echo changed by you");
  await box.press("Enter");
  await box.press("Backspace");
  await ask().locator('[data-c="always"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  const { rules } = await until(async () => {
    const all = await api("GET", "/api/rules");
    return all.allowed && { rules: Object.values(all.allowed).flat() };
  });
  assert.deepEqual(rules.map((r) => r.target), ["echo changed by you"]);
  const a = (await api("GET", "/api/state")).agents.find((x) => x.name === "Ada");
  const step = await until(async () => (await api("GET", `/api/agents/${a.id}`)).events.find((e) => e.type === "tool" && e.status === "done"));
  assert.equal(step.label, "echo changed by you");
  assert.match(step.output, /The user changed your command, so this ran instead: echo changed by you\]\nexit code 0\nchanged by you/);
  await page.evaluate((id) => (location.hash = `#/agent/${id}/log`), a.id);
  const line = page.locator("#log .logrow.k-ask").first();
  await line.locator("summary").click();
  assert.match(await line.locator("pre").textContent(), /^You changed it from: echo hello from mun/);
});

test("several asks are listed whole, and only the picked ones are answered", async () => {
  await open("Ada", "Bo", "Cy");
  await ask().locator('[data-act="ask-all"]', { hasText: "See all 3 waiting" }).click();
  await live();
  assert.equal(await ask().locator("h2").textContent(), "3 asks are waiting");
  assert.equal(await ask().locator(".ask-one dd.mono", { hasText: "echo hello from mun" }).count(), 3);
  for (const c of ["once", "deny"]) assert.equal(await ask().locator(`[data-c="${c}"]`).isDisabled(), true);
  assert.equal(await ask().locator('[data-c="always"]').count(), 0);
  await row("Ada").locator("input").check();
  await row("Cy").locator("input").check();
  await snap("several");
  await ask().getByLabel("If you deny, say why").fill("not now");
  await ask().locator('[data-c="deny"]', { hasText: "Deny 2" }).click();
  await until(async () => (await waiting()).length === 1);
  assert.equal((await waiting())[0].agent, "Bo");
  assert.equal(await ask().locator("h2").textContent(), "1 ask is waiting");
  await live();
  await row("Bo").locator("input").check();
  await ask().locator('[data-c="once"]', { hasText: "Allow 1 Once" }).click();
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.equal((await waiting()).length, 0);
});

test("one that comes in while the list is open isn't picked, and nothing below the fold is allowed unread", async () => {
  await open("Ada", "Bo", "Cy", "Di", "Eve", "Flo");
  await ask().locator('[data-act="ask-all"]').click();
  await live();
  await ask().locator('[data-act="ask-pick"]').click();
  await tell("Gus");
  await row("Gus").waitFor();
  assert.equal(await row("Gus").locator("input").isChecked(), false);
  await live();
  await ask().locator('[data-c="once"]', { hasText: "Allow 6 Once" }).click();
  await ask().locator("#ask-unread:not([hidden])").waitFor();
  assert.equal((await waiting()).length, 7);
  await ask().locator(".ask-list").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForTimeout(100);
  await ask().locator('[data-c="once"]').click();
  await until(async () => (await waiting()).length === 1);
  assert.equal((await waiting())[0].agent, "Gus");
  await live();
  await ask().locator('[data-act="ask-back"]').click();
  await ask().locator("h2", { hasText: "Gus wants to run a command" }).waitFor();
  await live();
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("the click that brings mun to the front can't answer an ask", async () => {
  await open("Ada");
  await page.evaluate(() => {
    const doc = document.getElementById("ask").contentDocument;
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
    setTimeout(() => {
      document.hasFocus = () => true;
      const b = doc.querySelector('[data-c="once"]').getBoundingClientRect();
      window.spot = [b.x + b.width / 2, b.y + b.height / 2];
      window.dispatchEvent(new Event("focus"));
      window.back = true;
    }, 50);
  });
  await page.waitForFunction(() => window.back);
  const [x, y] = await page.evaluate(() => window.spot);
  await page.mouse.click(x, y);
  await page.waitForTimeout(100);
  assert.equal((await waiting()).length, 1);
  await live();
  await page.mouse.click(x, y);
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("an ask from another agent waits in the sidebar, and Esc puts one off", async () => {
  const [ada, bo] = (await api("GET", "/api/state")).agents;
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), ada.id);
  await page.locator("main h1", { hasText: "Ada" }).waitFor();
  await tell("Bo");
  await page.locator("#toast", { hasText: "Bo wants to run a command" }).waitFor();
  await page.locator("#req-pill", { hasText: "1 request waiting" }).waitFor();
  assert.equal(await page.locator("#ask").count(), 0);
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), bo.id);
  await live();
  await page.keyboard.press("Escape");
  await page.locator("#ask").waitFor({ state: "detached" });
  await page.keyboard.press("ControlOrMeta+n");
  await page.locator('#sheet [name="task"]').waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#ask").count(), 0);
  await page.locator("#req-pill").click();
  await live();
  await page.keyboard.press("ControlOrMeta+n");
  await page.locator('#sheet [name="task"]').waitFor();
  await page.keyboard.type("for the new one");
  assert.equal(await page.locator('#sheet [name="task"]').inputValue(), "for the new one");
  await page.keyboard.press("Escape");
  await ask().locator("h2", { hasText: "Bo wants to run a command" }).waitFor();
  await live();
  assert.equal((await waiting()).length, 1);
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("Ctrl+Enter while you type only brings you to the ask", async () => {
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), (await api("GET", "/api/state")).agents[0].id);
  await page.locator(".composer textarea").pressSequentially("half a thought");
  await open("Ada");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.waitForTimeout(100);
  assert.equal((await waiting()).length, 1);
  await live();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.equal(await page.locator(".composer textarea").inputValue(), "half a thought");
  await page.locator(".composer textarea").fill("");
  await open("Ada");
  await page.locator(".composer textarea").evaluate((el) => {
    document.body.inert = false;
    el.focus();
  });
  await live();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("a click from the page behind into the ask still answers it", async () => {
  await page.evaluate((id) => (location.hash = `#/agent/${id}`), (await api("GET", "/api/state")).agents[0].id);
  const box = page.locator(".composer textarea");
  await box.pressSequentially("half a thought");
  await open("Ada");
  assert.equal(await page.evaluate(() => document.activeElement.localName), "textarea");
  await ask().locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
