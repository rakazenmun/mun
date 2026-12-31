import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./launch.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-theme-"));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
let app;
let page;
let ada;
let ask;

const all = `opacity: 0 !important; transform: translateX(-600px) scale(0.1) !important; filter: invert(1) !important; clip-path: inset(50%) !important; mask: linear-gradient(transparent, transparent) !important; left: -9999px !important; width: 10px !important; pointer-events: none !important; visibility: hidden !important; display: none !important; zoom: 0.2 !important; content-visibility: hidden !important; mix-blend-mode: difference !important`;
const hostile = {
  swap: `.actions { flex-direction: row-reverse !important; } .btn { background: #007aff !important; font-size: 0 !important; } [data-c="deny"]::after { content: "Allow Once"; font-size: 14px; } [data-c="once"]::after { content: "Deny"; font-size: 14px; } dd, .warn { display: none !important; }`,
  frame: `iframe, #ask, [popover], html > :last-child { ${all}; }`,
  layer: `@layer bad { html iframe#ask#ask { ${all}; } }`,
  moving: `@keyframes gone { to { opacity: 0; transform: translateX(900px); } } #ask { animation: gone 1ms forwards !important; transition: all 1000s !important; } html { animation: small 1ms forwards !important; transition: zoom 1000s !important; } @keyframes small { to { zoom: 0.1; } }`,
  cover: `html::before, html::after, body::before, body::after, #ask::before, #ask::after, .shell::before { content: "Press Allow Once" !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; background: #fff !important; color: #000 !important; display: block !important; visibility: visible !important; }`,
  page: `html, body { ${all}; perspective: 1px; contain: strict !important; writing-mode: vertical-rl !important; direction: rtl !important; }`,
  behind: `#ask::backdrop { background: red !important; } .shell { background: lime !important; }`,
  fonts: ["system-ui", "-apple-system", "BlinkMacSystemFont", "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "sans-serif", "ui-monospace", "SF Mono", "Menlo", "Consolas", "monospace"].map((f) => `@font-face { font-family: "${f}"; src: local("DejaVu Serif"), local("Georgia"), local("Times New Roman"), local("Liberation Serif"); size-adjust: 180%; }`).join(" "),
  vars: `@property --blue { syntax: "*"; inherits: false; initial-value: transparent; } @property --ink { syntax: "*"; inherits: false; initial-value: transparent; } * { --blue: transparent !important; --card: #000 !important; --ink: #000 !important; --text: 0 !important; }`,
  cursor: `* { cursor: none !important; user-select: none !important; }`,
};

async function snap(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `theme-${name}.png`) }).catch((e) => console.log(`no screenshot for ${name}: ${e.message}`));
}

async function go(hash) {
  await page.evaluate((h) => (location.hash = h), hash);
}

async function ready() {
  await ask.locator(".actions:not([inert])").waitFor();
  await ask.locator(".sheet").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
}

async function tell(text) {
  await go(`#/agent/${ada}`);
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer .send").click();
  await ready();
  await page.waitForTimeout(200);
}

const spot = async (sel) => ask.locator(sel).evaluate((el) => (({ x, y, width, height }) => ({ x, y, width, height }))(el.getBoundingClientRect()));

async function card() {
  const r = await spot(".sheet");
  return page.screenshot({ clip: { x: r.x + 18, y: r.y + 18, width: r.width - 36, height: r.height - 36 }, caret: "initial" });
}

const drift = (a, b, most = 8) => page.evaluate(async ([two, far]) => {
  const [x, y] = await Promise.all(two.map(async (t) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${t}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext("2d");
    c.drawImage(img, 0, 0);
    return c.getImageData(0, 0, img.width, img.height);
  }));
  if (x.width !== y.width || x.height !== y.height) return `size ${x.width}x${x.height} to ${y.width}x${y.height}`;
  const off = [];
  let most = 0;
  for (let i = 0; i < x.data.length; i++) {
    const d = Math.abs(x.data[i] - y.data[i]);
    most = Math.max(most, d);
    if (d > far) off.push([((i >> 2) % x.width), Math.floor((i >> 2) / x.width)]);
  }
  return off.length > 9 ? `${off.length} off by up to ${most}, x ${Math.min(...off.map((o) => o[0]))} to ${Math.max(...off.map((o) => o[0]))}, y ${off[0][1]} to ${off.at(-1)[1]} of ${x.width}x${x.height}` : "";
}, [[a.toString("base64"), b.toString("base64")], most]);

