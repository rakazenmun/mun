import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

let page = `<html><body>
<div class="result results_links results_links_deep result--ad"><h2 class="result__title"><a class="result__a" href="https://ads.example/x">Buy now</a></h2></div>
<div class="result results_links results_links_deep web-result "><div class="links_main"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fen%2Fdocs&amp;rut=abc">Node.js <b>Docs</b></a></h2>
<a class="result__snippet" href="x">Learn about <b>Node</b> &amp; more.</a></div></div>
<div class="result results_links web-result "><h2 class="result__title"><a rel="nofollow" class="result__a" href="https://example.com/b">Second</a></h2></div>
</body></html>`;
let got = "";
let code = 200;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    got = body;
    res.writeHead(code).end(page);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-search-"));
process.env.MUN_SEARCH_URL = `http://127.0.0.1:${server.address().port}/html/`;
const { runTool, results } = await import("../src/tools.js");
test.after(() => server.close());

test("search results skip ads and unwrap links", () => {
  assert.deepEqual(results(page), [
    { title: "Node.js Docs", link: "https://nodejs.org/en/docs", text: "Learn about Node & more." },
    { title: "Second", link: "https://example.com/b", text: "" },
  ]);
});

test("web_search asks once for the search site", async () => {
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asked.push(req), "allow") };
  const out = await runTool({ id: "s1", folder: os.tmpdir() }, "web_search", { query: "node docs" }, ctx);
  assert.equal(got, "q=node+docs");
  assert.equal(asked[0].kind, "web");
  assert.match(out.output, /^1\. Node\.js Docs\nhttps:\/\/nodejs\.org\/en\/docs\nLearn about Node & more\.\n\n2\. Second/);
  assert.equal(out.note, "2 results");
  const no = { ...ctx, ask: async () => "deny" };
  await assert.rejects(runTool({ id: "s1", folder: os.tmpdir() }, "web_search", { query: "x" }, no), /denied access to 127\.0\.0\.1/);
});

test("a search site that turns mun away doesn't read as no results", async () => {
  const old = page;
  code = 202;
  page = '<form id="challenge-form"><div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div></form>';
  const ctx = { signal: new AbortController().signal, ask: async () => "allow" };
  await assert.rejects(runTool({ id: "s1", folder: os.tmpdir() }, "web_search", { query: "x" }, ctx), /turning searches away/);
  [page, code] = [old, 200];
});
