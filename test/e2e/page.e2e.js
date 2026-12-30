import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launch } from "./launch.js";
import { mockServer } from "../mock.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-e2e-page-")));
const shots = process.env.MUN_E2E_SHOTS;
const errors = [];
const hits = [];
const who = [];
let mock;
let site;
let at;
let app;
let page;
let key;

function call(method, url, data) {
  return page.evaluate(async ([method, url, data]) => {
    const headers = { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" };
    const res = await fetch(url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    return out;
  }, [method, url, data]);
}

function got(name) {
  const last = mock.seen.findLast((s) => s.url.startsWith("/v1/messages") && s.body.stream && JSON.stringify(s.body.system).includes(`You are ${name},`));
  return (last?.body.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : []));
}

const results = (name) => got(name).filter((b) => b.type === "tool_result").map((b) => (typeof b.content === "string" ? b.content : b.content.map((c) => c.text).join("")));

async function wait(name, n) {
  for (let i = 0; i < 600; i++) {
    const list = results(name);
    if (list.length >= n) return list;
    await page.waitForTimeout(50);
  }
  throw new Error(`${name} got ${JSON.stringify(results(name))}`);
}

async function make(name, files) {
  const folder = path.join(top, name);
  for (const [p, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, p)), { recursive: true });
    fs.writeFileSync(path.join(folder, p), text);
  }
  return call("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", folder });
}

const view = (input) => [{ tool: "view_page", input }];

async function send(name, ...turns) {
  mock.queue.by[name] = [...turns, [{ text: "Done." }]];
  await call("POST", "/api/chat", { to: name, text: "Check the page" });
}

const html = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Shop</title></head><body>${body}</body></html>`;

async function begin(more) {
  const env = { ...process.env, ...more };
  delete env.NODE_TEST_CONTEXT;
  app = await launch({
    env: { ...env, MUN_HOME: fs.mkdtempSync(path.join(top, ".mun-")), MUN_CHROME_BIN: "", MUN_PAGE_MS: "6000", MUN_ANTHROPIC_URL: mock.url, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
  key = await call("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-page-e2e-112233" });
}

test.before(async () => {
  site = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url.startsWith("/who")) return who.push(req.headers.authorization), res.writeHead(401, { "www-authenticate": req.url.slice(5) }).end("Who are you?");
    res.writeHead(200, { "content-type": "text/html" }).end("<h1>Other site</h1>");
  });
  await new Promise((done) => site.listen(0, "127.0.0.1", done));
  at = `http://localhost:${site.address().port}`;
  mock = await mockServer();
  await begin();
});

