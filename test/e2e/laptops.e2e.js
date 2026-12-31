import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch, until } from "./launch.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-laptops-")));
const home = path.join(top, ".mun");
const shop = path.join(top, "online-shop");
const mock = await mockServer();
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
mock.queue.anthropic = { shift: () => [{ text: "Okay." }] };
const long = "Quarterlyreportswriterforthefinanceteam";
let app;
let page;
let ada;
let far;
let links;

// what's left for mun on a screen, whole and half of it
const sizes = {
  "MacBook Air": [1470, 811],
  "half a MacBook Air": [735, 811],
  "1920x1080 at 125%": [1536, 764],
  "half of 1920x1080 at 125%": [768, 764],
  "half of 1920x1080": [960, 980],
  "1920x1080 at 150%": [1280, 620],
  "half of 1920x1080 at 150%": [640, 620],
  "1920x1080 at 175%": [1097, 517],
  "a MacBook with the largest text": [1024, 508],
};

const git = (...args) => execFileSync("git", ["-C", shop, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "commit.gpgsign=false", ...args]);
const api = (method, url, data) => page.evaluate(async ([method, url, data]) => {
  const res = await fetch(url, { method, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}, [method, url, data]);
const size = async (w, h) => {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [w, h]);
  await page.waitForTimeout(100);
};
const go = async (hash) => {
  await page.evaluate((h) => (location.hash = `#/${h}`), hash);
  await page.waitForTimeout(300);
};
const spot = (sel) => page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().toJSON());
const snap = async (name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `laptops-${name}.png`) });
};
const idle = () => until(page, async () => {
  const s = await (await fetch("/api/state", { headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content } })).json();
  return !s.requests.length && s.agents.every((a) => a.status === "idle");
});

async function fill() {
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "Work account for the design team", secret: "made-up-key-for-laptops" });
  assert.ok(key.id, JSON.stringify(key));
  await size(1470, 811);
  await page.reload();
  await go("agents");
  await page.locator(".quick .keys button").first().waitFor();
  links = await page.locator(".quick .keys :is(a, button)").evaluateAll((all) => all.map((x) => x.getBoundingClientRect().toJSON()));
  const add = (name, more) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", ...more });
  ada = (await add("Ada", { repo: shop, full: true, role: "Writes and tests the checkout of the online shop." })).id;
  far = (await add(long)).id;
  for (const n of ["checkout-rewrite", "database-migrations-2027", "Bo", "docs"]) await add(n);
  mock.queue.by.Ada = [[{ tool: "write_file", input: { path: "price.js", content: Array.from({ length: 60 }, (_, i) => `export const priceOfTheThingWithALongName${i} = (items, rates) => items.reduce((sum, item) => sum + item.price * item.count, 0) * (1 + rates.ca);\n`).join("") } }], [{ tool: "write_file", input: { path: "src/components/checkout/AddressFormWithValidationAndAutocomplete.jsx", content: "export default () => null;\n" } }, { tool: "write_file", input: { path: "todo.html", content: "<h1>Todo</h1>" } }], [{ text: "The total adds up the prices now." }]];
  await api("POST", "/api/chat", { to: "Ada", text: "The cart total counts items instead of adding up prices. Can you fix it?" });
  await idle();
  for (const [title, to] of [["Write the parser for the new order format", "Ada"], ["Check the build on Windows", long]]) await api("POST", "/api/tasks", { title, to });
  const { tasks } = await api("GET", "/api/state");
  await api("PATCH", `/api/tasks/${tasks[1].id}`, { status: "doing" });
  await idle();
}

test.before(async () => {
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(shop);
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(shop, "price.js"), Array.from({ length: 60 }, (_, i) => `export const old${i} = ${i};\n`).join(""));
  git("add", ".");
  git("commit", "-qm", "first");
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ walls: false, skipSmall: true }));
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.stack));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await fill();
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("the window gets small enough for half of a 1280 screen", async () => {
  const [w, h] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  assert.ok(w <= 640 && h <= 500, `${w} x ${h}`);
});

test("the links under the first key field stay on one line", () => {
  const [a, b] = links;
  assert.ok(Math.abs(a.top - b.top) < 3 && b.left - a.right < 30, JSON.stringify({ a, b }));
});

