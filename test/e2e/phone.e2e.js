import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-phone-"));
const mock = await mockServer();
const shots = process.env.MUN_E2E_SHOTS;
const long = `echo ${"word ".repeat(300)}and the part at the end`;
const say = (text) => [{ text }];
mock.queue.anthropic = { shift: () => say("Okay.") };
const errors = [];
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));
let app;
let page;
let cdp;
let ada;
let spot;
let high;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await wait(300);
};
const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);
const state = () => call("GET", "/api/state");
const box = (sel) => page.locator(sel).first().boundingBox();
let now;
const size = async (width, height) => {
  now = [width, height];
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  await wait(100);
};
const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
const tap = async ([x, y]) => {
  await touch("touchStart", x, y);
  await touch("touchEnd");
};
// a picture takes the phone's screen away, and on Windows a wide scrollbar then moves the buttons
const snap = async (name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `phone-${name}.png`) });
  await size(...now);
};

async function until(fn) {
  for (const end = Date.now() + 15000; Date.now() < end; await wait(50)) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error("It never came.");
}

const sheet = () => page.frameLocator("#ask");
const button = (c) => sheet().locator(`[data-c="${c}"]`);
const pending = async (id) => (await state()).requests.some((r) => r.id === id);
async function wants(name, command = "echo hi", stay) {
  mock.queue.by[name] = [[{ tool: "run_command", input: { command, reason: "x" } }], say("Fine.")];
  await call("POST", "/api/chat", { to: name, text: "go" });
  const r = await until(async () => (await state()).requests.find((r) => r.agent === name));
  if (!stay) await go(`#/agent/${r.agentId}`);
  await page.locator("#ask").waitFor();
  return r.id;
}
async function deny() {
  await until(async () => {
    const { requests, agents } = await state();
    for (const r of requests) await call("POST", `/api/requests/${r.id}`, { choice: "deny" });
    return !requests.length && agents.every((a) => a.status === "idle");
  });
  await page.locator("#ask").waitFor({ state: "detached" });
}
const still = async (fn) => {
  await page.evaluate(() => {
    const now = performance.now();
    const day = Date.now();
    window.clock = Date.now;
    performance.now = () => now;
    Date.now = () => day;
  });
  await fn();
  await page.evaluate(() => {
    delete performance.now;
    Date.now = window.clock;
  });
};
const middle = async (c) => {
  const b = await button(c).boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await size(390, 844);
  high = await page.locator(".empty a.btn").evaluate((a) => {
    const text = document.createRange();
    text.selectNodeContents(a);
    const [b, t] = [a, text].map((x) => x.getBoundingClientRect());
    return (t.top + t.bottom - b.top - b.bottom) / 2;
  });
  ada = (await call("POST", "/api/agents", { keyId: "k1", name: "Ada", model: "claude-test" })).id;
  await call("POST", "/api/agents", { keyId: "k1", name: "Quarterlyreportswriterforthefinanceteam", model: "claude-test" });
  await call("POST", "/api/agents", { keyId: "k1", name: "Bo", model: "claude-test" });
  mock.queue.by.Ada = [[{ thinking: "Let me see. ".repeat(80) }, { tool: "write_file", input: { path: "a-file-with-a-really-long-name-that-does-not-fit.js", content: "const a = 1;\n".repeat(20) } }], say(`Done.\n\n| File | What | Lines |\n|---|---|---|\n| a.js | It has a long story to tell | 20 |\n\nhttps://example.com/${"long/".repeat(30)}`)];
  await call("POST", "/api/chat", { to: "Ada", text: "Write a file" });
  await until(async () => !mock.queue.by.Ada.length && (await state()).agents.every((a) => a.status === "idle"));
});

