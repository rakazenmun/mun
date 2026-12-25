import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-gate-")));
process.env.MUN_HOME = path.join(home, ".mun");

const { gate, mine, spot } = await import("../src/page/gate.js");
const { files, nearby } = await import("../src/page/files.js");

const site = http.createServer((req, res) => res.end(`${req.method} ${req.url} ${req.headers["proxy-authorization"] || "clean"}`));
await new Promise((done) => site.listen(0, "127.0.0.1", done));
const { port } = site.address();
const ok = new Set();
const g = await gate({ ok: (key) => ok.has(key), serve: (url, res) => res.end(`file ${url.pathname}`) });
const auth = `Basic ${Buffer.from(`mun:${g.pass}`).toString("base64")}`;

const get = (url, pass = auth, method = "GET") => new Promise((done, fail) => {
  const req = http.request({ port: g.port, host: "127.0.0.1", path: url, method, headers: { host: new URL(url).host, ...(pass && { "proxy-authorization": pass }) } }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d)).on("end", () => done({ code: res.statusCode, text, mun: res.headers["x-mun"] }));
  });
  req.on("error", fail).end();
});

const tunnel = (to, pass = auth) => new Promise((done) => {
  const s = net.connect(g.port, "127.0.0.1", () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n${pass ? `Proxy-Authorization: ${pass}\r\n` : ""}\r\n`));
  s.once("data", (d) => done([Number(String(d).split(" ")[1]), s]));
});

test.beforeEach(() => {
  ok.clear();
  g.stopped.clear();
  g.failed.clear();
});

test.after(() => {
  g.close();
  site.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("every way to write localhost is one place", () => {
  for (const h of ["localhost", "LOCALHOST.", "127.0.0.1", "127.9.9.9", "[::1]", "0.0.0.0", "2130706433", "0x7f.1", "[::ffff:127.0.0.1]", "a.localhost"]) assert.equal(spot(`http://${h}:3000/x`).key, "localhost:3000", h);
  assert.equal(spot("https://example.com/x").key, "example.com");
  assert.equal(spot("wss://example.com:8443").key, "example.com:8443");
  assert.equal(spot("http://localhost.evil.com").own, false);
});

test("nothing gets through without the password or an OK", async () => {
  const url = `http://localhost:${port}/a`;
  assert.equal((await get(url, "")).code, 407);
  assert.equal((await get("http://page.localhost/index.html", "")).code, 407);
  assert.equal((await tunnel(`localhost:${port}`, ""))[0], 407);
  assert.deepEqual(await get(url), { code: 502, text: "", mun: "no" });
  assert.equal((await tunnel(`127.0.0.1:${port}`))[0], 502);
  assert.deepEqual([...g.stopped.keys()], [`localhost:${port}`]);
});

test("an OK opens that one place, and the password stays with mun", async () => {
  ok.add(`localhost:${port}`);
  assert.equal((await get(`http://localhost:${port}/a?b=1`, auth, "POST")).text, "POST /a?b=1 clean");
  assert.equal((await get(`http://127.0.0.1:${port}/`)).code, 200);
  const [code, s] = await tunnel(`localhost:${port}`);
  assert.equal(code, 200);
  s.write("GET /t HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
  assert.match(String(await new Promise((done) => s.once("data", done))), /GET \/t clean|200 OK/);
  s.destroy();
  assert.equal((await get(`http://localhost:${port + 1}/`)).mun, "no");
});

test("mun's own port and the gate itself stay shut even with an OK", async () => {
  mine.add(port);
  ok.add(`localhost:${port}`).add(`localhost:${g.port}`);
  for (const h of ["localhost", "127.0.0.1", "[::ffff:127.0.0.1]", "0.0.0.0"]) assert.equal((await get(`http://${h}:${port}/`)).code, 502, h);
  assert.equal((await get(`http://localhost:${g.port}/`)).code, 502);
  assert.equal(g.failed.get(`localhost:${port}`), "that's mun itself");
  mine.delete(port);
});

test("a name that points at a private address is refused after an OK too", async (t) => {
  for (const address of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
    const mock = t.mock.method(dns.promises, "lookup", async () => [{ address, family: net.isIP(address) }]);
    ok.add("evil.test").add(`evil.test:${port}`);
    assert.equal((await get(`http://evil.test:${port}/`)).code, 502, address);
    assert.match(g.failed.get(`evil.test:${port}`), /points at this computer or your network/, address);
    mock.mock.restore();
  }
});

test("a page only gets files from its folder, and no hidden ones", async () => {
  const folder = path.join(home, "site");
  for (const [p, text] of Object.entries({ "index.html": "top", "dist/index.html": "built", "dist/assets/a.js": "js", ".env": "KEY=1", "sub/.git/config": "x", "keep/out.txt": "no", "a b/ü.txt": "yes" })) {
    fs.mkdirSync(path.dirname(path.join(folder, p)), { recursive: true });
    fs.writeFileSync(path.join(folder, p), text);
  }
  fs.writeFileSync(path.join(home, "outside.txt"), "secret");
  if (process.platform !== "win32") fs.symlinkSync(path.join(home, "outside.txt"), path.join(folder, "link.txt"));
  let top = ".";
  const serve = files({ folder }, () => top, () => (p) => p.startsWith("keep"));
  const read = (p) => {
    let out;
    serve(new URL(p, "http://page.localhost/"), { writeHead: (code) => ({ end: (d) => (out = code === 200 ? String(d) : code) }) });
    return out;
  };
  assert.equal(read("/"), "top");
  assert.equal(read("/a%20b/%C3%BC.txt"), "yes");
  for (const p of ["/.env", "/sub/.git/config", "/link.txt", "/..%2foutside.txt", "/%2e%2e%2foutside.txt", "/..%5coutside.txt", "/keep/out.txt", "/nope", "/%00", "/%E0%A4%A"]) assert.equal(read(p), 404, p);
  assert.equal(read("/assets/a.js"), 404);
  top = "dist";
  assert.equal(read("/assets/a.js"), "js");
});

test("a missing file's near name only comes from the folder", () => {
  const folder = path.join(home, "near");
  fs.mkdirSync(path.join(folder, "css"), { recursive: true });
  for (const p of ["near/css/style.css", "near/css/.styles.css", "app.css", "near/keep.css"]) fs.writeFileSync(path.join(home, p), "x");
  assert.equal(nearby(folder, "./css/styles.css"), "style.css");
  assert.ok(!nearby(folder, "./css/styles.js"));
  assert.ok(!nearby(folder, "./../apps.css"));
  assert.ok(!nearby(folder, "./gone/styles.css"));
  assert.ok(!nearby(folder, "./keeps.css", (p) => p === "keep.css"));
});
