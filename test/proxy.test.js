import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { proxyOf } from "../src/proxy.js";

const src = new URL("../src/proxy.js", import.meta.url).href;

async function node(code, env) {
  const kid = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, NODE_OPTIONS: "", NODE_EXTRA_CA_CERTS: "", NODE_USE_SYSTEM_CA: "", NODE_USE_ENV_PROXY: "", HTTPS_PROXY: "", https_proxy: "", NO_PROXY: "", no_proxy: "", ...env } });
  let out = "";
  for (const s of [kid.stdout, kid.stderr]) s.on("data", (d) => (out += d));
  await new Promise((done) => kid.on("close", done));
  return out.trim();
}

test("the first proxy in what the system says counts, and no proxy is none", () => {
  for (const [said, is] of [["DIRECT", ""], ["", ""], [undefined, ""], ["PROXY proxy.office.test:8080", "http://proxy.office.test:8080"], ["PROXY a:1; PROXY b:2; DIRECT", "http://a:1"], ["HTTPS safe:443;DIRECT", "https://safe:443"], ["SOCKS5 s:1080", ""]]) assert.equal(proxyOf(said), is, said);
});

test("a certificate the company put on this computer is trusted", { skip: (process.platform !== "linux" && "linux only") || (spawnSync("openssl", ["version"]).status !== 0 && "needs openssl") }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-office-"));
  const at = (f) => path.join(dir, f);
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", at("k.pem"), "-out", at("c.pem"), "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  const server = https.createServer({ key: fs.readFileSync(at("k.pem")), cert: fs.readFileSync(at("c.pem")) }, (req, res) => res.end("in")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const go = (first) => node(`${first}; console.log(await fetch("https://localhost:${server.address().port}").then((r) => r.text(), (e) => e.cause?.code));`, { SSL_CERT_FILE: at("c.pem") });
  assert.match(await go(""), /SELF_SIGNED/);
  assert.equal(await go(`(await import("${src}")).trust()`), "in");
});

test("https goes out through the proxy, and this computer's own servers don't", { skip: Number(process.versions.node.split(".")[0]) < 24 && "the app's own Node can, an older one can't" }, async (t) => {
  const seen = [];
  const proxy = net.createServer((c) => c.once("data", (d) => (seen.push(String(d).split(" ")[1]), c.end("HTTP/1.1 502 No\r\n\r\n")))).listen(0, "127.0.0.1");
  await new Promise((r) => proxy.once("listening", r));
  t.after(() => proxy.close());
  const at = `http://127.0.0.1:${proxy.address().port}`;
  const code = (env) => `import http from "node:http"; import https from "node:https"; const { through } = await import("${src}"); const s = http.createServer((q, r) => r.end("mine")).listen(0, "127.0.0.1", async () => { through(${JSON.stringify(env)}); await fetch("https://api.office.test/a").catch(() => {}); await new Promise((r) => https.get("https://jira.office.test/b").on("error", r)); console.log(await (await fetch("http://127.0.0.1:" + s.address().port)).text()); s.close(); });`;
  assert.equal(await node(code(at)), "mine");
  assert.deepEqual(seen.splice(0), ["api.office.test:443", "jira.office.test:443"]);
  assert.equal(await node(code(""), { HTTPS_PROXY: at }), "mine");
  assert.equal(seen.splice(0).length, 2);
  const home = `import https from "node:https"; const { through } = await import("${src}"); through("${at}"); through(""); await fetch("https://api.office.test/a").catch(() => {}); await new Promise((r) => https.get("https://jira.office.test/b").on("error", r)); console.log("home");`;
  assert.equal(await node(home), "home");
  assert.deepEqual(seen, [], "out of the office it goes direct again");
});
