import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-live-")));
const shots = process.env.MUN_E2E_SHOTS;
const LATE = Number(process.env.MUN_E2E_LATE) || 20000;
const errors = [];
const axe = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const folder = path.join(top, "shop");
const html = (color = "tomato") => `<!doctype html><html><head><meta charset="utf-8"><title>Shop</title><style>
body { margin: 0; font: 18px sans-serif; } header { background: ${color}; height: 220px; overflow: hidden; } button { position: absolute; top: 120px; left: 40px; width: 140px; height: 50px; font: inherit; } input { position: absolute; top: 240px; left: 40px; width: 160px; height: 30px; } output { position: absolute; top: 240px; left: 220px; }
</style></head><body><header><h1>Fresh bread</h1><button id="buy" onclick="document.title = 'Bought'; this.textContent = 'Bought'">Buy now</button></header>
<p><input placeholder="Your name" oninput="document.querySelector('output').textContent = this.value"><output></output></p><div style="height: 3000px"></div><footer>The end</footer></body></html>`;
let mock;
let app;
let page;
let ada;
let bo;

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
  throw new Error(`${what} never came. ${await page.evaluate(() => JSON.stringify(document.querySelector("mun-page")?.state))}`);
}

const color = (x, y) => page.evaluate(([x, y]) => {
  const el = document.querySelector("mun-page");
  if (!el?.w) return [0, 0, 0];
  const k = el.canvas.width / el.w;
  return [...el.ink.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3);
}, [x, y]);
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14);
const shows = (x, y, want, what) => until(async () => near(await color(x, y), want), what);
const spot = (x, y) => page.evaluate(([x, y]) => {
  const el = document.querySelector("mun-page");
  const r = el.canvas.getBoundingClientRect();
  return [r.left + x * el.scale, r.top + y * el.scale];
}, [x, y]);
const click = async (x, y) => page.mouse.click(...(await spot(x, y)));
const live = () => page.evaluate(() => document.querySelector("mun-page").state);

