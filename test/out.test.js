import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { qr, qrText } from "../web/qr.js";

const spare = await new Promise((done) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
const home = (process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-out-")));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_OUT_PORT = String(spare);
const { start } = await import("../src/server.js");
const { mine } = await import("../src/page/gate.js");
const server = await start({ port: 0 });
const { port } = server.address();

test.after(() => {
  server.close();
  server.closeAllConnections();
  setTimeout(() => process.exit(), 200).unref();
});

const get = (to, host, url = "/") => new Promise((done) => http.get({ host: "127.0.0.1", port: to, path: url, headers: { host }, agent: false }, (res) => (res.resume(), done(res.statusCode))).on("error", (err) => done(err.code)));
const set = async (at) => {
  const res = await fetch(`http://localhost:${port}/api/settings`, { method: "PATCH", headers: { "x-mun-token": server.token }, body: JSON.stringify({ at }) });
  return { status: res.status, body: await res.json() };
};
const from = (host, method, url, body, token = "") => new Promise((done) => {
  const req = http.request({ host: "127.0.0.1", port: spare, path: url, method, headers: { host, "x-mun-token": token }, agent: false }, async (res) => done({ status: res.statusCode, body: JSON.parse(Buffer.concat(await res.toArray()).toString()) }));
  req.end(JSON.stringify(body));
});

test("an address for a phone goes on and off while mun runs", async () => {
  assert.equal(await get(spare, "home.example.ts.net"), "ECONNREFUSED");
  assert.equal(await get(port, "home.example.ts.net"), 403);
  for (const bad of ["http://home.example.ts.net", "home.example.ts.net", "https://home.example.ts.net/x", "https://a:b@home.example.ts.net"]) assert.equal((await set(bad)).status, 400, bad);
  assert.equal((await set("https://home.example.ts.net")).body.at, "https://home.example.ts.net");
  assert.equal(await get(spare, "home.example.ts.net"), 200);
  assert.equal(await get(spare, "other.example.ts.net"), 403);
  assert.equal(await get(spare, "home.example.ts.net", "/api/state"), 401);
  assert.ok(mine.has(spare));
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "running.json"), "utf8")).out, "https://home.example.ts.net");
  await set("");
  assert.equal(await get(spare, "home.example.ts.net"), "ECONNREFUSED");
  assert.equal(await get(port, "home.example.ts.net"), 403);
});

test("a browser can't change the address it came through", async () => {
  await set("https://home.example.ts.net");
  const { code } = await (await fetch(`http://localhost:${port}/api/devices/code`, { method: "POST", headers: { "x-mun-token": server.token }, body: "{}" })).json();
  const { token } = (await from("home.example.ts.net", "POST", "/api/devices", { code })).body;
  assert.equal((await from("home.example.ts.net", "PATCH", "/api/settings", { alerts: true }, token)).status, 200);
  const res = await from("home.example.ts.net", "PATCH", "/api/settings", { at: "" }, token);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /through this address/);
  assert.equal(await get(spare, "home.example.ts.net"), 200);
  await set("");
});

test("a taken port says so and changes nothing", async () => {
  const other = net.createServer().listen(spare, "127.0.0.1");
  await new Promise((done) => other.once("listening", done));
  const res = await set("https://home.example.ts.net");
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Another program uses port/);
  assert.equal(await get(port, "home.example.ts.net"), 403);
  other.close();
});

const sum = (text) => crypto.createHash("sha256").update(qr(text).map((r) => r.map(Number).join("")).join("\n")).digest("hex").slice(0, 16);

test("the QR codes are the ones a phone's reader was checked with", () => {
  assert.equal(qr("https://home.example.ts.net/#in=abcde-12345").length, 33);
  assert.deepEqual([1, 40, 90, 130].map((n) => sum("x7k2m".repeat(40).slice(0, n))), ["1968f60e71355997", "308737c816bccb5e", "bf64f61c440261a0", "5e1e27afc7d00b7e"]);
  assert.equal(qr("x".repeat(200)), null);
  assert.equal(qrText("hi").split("\n").length, 13);
});
