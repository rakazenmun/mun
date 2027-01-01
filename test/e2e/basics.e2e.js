import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "../mock.js";
import { launch, until } from "./launch.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-basics-"));
const work = path.join(home, "bakery");
const down = path.join(home, "down");
const shots = process.env.MUN_E2E_SHOTS;
const mock = await mockServer();
const errors = [];
const say = (text) => [{ text }];
const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const zip = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from(Array.from({ length: 90000 }, (_, i) => (i * 7) % 256))]);
let app;
let page;
let plain;
let ada;
let zips;

fs.mkdirSync(path.join(work, "docs"), { recursive: true });
fs.mkdirSync(down);
fs.writeFileSync(path.join(work, "site.zip"), zip);
fs.writeFileSync(path.join(work, "chart.png"), dot);
fs.copyFileSync(new URL("../files/a.pdf", import.meta.url), path.join(work, "docs", "menu.pdf"));
fs.writeFileSync(path.join(home, "keys.json"), JSON.stringify([{ id: "k1", provider: "anthropic", label: "Mine", secret: "made-up-key-1", added: 1 }]));

const call = (method, url, data) => page.evaluate(async ([m, u, d]) => {
  const res = await fetch(u, { method: m, headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: d && JSON.stringify(d) });
  return res.json();
}, [method, url, data]);
const go = async (p, hash) => {
  await p.evaluate((h) => (location.hash = h), hash);
  await p.locator(hash === "#/chat" ? "#room" : "#feed").waitFor();
};
const snap = async (p, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(shots, `basics-${name}.png`) });
};
const done = () => app.evaluate(() => globalThis.downs);
const close = (p) => p.locator('#sheet [data-act="close"]').click();
async function rest() {
  for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(50)) {
    const s = await call("GET", "/api/state");
    if (!s.waiting.length && s.agents.every((a) => a.status === "idle")) return;
  }
  throw new Error("still busy");
}
async function gets(press) {
  const n = (await done()).length;
  await press();
  for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(50)) {
    const all = await done();
    if (all.length > n && all.at(-1).state) return { ...all.at(-1), data: fs.readFileSync(all.at(-1).at) };
  }
  throw new Error("nothing was downloaded");
}

const answer = `The site is done:

1. **Pages**
   - \`docs/menu.pdf\` to print
     - bread
2. **All of it**

- [x] Menu
- [ ] Orders

![Visits](chart.png) ![Shop](http://127.0.0.1:9/shop.png?from=mun)

[Get the site](site.zip) or \`nothing.zip\``;

test.before(async () => {
  app = await launch({ env: { ...process.env, MUN_HOME: home, MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9", MUN_PLUGINS_URL: "http://127.0.0.1:9" } });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#version", { hasText: "mun" }).waitFor();
  await app.evaluate(({ session, Menu }, dir) => {
    globalThis.downs = [];
    globalThis.menus = [];
    session.defaultSession.on("will-download", (ev, item) => {
      const row = { name: item.getFilename(), at: `${dir}/${globalThis.downs.length}` };
      globalThis.downs.push(row);
      item.setSavePath(row.at);
      item.once("done", (e, state) => (row.state = state));
    });
    Menu.prototype.popup = function () {
      globalThis.menus.push(this);
    };
  }, down);
  ada = await call("POST", "/api/agents", { keyId: "k1", name: "Ada", model: "claude-test", full: true, folder: work });
  await call("POST", "/api/agents", { keyId: "k1", name: "Bo", model: "claude-test" });
  zips = await call("POST", "/api/uploads", { name: "old site.zip", type: "application/zip", data: zip.toString("base64") });
  mock.queue.by.Ada = [[{ tool: "send_message", input: { to: "user", text: "Here you go.", files: ["site.zip", "chart.png"] } }]];
  await call("POST", "/api/chat", { to: "Ada", text: "zip teh site", files: [zips.id] });
  await rest();
  mock.queue.by.Ada = [say(answer)];
  await call("POST", "/api/chat", { to: "Ada", text: "what did you make" });
  await rest();
  const opens = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }, url) => void new BrowserWindow({ width: 1240, height: 820 }).loadURL(url), await page.evaluate(() => `${location.origin}/?k=${document.querySelector('meta[name="mun-token"]').content}`));
  plain = await opens;
  plain.setDefaultTimeout(20000);
  plain.on("pageerror", (e) => errors.push(e.message));
  await plain.locator("#version", { hasText: "mun" }).waitFor();
  assert.equal(await plain.evaluate(() => typeof window.mun), "undefined");
});