// what a person would call broken: a page that scrolls sideways, words in a column a letter wide, a button that can't be pressed
const broken = () => {
  const main = document.getElementById("main");
  const bad = [];
  if (main.scrollWidth > main.clientWidth + 1) bad.push(`scrolls sideways, ${main.scrollWidth} in ${main.clientWidth}`);
  const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n; (n = walk.nextNode()); ) {
    const el = n.parentElement;
    if (n.data.trim().length < 4 || el.closest(".sr, option, textarea, .diff") || !el.checkVisibility()) continue;
    range.selectNodeContents(n);
    const { width, height } = range.getBoundingClientRect();
    if (width && width < 70 && height > 4 * parseFloat(getComputedStyle(el).fontSize)) bad.push(`"${n.data.trim().slice(0, 30)}" is ${Math.round(width)} wide and ${Math.round(height)} tall`);
  }
  const was = main.scrollTop;
  for (const el of main.querySelectorAll("button, a[href], input, select, textarea, summary")) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.closest(".sr, .diff, .files, [inert]") || el.disabled) continue;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const box = el.getClientRects()[0];
    if (!box?.width) continue;
    const name = (el.innerText || el.title || el.ariaLabel || el.placeholder || el.className).trim().slice(0, 30);
    const [x, y] = [box.left + box.width / 2, box.top + Math.min(box.height / 2, 20)];
    const hit = document.elementFromPoint(x, y);
    if (!hit) bad.push(`"${name}" is off the screen`);
    else if (!el.contains(hit) && !hit.contains(el)) bad.push(`"${name}" is under ${hit.className || hit.localName}`);
  }
  main.scrollTop = was;
  return [...new Set(bad)];
};

