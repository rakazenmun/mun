import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-web-"));
process.env.MUN_HOME = home;
const bin = path.join(home, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "xdg-open"), `#!/bin/sh\necho "$1" >> ${home}/opened\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const { runTool, readable } = await import("../src/tools.js");

const folder = fs.mkdirSync(path.join(home, "work"), { recursive: true }) || path.join(home, "work");
const agent = { id: "a1", name: "A", folder };
const asked = [];
const ctx = (answer) => ({ signal: new AbortController().signal, ask: async (r) => (asked.push(r), answer) });

test("readable drops scripts, styles and tags", () => {
  const text = readable(`<html><head><title>Hi &amp; bye</title><style>p{}</style></head><body><script>x()</script><h1>Top</h1><p>a&nbsp;&lt;b&gt; &#39;c&#x27;</p><ul><li>one</li><li>two</li></ul></body></html>`);
  assert.equal(text, "Hi & bye\n\nTop\n\na <b> 'c'\n\n- one\n- two");
});

test("fetch_url gives readable text, raw html or a capped length", async () => {
  const server = http.createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>hello <b>there</b></p><script>bad()</script>"));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let res = await runTool(agent, "fetch_url", { url, reason: "t" }, ctx("allow"));
  assert.equal(res.output, "HTTP 200\nhello there");
  res = await runTool(agent, "fetch_url", { url, reason: "t", raw: true }, ctx("allow"));
  assert.match(res.output, /<script>bad\(\)<\/script>/);
  res = await runTool(agent, "fetch_url", { url, reason: "t", max: 5 }, ctx("allow"));
  assert.match(res.output, /^HTTP 200\nhello\n\[cut, 6 more characters\]/);
  server.close();
});

test("open_url asks once and opens each link", { skip: process.platform !== "linux" }, async () => {
  asked.length = 0;
  await assert.rejects(runTool(agent, "open_url", { urls: ["https://a.com/x"], reason: "t" }, ctx("deny")), /denied/);
  await assert.rejects(runTool(agent, "open_url", { urls: ["file:///etc/passwd"], reason: "t" }, ctx("allow")), /not an http/);
  const res = await runTool(agent, "open_url", { urls: ["https://a.com/x", "https://b.org/"], reason: "t" }, ctx("allow"));
  assert.equal(res.output, "Opened 2 links in the user's browser.");
  assert.equal(asked.length, 2);
  assert.deepEqual({ kind: asked[1].kind, target: asked[1].target }, { kind: "open", target: "a.com, b.org" });
  await new Promise((ok) => setTimeout(ok, 300));
  assert.deepEqual(fs.readFileSync(path.join(home, "opened"), "utf8").trim().split("\n").sort(), ["https://a.com/x", "https://b.org/"]);
});

test("a page made to be slow to read doesn't freeze mun", () => {
  for (const x of ["<!--", "<script>", "<", "<li ", "<title>", "<svg>"]) {
    const at = Date.now();
    readable(x.repeat(200000));
    assert.ok(Date.now() - at < 3000, `${x} took ${Date.now() - at} ms`);
  }
  assert.equal(readable("<p>one <!-- a <b> --> two</p><script>if (a < b) x('<svg>')</script><svg><path/></svg> three"), "one two\nthree");
});