test.after(async () => {
  await app?.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

for (const where of ["the app", "a browser"]) test(`a zip downloads from the chat in ${where}`, async () => {
  const p = where === "the app" ? page : plain;
  for (const hash of ["#/chat", `#/agent/${ada.id}`]) {
    await go(p, hash);
    for (const name of ["old site.zip", "site.zip"]) {
      const got = await gets(() => p.getByRole("button", { name: `Download ${name}`, exact: true }).first().click());
      assert.deepEqual([got.name, got.state, got.data.equals(zip)], [name, "completed", true]);
    }
    const pic = await gets(() => p.getByRole("button", { name: "Download chart.png", exact: true }).first().click());
    assert.deepEqual([pic.name, pic.data.equals(dot)], ["chart.png", true]);
  }
  await go(p, "#/chat");
  await p.locator(".to-file.file-link").click();
  await p.locator("#sheet", { hasText: "mun can't show this file." }).waitFor();
  await snap(p, where === "the app" ? "zip" : "zip-browser");
  assert.equal(await p.locator('#sheet [data-act="show"]').count(), where === "the app" ? 1 : 0);
  const got = await gets(() => p.locator('#sheet [data-act="download"]').click());
  assert.ok(got.data.equals(zip));
  await close(p);
});

test("a file in the agent's folder downloads from the list, and a gone one says so", async () => {
  await go(plain, `#/agent/${ada.id}`);
  const row = plain.locator("#files div", { has: plain.locator('[data-path="docs/menu.pdf"]') });
  await row.hover();
  assert.equal((await gets(() => row.locator('[data-act="download"]').click())).name, "menu.pdf");
  fs.renameSync(path.join(work, "site.zip"), path.join(work, "kept.zip"));
  await plain.locator(".to-file.file-link").click();
  await plain.locator("#toast", { hasText: "That file is gone." }).waitFor();
  fs.renameSync(path.join(work, "kept.zip"), path.join(work, "site.zip"));
});

test("answers show lists in lists, checkboxes and the agent's own pictures", async () => {
  await go(page, "#/chat");
  const msg = page.locator("#room > .msg").last();
  assert.equal(await msg.locator("ol > li > ul > li > ul > li").innerText(), "bread");
  assert.equal(await msg.locator(".tick").count(), 2);
  await until(page, () => document.querySelector("#room .md .shot img")?.naturalWidth === 1);
  assert.equal(await msg.locator("code", { hasText: "nothing.zip" }).getAttribute("class"), null);
  await snap(page, "answer");
});

test("a picture from the internet waits for a click, and stays once shown", async () => {
  const asked = [];
  page.on("request", (r) => r.url().includes("shop.png") && asked.push(r.url()));
  await go(page, `#/agent/${ada.id}`);
  await go(page, "#/chat");
  const far = page.locator("#room .far-pic");
  await far.waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(asked, []);
  assert.equal(await far.innerText(), "Shop Show picture from 127.0.0.1:9");
  await far.click();
  await until(page, () => !document.querySelector("#room .far-pic"));
  assert.deepEqual(asked, ["http://127.0.0.1:9/shop.png?from=mun"]);
  assert.equal(await page.locator('#room img[referrerpolicy="no-referrer"]').count(), 1);
});

test("a PDF opens inside mun, with nothing of mun in reach", async () => {
  for (const p of [page, plain]) {
    await go(p, "#/chat");
    await p.locator("#room .file-link", { hasText: "docs/menu.pdf" }).click();
    const frame = p.frameLocator("#sheet iframe.pdf");
    await frame.locator("#count", { hasText: "1 of" }).waitFor();
    assert.ok(await frame.locator(".page canvas").first().evaluate((c) => {
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      return data.some((v, i) => i % 4 < 3 && v < 128);
    }));
    assert.equal(await frame.locator("body").evaluate(() => {
      try {
        return parent.document.title;
      } catch {
        return "shut";
      }
    }), "shut");
    assert.equal(await frame.locator("#pages").evaluate((el) => el.scrollWidth - el.clientWidth), 0);
    await p.locator("#sheet .sheet").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const was = await frame.locator(".page").first().evaluate((el) => el.offsetWidth);
    const width = () => frame.locator(".page").first().evaluate((el) => el.offsetWidth);
    // a busy mac can lose a click that comes right after the sheet has slid in
    for (let n = 0; n < 5 && (await width()) <= was; n++) {
      await frame.getByRole("button", { name: "Bigger" }).click();
      for (const end = Date.now() + 3000; (await width()) <= was && Date.now() < end; ) await p.waitForTimeout(50);
    }
    assert.ok((await width()) > was);
    await p.locator("#sheet iframe.pdf").evaluate((el) => (el.style.width = "300px"));
    for (const end = Date.now() + 10000; (await width()) > 400 && Date.now() < end; ) await p.waitForTimeout(50);
    assert.ok((await width()) <= 400);
    await p.locator("#sheet iframe.pdf").evaluate((el) => (el.style.width = ""));
    await snap(p, p === page ? "pdf" : "pdf-browser");
    await close(p);
  }
});

test("a broken PDF says so and still downloads", async () => {
  fs.writeFileSync(path.join(work, "docs", "bad.pdf"), "not a pdf");
  await go(plain, `#/agent/${ada.id}`);
  await plain.evaluate(() => (location.hash = "#/chat"));
  await go(plain, `#/agent/${ada.id}`);
  await plain.locator('#files [data-act="peek-file"][data-path="docs/bad.pdf"]').click();
  await plain.locator("#sheet", { hasText: "mun can't show this file." }).waitFor();
  assert.equal((await gets(() => plain.locator('#sheet [data-act="download"]').click())).data.toString(), "not a pdf");
  await close(plain);
});

test("messages show their time and copy whole", async () => {
  const read = async () => (await app.evaluate(({ clipboard }) => clipboard.readText())).replaceAll("\r\n", "\n");
  for (const hash of ["#/chat", `#/agent/${ada.id}`]) {
    await go(page, hash);
    const msg = page.locator("#room > .msg, #feed > .ev-msg").last();
    assert.match(await msg.locator(".who [data-at]").getAttribute("title"), /\d:\d\d/);
    await app.evaluate(({ clipboard }) => clipboard.writeText("old"));
    await msg.hover();
    await msg.getByRole("button", { name: "Copy" }).first().click();
    await msg.locator(".who button", { hasText: "Copied" }).waitFor();
    assert.equal(await read(), answer);
  }
});

test("right click offers what fits what's under it", async () => {
  const labels = async () => {
    for (const end = Date.now() + 10000; Date.now() < end; await page.waitForTimeout(50)) {
      const got = await app.evaluate(() => globalThis.menus.splice(0).at(-1)?.items.filter((i) => i.type !== "separator").map((i) => i.label));
      if (got) return got;
    }
    throw new Error("no menu came");
  };
  await go(page, "#/chat");
  await page.locator(".composer textarea").fill("hello there");
  await page.locator(".composer textarea").click({ button: "right" });
  assert.deepEqual((await labels()).slice(-4).map((l) => l.replace(/&/g, "")), ["Cut", "Copy", "Paste", "Select All"]);
  await page.evaluate(() => getSelection().selectAllChildren(document.getElementById("room")));
  await page.locator("#room .atts img").first().click({ button: "right" });
  assert.deepEqual(await labels(), ["Copy Picture", "Save Picture…"]);
  await page.evaluate(() => getSelection().removeAllRanges());
  const got = await gets(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("#/chat"))).then(async () => {
    await app.evaluate(() => (globalThis.keep = true));
    await page.locator("#room .atts img").first().click({ button: "right" });
    await page.waitForTimeout(300);
    await app.evaluate(() => globalThis.menus.at(-1).items.find((i) => i.label === "Save Picture…").click());
  }));
  assert.deepEqual([got.name, got.data.equals(dot)], ["chart.png", true]);
  await app.evaluate(() => (globalThis.menus.length = 0));
  await page.locator("#room .bubble p").first().click({ clickCount: 3 });
  await page.locator("#room .bubble p").first().click({ button: "right" });
  assert.deepEqual(await labels(), ["Copy"]);
  await page.locator(".composer textarea").fill("");
});