test("every page fits every common laptop, whole screen and half", async () => {
  const pages = ["chat", "boss", "dashboard", "agents", "tasks", "projects", "race", "debate", "scores", "old", "archived", "merges", "settings", "settings/general", "keys", "local", "router", "rules", "settings/walls", "settings/devices", "settings/mcp", "plugins", "settings/import", "p/theme-studio/studio", `agent/${ada}`, `agent/${far}`, `agent/${ada}/changes`, `agent/${ada}/branch`, `agent/${ada}/replay`, `agent/${ada}/log`];
  const all = [];
  for (const p of pages) {
    await go(p);
    for (const [name, [w, h]] of Object.entries(sizes)) {
      await size(w, h);
      for (const what of await page.evaluate(broken)) all.push(`${p.replace(ada, "ada").replace(far, "long")} on ${name}: ${what}`);
      if (w === 735) await snap(p.replace(ada, "ada").replace(far, "long").replace(/\//g, "-"));
    }
  }
  assert.deepEqual(all, []);
});

test("half a screen leaves room to write in the chat, and Send stays in its row", async () => {
  await go("chat");
  for (const [w, h] of [[735, 811], [768, 764], [960, 980]]) {
    await size(w, h);
    const [text, to, send, form] = [await spot(".composer textarea"), await spot(".composer .to"), await spot(".composer .send"), await spot(".composer form")];
    assert.ok(text.width > 380, `${w}: ${text.width} to write in`);
    assert.ok(Math.abs(send.bottom - to.bottom) < 4 && form.right - send.right < 12, JSON.stringify({ w, to, send, form }));
  }
  await go(`agent/${far}`);
  await size(735, 811);
  assert.ok(await page.locator(".composer textarea").evaluate((el) => el.scrollHeight <= el.clientHeight), "the long name takes two lines in the message box");
});

test("next to an agent's page there's room for its address and for your message", async () => {
  await go(`agent/${ada}`);
  await size(960, 980);
  await page.locator("#page-btn").click();
  await page.locator("mun-page .pv-go input").waitFor();
  const [address, chat, form, view] = [await spot("mun-page .pv-go"), await spot(".col-feed"), await spot(".composer form"), await spot("mun-page")];
  assert.ok(address.width > 150, `${address.width} for the address`);
  assert.ok(form.width >= chat.width - 1 && form.right < view.left, JSON.stringify({ chat, form, view }));
  await size(1097, 517);
  await page.waitForTimeout(300);
  const low = await spot("mun-page");
  assert.ok(low.height > 460, `${low.height} tall in a low window`);
  await page.locator("#page-btn").click();
});

test("an open menu comes along when the window gets smaller", async () => {
  await go(`agent/${ada}`);
  await size(1470, 811);
  await page.locator('main [data-act="actions"]').click();
  await page.locator("#menu").waitFor();
  await size(735, 508);
  const box = await spot("#menu");
  assert.ok(box.left >= 0 && box.right <= 735 && box.top >= 0 && box.bottom <= 508, JSON.stringify(box));
  await page.keyboard.press("Escape");
});

test("a toast stays off the message box and the agents at the side, also when the page changes under it", async () => {
  await size(735, 811);
  await go("agents");
  await page.evaluate(async () => (await import("/draw.js")).toast("Quarterlyreportswriterforthefinanceteam wants to run a command. Press Ctrl+J to answer it."));
  await go(`agent/${ada}`);
  const [toast, box, side] = [await spot("#toast"), await spot(".composer form"), await spot(".side")];
  assert.ok(toast.width > 0 && toast.bottom <= box.top && toast.left >= side.right && toast.right <= 735, JSON.stringify({ toast, box, side }));
});

test("the boxes at the side start under a title that takes two rows", async () => {
  await go(`agent/${far}`);
  await size(960, 980);
  await page.evaluate(() => (document.querySelector(".head.sticky .sub").innerHTML = "one<br>two<br>three<br>four"));
  await page.waitForTimeout(200);
  await page.locator("#main").evaluate((el) => (el.scrollTop = el.scrollHeight));
  const [head, panel, form] = [await spot(".head.sticky"), await spot(".panel"), await spot(".composer form")];
  assert.ok(panel.top >= head.bottom && panel.bottom <= form.top, JSON.stringify({ head, panel, form }));
});

test("an agent's live screen leaves room for its chat", async () => {
  await go(`agent/${ada}`);
  const seen = [];
  for (const [w, h, least] of [[735, 811, 380], [960, 980, 290], [1280, 620, 400]]) {
    await size(w, h);
    await page.locator(".split").evaluate((el) => el.classList.add("has-screen"));
    const over = await page.locator("#main").evaluate((el) => el.scrollWidth - el.clientWidth);
    seen.push([w, Math.min((await spot(".col-feed")).width, least), over > 1, least]);
  }
  await page.locator(".split").evaluate((el) => el.classList.remove("has-screen"));
  assert.deepEqual(seen, seen.map(([w, , , least]) => [w, least, false, least]));
});

test("Undo in a long diff isn't under the scrollbar", async () => {
  await go(`agent/${ada}/branch`);
  await size(1280, 620);
  const undo = page.locator('#branch [data-note-act="undo"]').first();
  await undo.waitFor();
  const [right, end] = await undo.evaluate((el) => {
    const box = el.closest(".diff");
    return [el.getBoundingClientRect().right, box.getBoundingClientRect().left + box.clientLeft + box.clientWidth];
  });
  assert.ok(right <= end, `${right} of ${end}`);
});

test("every settings page can be reached in a low window", async () => {
  await size(1097, 440);
  await go("settings/general");
  const last = page.locator(".set-nav a").last();
  await last.scrollIntoViewIfNeeded();
  const box = await last.evaluate((el) => el.getBoundingClientRect().toJSON());
  assert.ok(box.bottom < 441, JSON.stringify(box));
  assert.equal(await page.locator("#main").evaluate((el) => el.scrollTop), 0);
});

test("the pin stays in the corner of its page", async () => {
  await size(735, 811);
  for (const p of ["plugins", "scores", "keys"]) {
    await go(p);
    const [pin, head] = [await spot(".head > .pin"), await spot(".head")];
    assert.ok(Math.abs(pin.right - head.right) < 3 && pin.top - head.top < 20, `${p} ${JSON.stringify({ pin, head })}`);
  }
});

test("the places to press Copy next to a webhook don't lie over each other in a narrow window", async () => {
  await api("POST", `/api/agents/${ada}/triggers`, { source: "web", text: "An order came in, check its total" });
  await go("agents");
  await go(`agent/${ada}`);
  await size(640, 620);
  const all = await page.locator("#triggers .kind .link").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
  assert.ok(all.length > 2);
  const over = all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map((b) => [a, b]));
  assert.deepEqual(over, []);
});

test("the two buttons of a server stay next to each other", async () => {
  const made = await api("POST", "/api/mcp", { name: "echo", where: `"${process.execPath}" "${path.resolve("test/files/echo-mcp.js")}"` });
  assert.ok(made.servers, JSON.stringify(made));
  await go("settings/mcp");
  await size(735, 811);
  const [a, b] = await page.locator("#mcp .row > .btn").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
  assert.ok(Math.abs(a.top - b.top) < 3 && b.left > a.right, JSON.stringify({ a, b }));
});

test("what a plugin adds to the window can't make the whole window scroll", async () => {
  await size(1280, 620);
  await page.evaluate(() => document.body.append(Object.assign(document.createElement("div"), { id: "tall", style: "height: 900px" })));
  const width = await page.evaluate(() => (scrollTo(0, 500), document.documentElement.clientWidth));
  assert.equal(width, 1280);
  await page.mouse.move(100, 300);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById("tall").remove());
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("the page threw no errors", () => assert.deepEqual(errors, []));