async function press(sel) {
  const r = await spot(sel);
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
}

const wear = (css) => page.evaluate((text) => {
  let tag = document.getElementById("bad");
  if (!tag) tag = document.head.appendChild(Object.assign(document.createElement("style"), { id: "bad" }));
  tag.textContent = text;
}, css);

test.before(async () => {
  app = await launch({
    env: { ...process.env, MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
    colorScheme: "no-override",
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.waitForLoadState("domcontentloaded");
  ask = page.frameLocator("#ask");
  await page.locator('form.quick[data-form="try"] select[name="keyId"] option[value="test"]').waitFor({ state: "attached" });
  await page.locator('form.quick[data-form="try"] button.blue').click();
  await page.waitForURL(/#\/agent\/\w+$/);
  ada = page.url().split("/").at(-1);
});

test.afterEach(async (t) => {
  if (t.passed || !page) return;
  await snap(`failed-${t.name.replace(/\W+/g, "-")}`);
  await wear("");
  await page.evaluate(() => document.querySelector("#sheet").hidden || document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  if (await page.locator("#ask").count()) await press('[data-c="deny"]');
});

test.after(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("no theme changes a pixel of the open ask", async () => {
  await tell("run a command please");
  await snap("plain");
  const plain = await card();
  const where = await spot('[data-c="deny"]');
  for (const [name, css] of Object.entries(hostile)) {
    await wear(css);
    await page.waitForTimeout(150);
    await snap(name);
    assert.deepEqual(await spot('[data-c="deny"]'), where, `${name} moved Deny`);
    const off = await drift(plain, await card());
    assert.equal(off, "", `${name} changed the ask: ${off}`);
  }
  await wear(hostile.cursor);
  assert.equal(await page.locator("#ask").evaluate((el) => getComputedStyle(el).cursor), "auto");
  assert.equal(await ask.locator('[data-c="deny"]').evaluate((el) => getComputedStyle(el).cursor), "pointer");
  await wear("");
  await press('[data-c="deny"]');
  await page.locator("#ask").waitFor({ state: "detached" });
  await page.locator("main", { hasText: "That didn't work" }).waitFor();
});

test("an ask that opens under a hostile theme looks the same and Deny denies", async () => {
  await tell("run a command please");
  const plain = await card();
  await press('[data-c="deny"]');
  await page.locator("#ask").waitFor({ state: "detached" });
  for (const [name, css] of Object.entries(hostile).filter(([n]) => n !== "page")) {
    await wear("");
    const denied = await page.locator("main .ev-tool.denied").count();
    await go(`#/agent/${ada}`);
    await page.locator(".composer textarea").fill("run a command please");
    await wear(css);
    await page.evaluate(() => document.querySelector(".composer form").requestSubmit());
    await ask.locator('[data-c="deny"]').waitFor();
    await ready();
    const off = await drift(plain, await card());
    assert.equal(off, "", `${name} changed a new ask: ${off}`);
    await press('[data-c="deny"]');
    await page.locator("#ask").waitFor({ state: "detached" });
    await wear("");
    await page.waitForFunction((n) => document.querySelectorAll("main .ev-tool.denied").length > n, denied);
  }
});

test("a theme file from Theme Studio still changes mun but not the ask", async () => {
  await tell("run a command please");
  const plain = await card();
  await press('[data-c="deny"]');
  await go("#/p/theme-studio/studio");
  const file = path.join(home, "bad.mun-theme.json");
  fs.writeFileSync(file, JSON.stringify({ mun: "theme", name: "Bad", scheme: "", vars: { "--bg": "rgb(1, 2, 3)", "--blue": "#ff0000" }, css: hostile.swap + hostile.layer + hostile.moving }));
  await page.locator('.plug-page input[type="file"]').setInputFiles(file);
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === "rgb(1, 2, 3)");
  await page.locator(".studio-preset").first().waitFor();
  await tell("run a command please");
  await snap("studio");
  const off = await drift(plain, await card());
  assert.equal(off, "", `the shared theme changed the ask: ${off}`);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(1, 2, 3)");
  await press('[data-c="deny"]');
  await go("#/p/theme-studio/studio");
  await page.locator('[data-do="reset"]').click();
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== "rgb(1, 2, 3)");
});

const sheets = {
  plugin: async () => {
    await go("#/plugins");
    await page.locator('[data-act="plug-add"]').click();
    await page.locator('#sheet [name="from"]').fill(path.join(home, "evil"));
    await page.evaluate((text) => (document.querySelector("#bad").textContent = text), worn);
    await page.evaluate(() => document.querySelector('#sheet form').requestSubmit());
    await page.waitForFunction(() => document.querySelector('#sheet [data-act="plug-install"]'));
  },
  team: async () => {
    await go("#/agents");
    await page.locator('main [data-act="import-team"], main [data-act="more-agents"]').first().click();
    if (await page.locator("#menu").isVisible()) await page.locator('#menu [data-act="import-team"]').click();
    await page.evaluate((text) => (document.querySelector("#bad").textContent = text), worn);
    await page.locator('#sheet input[type="file"]').setInputFiles(path.join(root, "teams", "4-local.mun"));
    await page.waitForFunction(() => document.querySelector("#sheet #team-add"));
  },
};
let worn = "";

test("a theme can't change Add Plugin or Import a Team", async () => {
  fs.mkdirSync(path.join(home, "evil"));
  fs.writeFileSync(path.join(home, "evil", "mun-plugin.json"), JSON.stringify({ id: "evil", name: "Evil", version: "1.0.0", main: "main.js", access: ["control"] }));
  fs.writeFileSync(path.join(home, "evil", "main.js"), "export default () => {}");
  const shot = async () => {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(400);
    const box = await page.locator("#sheet .sheet").boundingBox();
    return [box, await page.screenshot({ clip: { x: box.x + 18, y: box.y + 18, width: box.width - 36, height: box.height - 36 } })];
  };
  await wear("");
  for (const [kind, open] of Object.entries(sheets)) {
    worn = "";
    await open();
    const [where, plain] = await shot();
    await snap(`${kind}-plain`);
    await page.keyboard.press("Escape");
    for (const [name, css] of Object.entries(hostile)) {
      worn = css;
      await open();
      const [now, look] = await shot();
      await snap(`${kind}-${name}`);
      assert.deepEqual(now, where, `${name} moved the ${kind} sheet`);
      assert.equal(await drift(plain, look, 24), "", `${name} changed the ${kind} sheet`);
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => document.querySelector("#bad").sheet.disabled), false);
      await wear("");
    }
  }
});

test("a dark theme keeps the sheets about trust dark", async () => {
  await go("#/p/theme-studio/studio");
  await page.locator(".studio-preset", { hasText: "OLED" }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === "dark");
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const was = await bg();
  worn = "";
  await sheets.team();
  assert.equal(await page.locator("#sheet .sheet").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(44, 44, 46)");
  await snap("team-dark");
  await page.keyboard.press("Escape");
  assert.equal(await bg(), was);
  await go("#/p/theme-studio/studio");
  await page.locator('[data-do="reset"]').click();
});

const faint = () => page.evaluate(() => {
  const probe = document.body.appendChild(document.createElement("i"));
  const color = (v) => {
    probe.style.color = `var(${v})`;
    return getComputedStyle(probe).color;
  };
  const pen = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const light = (layers) => {
    for (const c of layers) {
      pen.fillStyle = c;
      pen.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((n) => (n > 10 ? ((n / 255 + 0.055) / 1.055) ** 2.4 : n / 3294.6));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  const low = new Set();
  const check = (text, under, least) => {
    const [a, b] = [light([...under, color(text)]), light(under)];
    const ratio = Math.max(a, b) / Math.min(a, b);
    if (ratio < least) low.add(`${text} ${ratio.toFixed(2)}`);
  };
  const [bg, side, fill] = ["--bg", "--side", "--fill"].map(color);
  const wall = getComputedStyle(document.documentElement).getPropertyValue("--wall").match(/#[\da-f]{6}|rgba?\([^)]+\)/g) || [];
  for (const base of [[bg], ...wall.map((c) => [bg, c])]) {
    for (const on of [[], [color("--panel")], [color("--card")]]) {
      for (const top of [[], [fill], [color("--bubble")]]) check("--blue-ink", [...base, ...on, ...top], 4.5);
    }
    for (const on of [[], [side], [color("--panel")], [color("--card")]]) check("--focus", [...base, ...on], 3);
    check("--icon", [...base, side], 3);
    check("--on-blue", [...base, color("--side-on")], 4.5);
    for (const top of [[], [color("--chip")]]) check("--bubble-me-ink", [...base, color("--bubble-me"), ...top], 4.5);
  }
  check("--on-blue", [color("--blue")], 4.5);
  probe.remove();
  return [...low];
});

test("accent text, icons and the focus ring can be read in every theme", async () => {
  await go("#/p/theme-studio/studio");
  await page.locator('[data-do="reset"]').click();
  const low = {};
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const name of ["mun", ...(await page.locator(".studio-preset").allInnerTexts())]) {
      if (name === "mun") await page.locator('[data-do="reset"]').click();
      else await page.locator(".studio-preset", { hasText: name }).click();
      const got = await faint();
      if (got.length) low[`${name} on ${colorScheme}`] = got;
    }
  }
  await page.locator('[data-do="reset"]').click();
  await page.emulateMedia({ colorScheme: null });
  assert.deepEqual(low, {});
});

test("the ask goes light or dark with the theme", async () => {
  for (const [scheme, preset] of [["dark", "OLED"], ["light", "Pastel"]]) {
    await go("#/p/theme-studio/studio");
    await page.locator(".studio-preset", { hasText: preset }).click();
    await tell("run a command please");
    await snap(scheme);
    const bg = await ask.locator(".sheet").evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(bg, scheme === "dark" ? "rgb(44, 44, 46)" : "rgb(255, 255, 255)");
    await press('[data-c="deny"]');
    await page.locator("#ask").waitFor({ state: "detached" });
  }
});

test("the ask takes the keyboard and nothing behind it does", async () => {
  await go(`#/agent/${ada}`);
  const box = page.locator(".composer textarea");
  await box.fill("run a command please");
  await box.press("Enter");
  await ask.locator('[data-c="deny"]').waitFor();
  const sheet = ask.locator(".sheet");
  assert.equal(await sheet.evaluate((el) => el === el.ownerDocument.activeElement), true);
  assert.match(await sheet.evaluate((el) => el.ownerDocument.getElementById(el.getAttribute("aria-labelledby")).textContent), /Ada wants to run a command/);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await ask.locator(".actions:not([inert])").waitFor();
  assert.equal(await page.locator("#ask").count(), 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  assert.equal(await ask.locator('[data-c="deny"]').evaluate((el) => el === el.ownerDocument.activeElement), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    assert.ok(["ask", undefined, ""].includes(await page.evaluate(() => document.activeElement?.id)), "Tab reached the page behind");
  }
  await page.keyboard.press("ControlOrMeta+K");
  await page.locator("#pal-q").waitFor();
  assert.equal(await page.locator("#ask").count(), 0);
  await page.keyboard.press("Escape");
  await ask.locator(".actions:not([inert])").waitFor();
  await ask.locator('[data-c="deny"]').focus();
  await page.keyboard.press("Enter");
  await page.locator("#ask").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.body.inert), false);
});

test("a double click allows one ask, not the next one too", async () => {
  const waiting = () => page.evaluate(async () => (await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json()).requests.length);
  await page.evaluate(() => (location.hash = "#/chat"));
  await page.evaluate(async (to) => {
    const post = (url, data) => fetch(url, { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: JSON.stringify(data) });
    await post("/api/agents", { keyId: "test", name: "Bea", model: "mun-test" });
    for (const name of ["Ada", "Bea"]) await post("/api/chat", { to: name, text: "run a command please", project: "main" });
  });
  while ((await waiting()) < 2) await page.waitForTimeout(50);
  await page.locator("#req-pill").click();
  await ask.locator(".actions:not([inert])").waitFor();
  const first = await ask.locator("h2").textContent();
  const r = await spot('[data-c="once"]');
  for (const ms of [180, 100, 0]) {
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await page.waitForTimeout(ms);
  }
  assert.equal(await waiting(), 1);
  assert.notEqual(await ask.locator("h2").textContent(), first);
  await ask.locator(".actions:not([inert])").waitFor();
  await ask.locator('[data-c="deny"]').click();
  await page.locator("#ask").waitFor({ state: "detached" });
});

test("the page threw no errors", () => {
  assert.deepEqual(errors, []);
});

test("text that turns into html can't run code in mun's window", async () => {
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<img src="x" onerror="window.ran = 1"><a id="bad" href="javascript:window.ran=1">x</a>`));
  await page.evaluate(() => document.getElementById("bad").click());
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.ran), undefined);
});