test("a button takes you back to the newest message", async () => {
  await go(page, `#/agent/${ada.id}`);
  const more = page.locator("#feed .more");
  if (await more.count()) await more.last().click();
  mock.queue.by.Ada = [say(`${"A long line.\n\n".repeat(80)}The end.`)];
  await call("POST", "/api/chat", { to: "Ada", text: "say more" });
  await rest();
  await page.locator("#feed .more").last().click();
  await page.locator("main").evaluate((el) => (el.scrollTop = 0));
  const b = page.locator(".newest");
  await b.waitFor();
  await snap(page, "newest");
  await b.click();
  await b.waitFor({ state: "hidden" });
  assert.ok(await page.locator("#feed > .ev-msg").last().evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
});

test("Ctrl+F finds words in the agent's chat and walks through them", async () => {
  await go(page, `#/agent/${ada.id}`);
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await page.locator(".composer textarea").click();
  await page.keyboard.press(`${mod}+f`);
  const bar = page.locator(".find");
  await bar.locator("input").fill("the site");
  const count = async () => (await bar.locator(".find-n").innerText()).trim();
  await until(page, () => /^\d+ of \d+$/.test(document.querySelector(".find-n").textContent.trim()));
  const [at, all] = (await count()).split(" of ").map(Number);
  assert.equal(at, all);
  assert.ok(all >= 2);
  await page.keyboard.press("Enter");
  assert.equal(await count(), `${all - 1} of ${all}`);
  await snap(page, "find");
  await bar.locator("input").fill("no such words");
  assert.equal(await count(), "No matches");
  await page.keyboard.press("Escape");
  assert.equal(await bar.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.name), "text");
  await plain.locator('[data-act="find-here"]').click();
  await plain.locator(".find input").fill("say more");
  await until(plain, () => /^\d+ of \d+$/.test(document.querySelector(".find-n").textContent.trim()));
  await plain.keyboard.press("Escape");
  await go(page, "#/chat");
  await page.keyboard.press(`${mod}+f`);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.search), "chat");
});