test.afterEach(async (t) => {
  if (!page || !shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `page-${t.name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
});

test.after(async () => {
  await app?.close().catch(() => {});
  mock?.server.close();
  site?.close();
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an agent in the app finds a broken button on its page, with a picture", async () => {
  const { id } = await make("Ada", {
    "index.html": html(`<h1>Shop</h1><input placeholder="Item"><button id="add">Add</button><p id="n">Nothing yet</p><script src="app.js"></script>`),
    "app.js": `document.getElementById("add").onclick = () => {\n  document.getElementById("n").textContent = document.querySelector("input").value;\n  shout();\n};\n`,
  });
  await send("Ada", view({ page: "index.html" }), view({ do: ["type Item Milk", "click Add"], picture: true }));
  const [one, two] = await wait("Ada", 2);
  assert.match(one, /> # Shop\n> \[1\] text box Item \[2\] button Add\n> Nothing yet\nNo errors from opening it\.\nNothing was clicked/);
  assert.match(two, /> \+ Milk\nErrors:\n> ReferenceError: shout is not defined\n> {3}at app\.js:3:3\nThe lines they point at:/);
  const image = got("Ada").find((b) => b.type === "image");
  const jpg = Buffer.from(image.source.data, "base64");
  if (shots) fs.writeFileSync(path.join(shots, "page-seen.jpg"), jpg);
  const [w, h, dark] = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d");
    c.drawImage(img, 0, 0);
    return [img.width, img.height, c.getImageData(0, 0, img.width, img.height).data.filter((v, i) => i % 4 === 0 && v < 100).length];
  }, image.source.data);
  assert.deepEqual([w, h], [1024, 640]);
  assert.ok(dark > 100, `only ${dark} dark dots`);
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  await page.locator(".ev-tool", { hasText: "index.html · type Item Milk · click Add" }).getByText("1 error").waitFor();
});

test("the user gets a card when a page reaches for another place, and a no keeps it out", async () => {
  const { id } = await make("Bea", { "index.html": html(`<h1>Mine</h1><img src="${at}/a.png"><iframe src="${at}/frame"></iframe><script>
for (const u of ["${at}/get", "http://127.0.0.1:${new URL(at).port}/ip"]) fetch(u, { mode: "no-cors" }).catch(() => {});
new WebSocket("${at.replace("http", "ws")}/ws"); navigator.sendBeacon("${at}/beacon", "x"); window.open("${at}/open"); location.href = "mailto:a@b.c";
navigator.geolocation.getCurrentPosition(() => console.log("knows where"), () => console.log("no place"));
</script>`) });
  await send("Bea", view({ page: "index.html" }));
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  const card = page.frameLocator("#ask").locator(".sheet");
  await card.locator("h2", { hasText: `Bea wants to reach ${new URL(at).host}` }).waitFor();
  const { requests } = await call("GET", "/api/state");
  assert.deepEqual(requests.map((r) => [r.kind, r.target, r.reason]), [["web", new URL(at).host, "index.html loads things from there."]]);
  await card.getByText("Deny", { exact: true }).click();
  const [out] = await wait("Bea", 1);
  assert.match(out, /Kept from loading:\n> localhost:\d+: the user said no/);
  assert.match(out, /> no place/);
  assert.deepEqual(hits, []);
});

test("a site never learns who you are from your computer's own sign-in or certificates", async () => {
  const { id } = await make("Di", { "index.html": html("<p>Mine</p>") });
  mock.queue.by.Di = [view({ page: `${at}/who?NTLM` }), view({ page: `${at}/who?Negotiate` }), [{ text: "Done." }]];
  await call("POST", "/api/chat", { to: "Di", text: "Check the page" });
  await page.evaluate((h) => (location.hash = h), `#/agent/${id}`);
  const card = page.frameLocator("#ask").locator(".sheet");
  await card.locator("h2", { hasText: "Di wants to reach" }).waitFor();
  await card.getByText("Allow Once", { exact: true }).click();
  const out = await wait("Di", 2);
  assert.match(out[0], /Who are you\?/);
  assert.deepEqual(who.filter(Boolean), []);
});

test("a page's own window picks no certificate for a site", async () => {
  const pages = await launch({ env: { ...process.env, NODE_TEST_CONTEXT: "", MUN_HOME: path.join(top, "pages"), MUN_PAGES: "1" } });
  const picked = await pages.evaluate(async ({ BrowserWindow }) => {
    process.emit("message", { n: 1, act: "open", id: 1, to: { port: 9, id: "x" } });
    while (!BrowserWindow.getAllWindows().length) await new Promise((r) => setTimeout(r, 50));
    const got = [];
    BrowserWindow.getAllWindows()[0].webContents.emit("select-client-certificate", { preventDefault: () => got.push("stopped") }, "https://a.test", [{}], (c) => got.push(c));
    return got;
  });
  await pages.close();
  assert.deepEqual(picked, ["stopped", null]);
});

test("your clipboard stays yours, whatever an agent presses or its page does", async () => {
  const buttons = { Copy: "document.execCommand('copy')", Cut: "document.execCommand('Cut')", Paste: "document.execCommand('paste')", Read: "navigator.clipboard.readText().then((s) => (t.value = s))", Write: "navigator.clipboard.writeText('from the page')" };
  await make("Eve", { "index.html": html(`<textarea id="t" aria-label="Notes">from the page</textarea>${Object.entries(buttons).map(([k, v]) => `<button onclick="t.select(); ${v}">${k}</button>`).join("")}`) });
  await app.evaluate(({ clipboard }) => clipboard.writeText("what you copied"));
  const steps = [...["ctrl+v", "cmd+v", "ctrl+shift+v", "shift+-", "ctrl+c", "cmd+x", "ctrl+-", "shift+Delete", "shift+."].map((k) => ["click Notes", "press ctrl+a", `press ${k}`]), ...Object.keys(buttons).map((b) => [`click ${b}`])];
  await send("Eve", ...steps.map((list) => view({ page: "index.html", do: list })));
  const out = await wait("Eve", steps.length);
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), "what you copied");
  assert.deepEqual(out.filter((s) => s.includes("what you copied")), []);
  assert.equal(out.filter((s) => s.includes("the clipboard is the user's")).length, 6);
  assert.match(out.at(-5), /Done: click Copy/);
});

test("an agent can't open mun, and a stuck page ends without taking mun down", async () => {
  const { origin } = new URL(page.url());
  await make("Cy", { "index.html": html(`<button onclick="spin()">Spin</button><script src="a.js"></script>`), "a.js": "function spin() {\n  while (true) {}\n}\n" });
  await send("Cy", view({ page: origin }), view({ page: "index.html" }), view({ do: ["click Spin"] }), view({ page: "index.html" }));
  const out = await wait("Cy", 4);
  assert.match(out[0], /That address is mun itself/);
  assert.match(out[2], /The page froze\. Its code has been busy for 6 seconds in spin, a\.js:2/);
  assert.match(out[3], /\[1\] button Spin/);
});

const quits = async (how) => {
  const ended = new Promise((done) => app.process().once("exit", () => done(true)));
  const late = new Promise((done) => setTimeout(done, 20000, false));
  await app.evaluate(how).catch(() => {});
  assert.ok(await Promise.race([ended, late]), "mun is still open");
  app = null;
};

test("closing mun's window ends the app while a page is open", { skip: process.platform === "darwin" && "a Mac keeps the app open" }, async () => {
  assert.deepEqual(errors, []);
  await quits(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible()).close());
});

test("Quit ends the app while a page is open", async () => {
  if (!app) await begin();
  await make("Eve", { "index.html": html("<button>Mine</button><script>onbeforeunload = (e) => e.preventDefault(); setInterval(() => 0, 10);</script>") });
  await send("Eve", view({ page: "index.html", do: ["click Mine"] }));
  await wait("Eve", 1);
  await quits(({ app }) => app.quit());
});

test("a page still opens when a computer is too busy to start its own process", async () => {
  await begin({ MUN_PAGES_MS: "1" });
  await make("Fay", { "index.html": html("<button>Mine</button>") });
  await send("Fay", view({ page: "index.html" }));
  assert.match((await wait("Fay", 1))[0], /\[1\] button Mine/);
  assert.equal(await app.evaluate(() => process._getActiveHandles().filter((h) => h.spawnfile === process.execPath && h.exitCode === null && !h.killed).length), 0);
  await quits(({ app }) => app.quit());
});
