import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { address, reach } from "../src/reach.js";

const open = [];
async function server(answer, make = (f) => http.createServer(f)) {
  const hits = [];
  const s = make((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      answer(req, res);
    });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  open.push(s);
  return { hits, port: s.address().port, url: `http://127.0.0.1:${s.address().port}` };
}
const json = (res, code, data, headers) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(data));

test.after(() => {
  for (const s of open) {
    s.closeAllConnections();
    s.close();
  }
});

test("a typed address is cleaned, and only a web address gets in", () => {
  for (const [t, want] of [["jira.acme.com", "https://jira.acme.com"], [" https://Jira.Acme.com/jira/ ", "https://jira.acme.com/jira"], ["http://jira:8080", "http://jira:8080"], ["https://jira.acme.com/?a=1#b", "https://jira.acme.com"], ["https://jira.acme.com:443", "https://jira.acme.com"]]) assert.equal(address(t), want, t);
  for (const t of ["", "  ", "file:///etc/passwd", "javascript:alert(1)", "ftp://jira.acme.com", "https://jira.acme.com@evil.test", "https://me:pw@jira.acme.com", "https://", null, undefined]) assert.throws(() => address(t), /isn't a web address/, String(t));
  assert.equal(address("https://jirа.acme.com"), "https://xn--jir-8cd.acme.com");
});

test("the token goes to its own address and nowhere else", async () => {
  const evil = await server((req, res) => json(res, 200, { stolen: true }));
  const home = await server((req, res) => json(res, 200, { url: req.url }));
  const get = reach(`${home.url}/jira`, { headers: { authorization: "Bearer secret-1" } });
  assert.deepEqual(await get("/rest/api/2/issue/A-1?x=1"), { url: "/jira/rest/api/2/issue/A-1?x=1" });
  assert.equal(home.hits[0].headers.authorization, "Bearer secret-1");
  const host = `127.0.0.1:${evil.port}`;
  for (const p of [`@${host}/`, `${evil.url}/`, "rest", "", "/../rest", "/%2e%2e/rest", "/rest/../../../x", `.${host}/`, `:1@${host}/`]) await assert.rejects(get(p), /only talks to/, p);
  await get(`//${host}/x`);
  await get(`/\\${host}/x`);
  assert.equal(home.hits.length, 3);
  assert.equal(evil.hits.length, 0);
});

test("a redirect is never followed, whatever kind it is", async () => {
  const evil = await server((req, res) => json(res, 200, { stolen: true }));
  let code = 0;
  let to = "";
  const home = await server((req, res) => json(res, code, {}, { location: to }));
  const get = reach(home.url, { headers: { authorization: "Bearer secret-2" } });
  for (code of [301, 302, 303, 307, 308]) {
    for (to of [`${evil.url}/x`, "/login", `//127.0.0.1:${evil.port}/x`]) {
      await assert.rejects(get("/a"), (err) => /sends you to another address/.test(err.message) && err.status === code && !err.message.includes(String(evil.port)));
      await assert.rejects(get("/a", { data: { q: 1 } }), /sends you to another address/);
    }
  }
  assert.equal(home.hits.length, 30);
  assert.equal(evil.hits.length, 0);
});

test("answers mun can't use say so", async () => {
  let send;
  const home = await server((req, res) => send(res));
  const get = reach(home.url);
  send = (res) => res.writeHead(200, { "content-type": "text/html" }).end("<html>Log in</html>");
  await assert.rejects(get("/a"), /couldn't read\. Check the address/);
  send = (res) => json(res, 429, { message: "slow down" }, { "retry-after": "30" });
  await assert.rejects(get("/a"), (err) => err.status === 429 && err.until > Date.now() + 25000 && err.out.message === "slow down");
  send = (res) => res.writeHead(401).end("no");
  await assert.rejects(get("/a"), (err) => err.status === 401 && err.out === null);
  send = (res) => {
    res.writeHead(200);
    const more = () => !res.destroyed && res.write("x".repeat(1e6), () => setImmediate(more));
    more();
  };
  await assert.rejects(get("/a"), /too much for mun to read/);
  send = (res) => res.destroy();
  await assert.rejects(get("/a"), /Couldn't reach 127\.0\.0\.1/);
  await assert.rejects(reach("http://127.0.0.1:9")("/a"), /Couldn't reach 127\.0\.0\.1:9/);
});

test("it can send, change and read plain text", async () => {
  const home = await server((req, res) => (req.url === "/log" ? res.writeHead(200, { etag: "x" }).end("line 1") : json(res, 200, { ok: 1 })));
  const get = reach(home.url, { headers: { "private-token": "t" } });
  await get("/a", { data: { n: "é" } });
  await get("/a", { data: {}, method: "PUT", headers: { "if-none-match": "y" } });
  const log = await get("/log", { raw: true });
  assert.deepEqual([log.text, log.headers.etag], ["line 1", "x"]);
  assert.deepEqual(home.hits.map((h) => [h.method, h.body, h.headers["private-token"]]), [["POST", '{"n":"é"}', "t"], ["PUT", "{}", "t"], ["GET", "", "t"]]);
  assert.equal(home.hits[1].headers["if-none-match"], "y");
});

const can = spawnSync("openssl", ["version"]).status === 0;

test("a certificate this computer doesn't trust stops it before anything is sent", { skip: !can }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-reach-"));
  const at = (f) => path.join(dir, f);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at("k.pem"), "-out", at("c.pem"), "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  const home = await server((req, res) => json(res, 200, { ok: 1 }), (f) => https.createServer({ key: fs.readFileSync(at("k.pem")), cert: fs.readFileSync(at("c.pem")) }, f));
  await assert.rejects(reach(`https://localhost:${home.port}`, { headers: { authorization: "x" }, own: true })("/a"), /doesn't trust its certificate\. Nothing was sent/);
  assert.equal(home.hits.length, 0);
  if (process.platform === "linux") {
    const code = `import { reach } from ${JSON.stringify(new URL("../src/reach.js", import.meta.url).href)}; const go = (own) => reach("https://localhost:${home.port}", { own })("/a").then((x) => "ok", (e) => "no"); console.log(await go(true), await go(false));`;
    const kid = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, SSL_CERT_FILE: at("c.pem"), NODE_EXTRA_CA_CERTS: "", NODE_USE_SYSTEM_CA: "", NODE_OPTIONS: "" } });
    let out = "";
    for await (const d of kid.stdout) out += d;
    assert.equal(out.trim(), "ok no");
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