test("your message in the team chat can be edited, and the agent answers again", async () => {
  await go(page, "#/chat");
  const mine = page.locator("#room > .msg.mine", { hasText: "zip teh site" });
  await mine.hover();
  await mine.getByRole("button", { name: "Edit" }).click();
  await snap(page, "edit");
  mock.queue.by.Ada = [say("Zipped again.")];
  await page.locator('#sheet textarea[name="text"]').fill("zip the site");
  await page.locator("#sheet .btn.blue").click();
  await page.locator("#room > .msg", { hasText: "Zipped again." }).waitFor();
  assert.deepEqual(await page.locator("#room > .msg .bubble").allInnerTexts(), ["zip the site", "Zipped again."]);
  assert.equal(await page.locator("#room > .msg.mine .doc").count(), 1);
});

test("on a phone the buttons fit a finger and nothing sticks out", async () => {
  mock.queue.by.Ada = [say(answer)];
  await call("POST", "/api/chat", { to: "Ada", text: "and on a phone" });
  await rest();
  const cdp = await plain.context().newCDPSession(plain);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await until(plain, () => innerWidth === 390);
  for (const hash of ["#/chat", `#/agent/${ada.id}`]) {
    await go(plain, hash);
    await plain.locator(".to-file.file-link").first().waitFor();
    const more = plain.locator("main .more");
    if (await more.count()) await more.last().click();
    const { over, small } = await plain.evaluate(() => ({
      over: document.getElementById("main").scrollWidth - document.getElementById("main").clientWidth,
      small: [...document.querySelectorAll("main :is(.get, .doc, .newest, .who .edit)")].filter((b) => b.getClientRects().length && b.getBoundingClientRect().height < 38).map((b) => b.outerHTML.slice(0, 80)),
    }));
    assert.deepEqual({ over, small }, { over: 0, small: [] });
    const got = await gets(() => plain.getByRole("button", { name: "Download old site.zip", exact: true }).first().click());
    assert.ok(got.data.equals(zip));
    if (shots) fs.writeFileSync(path.join(shots, `basics-phone-${hash === "#/chat" ? "chat" : "agent"}.png`), Buffer.from((await cdp.send("Page.captureScreenshot")).data, "base64"));
  }
  await plain.locator("#feed .file-link", { hasText: "docs/menu.pdf" }).first().click();
  await plain.frameLocator("#sheet iframe.pdf").locator("#count", { hasText: "1 of" }).waitFor();
  assert.equal(await plain.frameLocator("#sheet iframe.pdf").locator("#pages").evaluate((el) => el.scrollWidth - el.clientWidth), 0);
  if (shots) fs.writeFileSync(path.join(shots, "basics-phone-pdf.png"), Buffer.from((await cdp.send("Page.captureScreenshot")).data, "base64"));
  assert.ok((await plain.locator("#sheet .sheet").boundingBox()).width <= 390);
  await close(plain);
});

test("no page had an error", () => assert.deepEqual(errors, []));