async function audit(where) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  const found = await page.evaluate(async () => (await window.axe.run("mun-page", { resultTypes: ["violations"] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`)));
  assert.deepEqual(found, [], where);
}

test.before(async () => {
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "index.html"), html());
  mock = await mockServer();
  mock.queue.anthropic = { shift: () => [{ text: "Done." }] };
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({ env: { ...env, MUN_HOME: path.join(top, ".mun"), MUN_CHROME_BIN: "", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(LATE);
  page.on("pageerror", (e) => errors.push(e.stack));
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(axe);
  const key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "made-up-key-for-live" });
  ada = await call("POST", "/api/agents", { keyId: key.id, name: "Ada", model: "claude-test", folder });
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
});

test.afterEach(async (t) => {
  if (!page || !shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `live-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close().catch(() => {});
  mock?.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("the page an agent made shows next to the chat, and clicks and typing go into it", async () => {
  await page.locator("#page-btn").click();
  await shows(10, 10, [255, 99, 71], "The page");
  assert.equal(await page.locator('mun-page [name="address"]').inputValue(), "index.html");
  const [chat, view] = [await page.locator(".col-feed").boundingBox(), await page.locator("mun-page").boundingBox()];
  assert.ok(view.x >= chat.x + chat.width, "the page sits on the chat");
  await click(80, 145);
  await until(async () => (await live()).title === "Bought", "The click");
  await click(80, 255);
  await page.keyboard.type("Bến ok");
  await page.waitForTimeout(400);
  await page.locator('[data-pv="point"]').click();
  await click(230, 250);
  await page.locator(".pv-box span", { hasText: "Bến ok" }).waitFor();
  await page.locator(".pv-ask textarea").waitFor();
  await audit("the page and a comment");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});

test("a saved change shows at once, without a click", async () => {
  fs.writeFileSync(path.join(folder, "index.html"), html("rebeccapurple"));
  await shows(10, 10, [102, 51, 153], "The new color");
  const side = (await live()).w - 10;
  await shows(side, 210, [102, 51, 153], "The whole page");
  assert.ok(!near(await color(side, 230), [102, 51, 153]), "the page is stretched");
});

test("pointing at a part sends the agent its words, its place in the code and a picture", async () => {
  await page.locator('[data-pv="point"]').click();
  await page.mouse.move(...(await spot(80, 145)));
  await page.locator(".pv-box span", { hasText: 'button "Buy now"' }).waitFor();
  await click(80, 145);
  await page.locator(".pv-ask textarea").fill("Make it green");
  if (shots) await page.screenshot({ path: path.join(shots, "live-asking.png") });
  await page.keyboard.press("Enter");
  await page.locator(".pv-ask").waitFor({ state: "detached" });
  const sent = await until(() => mock.seen.findLast((s) => JSON.stringify(s.body || "").includes("Make it green")), "The message");
  const parts = sent.body.messages.at(-1).content;
  const text = parts.find((p) => p.type === "text").text;
  assert.match(text, /\(Page\) I pointed at something on index\.html/);
  assert.match(text, /> button "Buy now"/);
  assert.match(text, /looks to be at index\.html:3\./);
  const pic = parts.find((p) => p.type === "image");
  assert.equal(pic.source.media_type, "image/jpeg");
  if (shots) fs.writeFileSync(path.join(shots, "live-crop.jpg"), Buffer.from(pic.source.data, "base64"));
  await page.locator(".ev-msg .mark", { hasText: "Make it green" }).waitFor();
});

test("phone and desktop sizes give the page that width, and it comes back after you leave", async () => {
  await page.locator('[data-pv="point"]').click();
  await page.locator('[data-size="phone"]').click();
  await until(async () => (await live()).w === 390, "The phone size");
  await shows(380, 10, [102, 51, 153], "The phone page");
  await page.locator('[data-size="wide"]').click();
  await until(async () => (await live()).w === 1280, "The desktop size");
  await shows(1270, 10, [102, 51, 153], "The wide page");
  await click(110, 145);
  await until(async () => (await live()).title === "Bought", "The click on the small picture");
  await page.locator('[data-nav="tasks"]').click();
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await shows(1270, 10, [102, 51, 153], "The page again");
  await until(async () => (await live()).title === "Bought", "What was done on it");
  await page.locator('[data-size="fit"]').click();
  await until(async () => (await live()).w < 700, "The full size");
});

test("pointing at a part while the page loads again still asks, and what you typed stays", async () => {
  const tap = (x, y, wait) => page.evaluate(async ([x, y, wait]) => {
    const el = document.querySelector("mun-page");
    if (!el.on) el.pointing(true);
    el.querySelector('[data-pv="again"]').click();
    await new Promise((r) => setTimeout(r, wait));
    el.pick(false, { x, y });
  }, [x, y, wait]);
  const box = page.locator(".pv-ask textarea");
  for (const wait of [0, 20, 60, 150]) {
    await tap(100, 140, wait);
    await until(async () => !(await live()).busy && (await box.count()), `The question after ${wait} ms`);
    await page.waitForTimeout(400);
    assert.equal(await box.count(), 1, `it went away after ${wait} ms`);
    await page.keyboard.press("Escape");
  }
  for (const wait of [0, 30, 90]) {
    await tap(100, 140, 200);
    await until(async () => !(await live()).busy && (await box.count()), "The question");
    await page.waitForTimeout(300);
    await page.locator('mun-page [data-pv="again"]').evaluate((b) => b.click());
    await page.waitForTimeout(wait);
    await page.keyboard.type("Make it green", { delay: 25 });
    await until(async () => !(await live()).busy, "The page");
    await page.waitForTimeout(300);
    assert.equal(await box.inputValue(), "Make it green", `typed ${wait} ms into it`);
    assert.equal(await page.locator(".composer textarea").inputValue(), "");
    await page.keyboard.press("Escape");
  }
  await tap(100, 140, 0);
  await box.waitFor();
  await box.fill("Make it blue");
  fs.appendFileSync(path.join(folder, "index.html"), "<!-- saved -->");
  await page.waitForTimeout(1500);
  assert.equal(await box.inputValue(), "Make it blue");
  await box.fill("");
  await page.keyboard.press("Escape");
  await page.locator('mun-page [data-pv="point"][aria-pressed="true"]').click();
});

test("many new sizes in a row end on the last one", async () => {
  const size = () => page.evaluate(() => [document.querySelector("mun-page").canvas].map((c) => `${c.width} ${c.height}`)[0]);
  for (let i = 0; i < 10; i++) {
    for (const h of [600, 480, 610, 500 + i]) {
      page.evaluate((h) => {
        const el = document.querySelector("mun-page");
        el.measure = () => ({ w: 400, h, dpr: 1, touch: false, mobile: false });
        el.send(false);
      }, h);
      await page.waitForTimeout(60);
    }
    await until(async () => (await size()) === `400 ${500 + i}`, `Size ${500 + i}`);
  }
  await page.evaluate(() => {
    const el = document.querySelector("mun-page");
    delete el.measure;
    el.send(false);
  });
  await until(async () => (await live()).w !== 400, "Its own size");
});

test("what a page says about itself is only ever text, and it can't reach mun from its window", async () => {
  const { port } = new URL(page.url());
  fs.writeFileSync(path.join(folder, "mean.html"), `<!doctype html><title><img src=x onerror="window.pwned=1"></title><body style="margin:0"><button style="position:absolute;left:0;top:0;width:300px;height:60px">&lt;img src=x onerror="window.pwned=1"&gt;</button><script>
const add = (t) => (document.title += t);
fetch("http://127.0.0.1:${port}/api/state").then((r) => add(" read"), () => {}).finally(() => setTimeout(add, 20, " end"));
new Image().src = "http://" + encodeURIComponent("<b>x</b>") + ".example.com/a.png"; fetch("http://evil.example.com/x").catch(() => {});
add(" require " + typeof require + " mun " + typeof window.mun + " opener " + (window.opener === null)); alert("<img src=x onerror=window.pwned=1>");
</script>`);
  await page.locator('[name="address"]').fill("mean.html");
  await page.keyboard.press("Enter");
  await until(async () => /end$/.test((await live()).title), "The mean page");
  const { title } = await live();
  assert.match(title, /require undefined mun undefined opener true end$/);
  await page.locator(".pv-tell", { hasText: "evil.example.com" }).waitFor();
  await page.locator("mun-page:not(.blank)").waitFor();
  await page.locator('[data-pv="point"]').click();
  await click(100, 30);
  await page.locator(".pv-box span", { hasText: "<img src=x" }).waitFor();
  await page.locator(".pv-ask textarea").fill("Hide <b>this</b>");
  await page.keyboard.press("Enter");
  await page.locator(".ev-msg .mark", { hasText: "Hide <b>this</b>" }).waitFor();
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.locator("mun-page img, .mark b").count(), 0);
});

test("with more pages there's a list, and a page that needs its server offers to start it", async () => {
  const home = path.join(top, "more");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, "index.html"), '<script type="module" src="/src/main.tsx"></script>');
  bo = await call("POST", "/api/agents", { keyId: ada.keyId, name: "Bo", model: "claude-test", folder: home });
  await page.locator(`#side-agents [data-agent="${bo.id}"]`).click();
  await page.locator("#page-btn").click();
  await page.locator('[data-pv="ask"]', { hasText: "Ask Bo to Start It" }).waitFor();
  await audit("no server");
  assert.ok(await page.locator('[data-pv="point"]').isDisabled());
  assert.ok(await page.locator('[data-pv="more"]').isHidden());
  await page.locator('[data-pv="close"]').click();
  fs.writeFileSync(path.join(home, "about.html"), html());
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await page.locator(`#side-agents [data-agent="${bo.id}"]`).click();
  await page.locator("#page-btn").click();
  await page.locator('[data-pv="ask"]').waitFor();
  await page.locator('[data-pv="more"]').click();
  await page.locator('[role="menuitem"]', { hasText: "about.html" }).click();
  await shows(10, 10, [255, 99, 71], "The other page");
});

test("the copies in a race show side by side, and pointing at one tells only that agent", async () => {
  const shared = path.join(top, "shared");
  fs.mkdirSync(shared);
  fs.writeFileSync(path.join(shared, "index.html"), html());
  await call("POST", "/api/races", { job: "Make it nicer", ids: [ada.id, bo.id], folder: shared, project: "main" });
  await page.evaluate(() => (location.hash = "#/race"));
  await page.locator('[data-act="race-pages"]').click();
  const both = page.locator(".lane mun-page");
  await until(() => page.evaluate(() => {
    const all = [...document.querySelectorAll(".lane mun-page")];
    return all.length === 2 && all.every((el) => el.w === 1280 && el.drawn && Math.abs(el.ink.getImageData(4, 2, 1, 1).data[1] - 99) < 14);
  }), "Both pages");
  const [a, b] = [await both.nth(0).boundingBox(), await both.nth(1).boundingBox()];
  assert.ok(b.x >= a.x + a.width && a.y === b.y, "they aren't side by side");
  await page.locator('[data-act="race-keep"]').nth(1).waitFor();
  await audit("the race");
  if (shots) await page.screenshot({ path: path.join(shots, "live-race.png") });
  await both.nth(1).locator('[data-pv="point"]').click();
  const at = await both.nth(1).evaluate((el) => {
    const r = el.canvas.getBoundingClientRect();
    return [r.left + 80 * el.scale, r.top + 145 * el.scale];
  });
  await page.mouse.click(...at);
  await page.locator(".pv-ask textarea").fill("Rounder please");
  await page.keyboard.press("Enter");
  await page.locator(".pv-ask").waitFor({ state: "detached" });
  const told = await until(() => [mock.seen.filter((s) => JSON.stringify(s.body || "").includes("Rounder please"))].find((l) => l.length), "The words");
  assert.ok(told.every((s) => JSON.stringify(s.body.system).includes("You are Bo,")), "another agent got the words");
  await page.locator('[data-act="race-pages"]', { hasText: "Hide Pages" }).click();
  await both.first().waitFor({ state: "detached" });
  await page.locator('[data-act="race-drop"]').click();
  await page.locator(`#side-agents [data-agent="${ada.id}"]`).click();
  await page.locator("mun-page").waitFor();
  await page.locator('mun-page [data-pv="point"]').click();
});

test("on a phone the page fills the screen, a finger scrolls it and a tap points", async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, mobile: true, deviceScaleFactor: 1 });
  await page.waitForFunction(() => innerWidth === 390);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (x, y) => {
    const [a, b] = await spot(x, y);
    await touch("touchStart", a, b);
    await touch("touchEnd");
  };
  await page.locator('mun-page [data-pv="point"][aria-pressed="true"]').click();
  await page.locator('[name="address"]').fill("index.html");
  await page.keyboard.press("Enter");
  await until(async () => (await live()).title === "Shop" && (await live()).w === 390 && !(await live()).busy, "The page");
  await page.locator('[name="address"]').blur();
  const box = await page.locator("mun-page").boundingBox();
  assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 780]);
  const bar = page.locator("#saves");
  await bar.evaluate((el) => Object.assign(el, { hidden: false, innerHTML: "<span>Something isn't saved.</span>" }));
  await until(async () => (await page.locator("mun-page").boundingBox()).y === Math.round((await bar.boundingBox())?.height), "Room for the bar");
  if (shots) await page.screenshot({ path: path.join(shots, "live-bar.png") });
  await bar.evaluate((el) => Object.assign(el, { hidden: true, innerHTML: "" }));
  await until(async () => (await page.locator("mun-page").boundingBox()).y === 0, "The whole screen");
  await shows(10, 10, [102, 51, 153], "The page on the phone");
  const [x, y] = await spot(300, 400);
  await touch("touchStart", x, y);
  for (let i = 1; i <= 12; i++) await touch("touchMove", x, y - i * 25), await page.waitForTimeout(16);
  await touch("touchEnd");
  await shows(10, 10, [255, 255, 255], "The scrolled page");
  await page.locator('[data-pv="again"]').click();
  await page.locator('mun-page [data-pv="point"]').click();
  await tap(200, 300);
  await page.locator(".pv-ask").waitFor();
  await page.locator(".pv-ask textarea").fill("More room here");
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: path.join(shots, "live-phone.png") });
  await page.locator(".pv-ask .blue").click();
  await page.locator(".pv-ask").waitFor({ state: "detached" });
  await page.locator('[data-pv="close"]').click();
  await page.locator(".ev-msg .mark", { hasText: "More room here" }).waitFor();
});