test.afterEach(async () => {
  await size(390, 844);
  await deny();
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("the words sit in the middle of a button that's a link", () => assert.ok(Math.abs(high) < 2, `${high} px off`));

test("no page scrolls sideways, and buttons are big enough for a finger", async () => {
  const pages = ["agents", `agent/${ada}`, `agent/${ada}/changes`, `agent/${ada}/log`, `agent/${ada}/replay`, "chat", "dashboard", "tasks", "rules", "projects", "keys", "local", "router", "plugins", "settings", "debate", "race", "scores"];
  for (const [w, h] of [[320, 568], [390, 844], [844, 390]]) {
    await size(w, h);
    for (const p of pages) {
      await go(`#/${p}`);
      const { over, small } = await page.evaluate(() => {
        const main = document.getElementById("main");
        const low = [...document.querySelectorAll("main .btn, .composer button, .side nav a")].filter((b) => b.getClientRects().length && b.getBoundingClientRect().height < 40);
        return { over: [document.documentElement, main].map((e) => e.scrollWidth - e.clientWidth), small: low.map((b) => b.outerHTML.slice(0, 80)) };
      });
      assert.deepEqual({ p, over, small }, { p, over: [0, 0], small: [] });
      if (w === 390) await snap(p.replace(ada, "ada").replace(/\//g, "-"));
    }
  }
  await size(390, 844);
});

test("opening a page keeps the keyboard closed, and Enter starts a new line", async () => {
  await go("#/agents");
  await go("#/chat");
  assert.notEqual(await page.evaluate(() => document.activeElement.localName), "textarea");
  const text = page.locator(".composer textarea");
  await text.focus();
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  assert.equal(await text.inputValue(), "one\ntwo");
  await text.fill("");
});

test("a keyboard that lies over the page moves the message box up with the last message", async () => {
  await go(`#/agent/${ada}`);
  const keys = (gone, top) => page.evaluate(([gone, top]) => {
    Object.defineProperty(visualViewport, "height", { configurable: true, get: () => document.documentElement.clientHeight - gone });
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, get: () => top });
    visualViewport.dispatchEvent(new Event("resize"));
  }, [gone, top]);
  await page.locator(".composer textarea").focus();
  await keys(336, 60);
  await wait(200);
  const form = await box(".composer form");
  const last = await page.locator("#feed > *").last().boundingBox();
  assert.ok(form.y > 60 && form.y + form.height <= 844 - 336 + 60, JSON.stringify(form));
  assert.ok(last.y + last.height <= form.y, JSON.stringify({ last, form }));
  await snap("keyboard");
  await page.evaluate(() => document.activeElement.blur());
  await keys(24, 0);
  await wait(200);
  const end = await box(".composer");
  assert.equal(Math.round(end.y + end.height), 844);
  await keys(0, 0);
});

test("the whole command comes before the buttons, and a tap answers", async () => {
  await size(320, 568);
  const id = await wants("Bo", long);
  assert.equal(await sheet().locator("dd.mono").first().evaluate((el) => el.firstChild.textContent.trim()), long);
  assert.ok((await button("deny").boundingBox()).y > 568);
  await button("once").scrollIntoViewIfNeeded();
  await snap("ask");
  await button("once").scrollIntoViewIfNeeded();
  await wait(700);
  await tap(await middle("once"));
  await until(async () => !(await pending(id)));
  await size(390, 844);
  await until(async () => (await state()).agents.every((a) => a.status === "idle"));
});

test("taps that land as an ask opens don't answer it", async () => {
  await wants("Bo");
  await wait(700);
  spot = await middle("once");
  await snap("ask-bo");
  await deny();
  for (const ms of [0, 150, 300, 420]) {
    const id = await wants("Bo", undefined, true);
    await wait(ms);
    await tap(spot);
    await wait(150);
    assert.ok(await pending(id), `${ms} ms`);
    await deny();
  }
});

test("a second tap doesn't allow the ask that slides in", async () => {
  const first = await wants("Bo");
  const next = await wants("Ada");
  await sheet().locator('[data-act="ask-later"]').click();
  await go("#/dashboard");
  await snap("waiting");
  await page.locator("#req-pill").click();
  await sheet().locator("h2", { hasText: "Bo wants" }).waitFor();
  await sheet().locator(".actions:not([inert])").waitFor();
  await tap(spot);
  await wait(80);
  await tap(spot);
  await wait(150);
  await tap(spot);
  await wait(300);
  assert.equal(await pending(first), false);
  assert.equal(await pending(next), true);
  await deny();
});

test("an ask answered somewhere else doesn't pull another one under the finger", async () => {
  const ids = {};
  for (const name of ["Cy", "Di", "Eve", "Flo"]) {
    await call("POST", "/api/agents", { keyId: "k1", name, model: "claude-test" });
    ids[name] = await wants(name, `echo ${name} ${"and more words ".repeat(12)}`);
  }
  await wait(700);
  await sheet().locator('[data-act="ask-all"]').click();
  const row = (name) => sheet().locator(`.ask-one[data-id="${ids[name]}"]`);
  await row("Flo").waitFor();
  await wait(700);
  const over = await page.evaluate(() => {
    const el = document.getElementById("ask").contentDocument.querySelector(".sheet");
    return [el.scrollWidth - el.clientWidth, el.scrollHeight > el.clientHeight];
  });
  assert.deepEqual(over, [0, true]);
  await snap("asks");
  const press = (sel) => sheet().locator(sel).evaluate((el) => el.click());
  await press('[data-act="ask-pick"]');
  await press('[data-c="once"]');
  await wait(300);
  assert.ok(await pending(ids.Flo));
  assert.equal(await sheet().locator("#ask-unread").isHidden(), false);
  await press('[data-act="ask-pick"]');
  await row("Eve").evaluate((el) => (el.closest(".sheet").scrollTop += el.getBoundingClientRect().top - 150));
  await wait(700);
  const label = await row("Eve").locator("label").boundingBox();
  const at = [label.x + 40, label.y + label.height / 2];
  await still(async () => {
    await call("POST", `/api/requests/${ids.Cy}`, { choice: "deny" });
    await row("Cy").waitFor({ state: "detached" });
    await tap(at);
  });
  assert.ok(Math.abs((await row("Eve").locator("label").boundingBox()).y - label.y) < 2);
  assert.equal(await sheet().locator(".ask-one input:checked").count(), 0);
  await wait(700);
  await tap(at);
  assert.equal(await row("Eve").locator("input").isChecked(), true);
  await deny();
});

test("a finger that was already down, or buttons that just moved, don't answer", async () => {
  await go(`#/agent/${(await state()).agents.find((a) => a.name === "Bo").id}`);
  await touch("touchStart", ...spot);
  let id = await wants("Bo", undefined, true);
  await wait(900);
  await touch("touchEnd");
  await wait(200);
  assert.ok(await pending(id));
  for (const [w, h] of [[844, 390], [390, 844], [390, 500], [390, 844]]) {
    await wait(700);
    await still(async () => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, mobile: true, deviceScaleFactor: 1 });
      await tap(await middle("always"));
    });
    await wait(200);
    assert.ok(await pending(id), `${w} by ${h}`);
  }
  await deny();
});

