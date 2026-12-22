import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-local-"));
const mock = await mockServer();

const fake = `#!/usr/bin/env node
const http = require("node:http");
const fs = require("node:fs");
const [host, port] = process.env.OLLAMA_HOST.split(":");
fs.mkdirSync(process.env.OLLAMA_MODELS, { recursive: true });
fs.writeFileSync(process.env.OLLAMA_MODELS + "/seen", process.env.OLLAMA_HOST);
http.createServer((req, res) => {
  const up = http.request(process.env.MUN_FAKE_UPSTREAM + req.url, { method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  req.pipe(up);
}).listen(Number(port), host);
`;
const pack = fs.mkdtempSync(path.join(os.tmpdir(), "mun-pack-"));
fs.mkdirSync(path.join(pack, "src", "bin"), { recursive: true });
fs.writeFileSync(path.join(pack, "src", "bin", "ollama"), fake);
const asset = process.platform === "darwin" ? "ollama-darwin.tgz" : process.arch === "arm64" ? "ollama-linux-arm64.tar.zst" : "ollama-linux-amd64.tar.zst";
const raw = execFileSync("tar", [asset.endsWith(".zst") ? "-cf" : "-czf", "-", "-C", path.join(pack, "src"), "bin"]);
const tgz = asset.endsWith(".zst") ? zlib.zstdCompressSync(Buffer.concat([raw, Buffer.alloc(4e6)])) : raw;
const sum = crypto.createHash("sha256").update(tgz).digest("hex");
const hits = [];
const ranges = [];
let cuts = 1;
const release = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === "/" + asset && req.headers.range) {
    ranges.push(req.headers.range);
    const from = Number(req.headers.range.match(/bytes=(\d+)-/)[1]);
    res.writeHead(206, { "content-length": tgz.length - from, "content-range": `bytes ${from}-${tgz.length - 1}/${tgz.length}`, etag: '"v1"' });
    return res.end(tgz.subarray(from));
  }
  if (req.url === "/" + asset) {
    res.writeHead(200, { "content-length": tgz.length, etag: '"v1"' });
    if (req.method === "GET" && cuts-- > 0) return res.write(tgz.subarray(0, tgz.length >> 1), () => setTimeout(() => res.destroy(), 100));
    return res.end(tgz);
  }
  if (req.url === "/sha256sum.txt") return res.end(`${sum}  ./${asset}\n`);
  res.writeHead(404);
  res.end();
});
await new Promise((r) => release.listen(0, "127.0.0.1", r));

process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_OLLAMA_RELEASE = `http://127.0.0.1:${release.address().port}`;
process.env.MUN_FAKE_UPSTREAM = mock.url;
const { start } = await import("../src/server.js");
const { stop } = await import("../src/local.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

test.after(() => {
  stop();
  server.close();
  release.close();
  mock.server.close();
});

test("local models download and run ollama with no setup", { skip: process.platform === "win32" }, async () => {
  const state = (await api("GET", "/api/state")).body;
  const key = state.keys.find((k) => k.local);
  assert.equal(key.label, "Local");
  assert.equal(state.local.installed, false);
  assert.deepEqual((await api("GET", "/api/keys/local/models")).body.models, []);
  assert.equal((await api("DELETE", "/api/keys/local")).status, 400);

  await api("POST", "/api/keys/local/pull", { model: "granite4:3b" });
  await until(async () => (await api("GET", "/api/keys/local/models")).body.models.includes("granite4:3b"), 20000);
  const local = (await api("GET", "/api/state")).body.local;
  assert.equal(local.status, "running");
  assert.equal(local.installed, true);
  assert.ok(hits.includes("/" + asset));
  assert.ok(!local.url.endsWith(":11434"));
  assert.equal(fs.readFileSync(path.join(home, "models", "seen"), "utf8"), local.url.replace("http://", ""));
  assert.ok(!fs.existsSync(path.join(home, "ollama", asset)));
  assert.deepEqual(ranges, [`bytes=${tgz.length >> 1}-`]);
  assert.deepEqual(fs.readdirSync(path.join(home, "ollama")), ["app"]);

  const a = (await api("POST", "/api/agents", { keyId: "local", name: "Coder", model: "qwen3:8b" })).body;
  mock.queue.ollama.push([{ tool: "send_message", input: { to: "user", text: "hi from local" } }]);
  await api("POST", "/api/chat", { to: "Coder", text: "hi" });
  await until(async () => (await api("GET", "/api/state")).body.chat.some((m) => m.text === "hi from local"));
  assert.equal(a.keyId, "local");

  await api("POST", "/api/agents", { keyId: "local", name: "Writer", model: "qwen3:8b" });
  mock.queue.ollama.push(...Array.from({ length: 6 }, () => [{ text: "" }]));
  mock.queue.check = () => '{"agents":[{"name":"Coder","step_in":false,"reason":"no"},{"name":"Writer","step_in":false,"reason":"no"}]}';
  await api("POST", "/api/chat", { to: "everyone", text: "anyone there?" });
  const route = await until(async () => (await api("GET", "/api/router")).body.log.at(-1));
  assert.equal(route.model, "granite4:3b");
});

test("a download a crash left whole unpacks without fetching it again", { skip: process.platform === "win32" }, async () => {
  stop();
  await until(async () => (await api("GET", "/api/state")).body.local.status === "off");
  const dir = path.join(home, "ollama");
  fs.rmSync(path.join(dir, "app"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "app.new", "bin"), { recursive: true });
  fs.writeFileSync(path.join(dir, "app.new", "bin", "ollama"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, asset), tgz);
  fs.writeFileSync(path.join(dir, asset + ".json"), JSON.stringify({ base: process.env.MUN_OLLAMA_RELEASE, tag: '"v1"', total: tgz.length }));
  assert.equal((await api("GET", "/api/state")).body.local.installed, false);
  const before = hits.filter((h) => h === "/" + asset).length;
  await api("POST", "/api/keys/local/pull", { model: "tiny:1b" });
  await until(async () => (await api("GET", "/api/state")).body.local.status === "running");
  assert.equal(hits.filter((h) => h === "/" + asset).length, before);
  assert.deepEqual(fs.readdirSync(dir), ["app"]);
});