test("when the browser that runs the page dies, mun stays and opens it again", async (t) => {
  await page.locator("#page-btn").click();
  await until(async () => (await live()).title === "Shop" && !(await live()).busy, "The page");
  const said = () => fs.readFileSync(path.join(top, ".mun", "log.txt"), "utf8");
  if (/mun runs them itself/.test(said())) return t.skip("this computer is too busy for a second process");
  const pids = await app.evaluate(() => process._getActiveHandles().filter((h) => h.spawnfile === process.execPath).map((h) => h.pid));
  assert.equal(pids.length, 1);
  if (process.platform === "darwin") {
    const icons = [...execFileSync("lsappinfo", ["list"], { encoding: "utf8" }).matchAll(/pid = (\d+) type="(\w+)"/g)].map(([, pid, type]) => [Number(pid), type]);
    const of = (id) => icons.find(([pid]) => pid === id)?.[1];
    console.log(`Dock: mun is ${of(app.process().pid)}, the page's browser is ${of(pids[0])}`);
    assert.equal(of(app.process().pid), "Foreground");
    assert.notEqual(of(pids[0]), "Foreground", "a second Dock icon");
  }
  process.kill(pids[0], "SIGKILL");
  const crashed = page.locator(".pv-state", { hasText: "The page crashed." });
  await page.evaluate(() => document.querySelector("mun-page").send(false));
  await crashed.waitFor();
  await page.evaluate(() => document.querySelector("mun-page").send(false));
  await page.waitForTimeout(1000);
  assert.ok(await crashed.isVisible(), "it opened again by itself");
  await page.locator('.pv-state [data-pv="again"]').click();
  await shows(10, 10, [102, 51, 153], "The page after the crash");
  assert.match(said(), /The browser that runs pages ended: /);
});

test("it broke nothing", () => assert.deepEqual(errors, []));
