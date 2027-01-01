import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { town } from "./fake-site.js";

// sites that break, in the browser agents use
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-site-rough-")));
process.env.MUN_HOME = path.join(top, ".mun");
process.env.TMPDIR = process.env.TEMP = process.env.TMP = path.join(top, "tmp");
fs.mkdirSync(process.env.TMPDIR);

const { runTool } = await import("../src/tools.js");
const { find } = await import("../src/page/chrome.js");
const site = await import("../src/site/site.js");
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const keyId = store.addKey({ provider: "anthropic", label: "a", secret: "not-a-key" });
const skip = !find() && "no Chrome here";

const html = (text) => (res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>T</title>${text}`);
const pages = {
  "/": html(`<h1>Start</h1><a href="http://gone.test/">Broken link</a>`),
  "/file": (res) => res.writeHead(200, { "content-type": "application/zip", "content-disposition": 'attachment; filename="all.zip"' }).end("PK"),
  "/none": (res) => res.writeHead(204).end(),
  "/down": (res) => res.writeHead(503, { "content-type": "text/html" }).end(),
  "/long": html(`<h1>Long</h1><p>${Array.from({ length: 900 }, (_, i) => `<a href="/p${i}">Link ${i}</a>`).join(" ")}</p>`),
  "/list": html(`<label>Color <select><option>Red</option><option>Dark blue</option></select></label><label>Size <select><option>Small</option><option>Large</option></select></label>`),
};
const server = http.createServer((req, res) => (pages[req.url] || html("<h1>Not here</h1>"))(res));
let names;
let n = 0;

test.before(async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  names = await town({ "rough.test": { port: server.address().port } });
});

test.after(async () => {
  site.shutAll();
  names?.close();
  server.close();
  server.closeAllConnections();
  for (let i = 0; i < 50 && fs.readdirSync(process.env.TMPDIR).some((d) => d.startsWith("mun-page-")); i++) await new Promise((done) => setTimeout(done, 200));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function make() {
  const { id } = agents.create({ name: `Ada ${++n}`, keyId, model: "claude-test", folder: fs.mkdtempSync(path.join(top, "work-")) });
  const ctx = { signal: new AbortController().signal, stuck() {}, ask: async () => "allow" };
  return (page, ...steps) => runTool(agents.get(id).data, "use_site", { ...(page && { page: `http://rough.test${page}` }), ...(steps.length && { do: steps }), reason: "Test" }, ctx).then((r) => r.output);
}

test("a link that doesn't open says so, and the agent can go back", { skip }, async () => {
  const go = make();
  await go("/");
  const out = await go("", "click Broken link");
  assert.match(out, /That page didn't open.*Give page to go on, or use the step back\./);
  assert.match(await go("", "back"), /# Start/);
});

test("an address that's a download, or nothing, says which", { skip }, async () => {
  const go = make();
  await assert.rejects(go("/file"), (err) => /all\.zip|download/i.test(err.message) && !/ERR_ABORTED/.test(err.message));
  await assert.rejects(go("/none"), /The site sent no page back\./);
});

test("an empty page from a broken site tells its error", { skip }, async () => {
  // newer Chromes turn such a page away themselves
  const said = await make()("/down").catch((err) => err.message);
  assert.match(said, /The page is empty, and the site answered with error 503\.|The site answered with error 503 and an empty page\./);
});

test("a list with its name around it can be picked by that name", { skip }, async () => {
  const go = make();
  await go("/list");
  const out = await go("", "select Color Dark blue", "select Size Large");
  assert.doesNotMatch(out, /failed|no option|There's no|no box/i);
  assert.match(out, /Done: .*Color.*, .*Size/);
});

test("a page that's one long paragraph can be read to its end", { skip }, async () => {
  const go = make();
  const first = await go("/long");
  assert.match(first, /link Link 9 /);
  let out = first;
  for (let i = 0; i < 6 && !out.includes("link Link 899"); i++) out = await go("", "more");
  assert.match(out, /link Link 899/);
  assert.doesNotMatch(out, /Put more in do/);
});