test("an answer that can't get out says so on the ask", async () => {
  const id = await wants("Bo");
  await sheet().locator(".actions:not([inert])").waitFor();
  await page.route("**/api/requests/*", (r) => r.abort());
  await tap(spot);
  await sheet().locator(".err", { hasText: "Couldn't reach mun" }).waitFor();
  await page.unroute("**/api/requests/*");
  await button("deny").scrollIntoViewIfNeeded();
  await wait(700);
  await tap(await middle("deny"));
  await until(async () => !(await pending(id)));
});

test("a button that just slid under the finger does nothing", async () => {
  await go("#/tasks");
  await call("POST", "/api/tasks", { title: "First" });
  await page.locator('[data-act="drop-task"]').waitFor();
  await wait(700);
  const b = await box('[data-act="drop-task"]');
  const at = [b.x + b.width / 2, b.y + b.height / 2];
  await still(async () => {
    await page.evaluate(() => document.querySelector("main .head").insertAdjacentHTML("afterend", "<div style='height:120px'></div>"));
    await tap([at[0], at[1] + 120]);
  });
  await wait(300);
  assert.equal((await state()).tasks.length, 1);
  await wait(400);
  await tap([at[0], at[1] + 120]);
  await until(async () => !(await state()).tasks.length);
});

const said = async (text) => (await state()).chat.filter((m) => m.from === "user" && m.text === text).length;
const lose = (url) => page.route(url, async (r) => (r.request().method() === "POST" ? (await r.fetch(), r.abort()) : r.continue()));
const send = async (text) => {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
};

test("a message whose answer got lost goes once", async () => {
  await go("#/chat");
  const text = page.locator(".composer textarea");
  await lose("**/api/chat");
  await send("first");
  await until(async () => (await text.inputValue()) === "first");
  await page.unroute("**/api/chat");
  await until(async () => (await text.inputValue()) === "");
  assert.equal(await said("first"), 1);
  await lose("**/api/chat");
  await send("second");
  await until(async () => (await text.inputValue()) === "second");
  await page.unroute("**/api/chat");
  await page.locator(".composer .send").click();
  await wait(2500);
  assert.equal(await said("second"), 1);
  assert.equal(await text.inputValue(), "");
  await send("same");
  await send("same");
  await until(async () => (await said("same")) === 2);
});

test("the page threw no errors", () => assert.deepEqual(errors, []));
