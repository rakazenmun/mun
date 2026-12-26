import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { link, isUrl } from "../src/page/tool.js";

const skip = process.platform === "win32";
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-get-")));
const pack = path.join(home, "pack");
fs.mkdirSync(path.join(pack, "bin"), { recursive: true });
const asset = process.platform === "darwin" ? "ollama-darwin.tgz" : process.arch === "arm64" ? "ollama-linux-arm64.tar.zst" : "ollama-linux-amd64.tar.zst";

function make(word) {
  fs.writeFileSync(path.join(pack, "bin", "ollama"), `#!/usr/bin/env node
const [host, port] = process.env.OLLAMA_HOST.split(":");
require("node:http").createServer((q, r) => r.end("${word}")).listen(port, host);
`);
  const zst = asset.endsWith(".zst");
  const tar = execFileSync("tar", [zst ? "-cf" : "-czf", "-", "-C", pack, "bin"]);
  return zst ? zlib.zstdCompressSync(Buffer.concat([tar, crypto.randomBytes(1e6)])) : tar;
}

const gets = [];
let now;
let sum;
let cut = false;
const release = http.createServer((req, res) => {
  if (req.url === "/sha256sum.txt") return res.end(`${sum}  ./${asset}\n`);
  const tag = `"${now.tag}"`;
  if (req.method === "HEAD") return res.writeHead(200).end();
  gets.push([req.headers.range, req.headers["if-range"]]);
  const from = req.headers["if-range"] === tag ? Number(/=(\d+)-/.exec(req.headers.range)[1]) : 0;
  res.writeHead(from ? 206 : 200, { etag: tag, "content-length": now.data.length - from, ...(from && { "content-range": `bytes ${from}-${now.data.length - 1}/${now.data.length}` }) });
  if (!cut) return res.end(now.data.subarray(from));
  res.write(now.data.subarray(0, now.data.length >> 1), () => setTimeout(() => {
    res.destroy();
    cut();
  }, 50));
});
await new Promise((r) => release.listen(0, "127.0.0.1", r));
Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_OLLAMA_RELEASE: `http://127.0.0.1:${release.address().port}` });
const local = await import("../src/local.js");
const digest = (d) => crypto.createHash("sha256").update(d).digest("hex");
const put = (word) => {
  now = { tag: word, data: make(word) };
  sum = digest(now.data);
};

test.after(() => {
  local.stop();
  release.closeAllConnections();
  release.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("a download that isn't what Ollama published never runs", { skip }, async () => {
  put("bad");
  sum = "0".repeat(64);
  await assert.rejects(local.ready({ install: true }), /didn't match its checksum, so mun deleted it/);
  assert.equal(local.info().status, "error");
  assert.deepEqual(fs.readdirSync(path.join(home, "ollama")), []);
});

test("a new Ollama that comes out mid download doesn't get mixed with the old one", { skip }, async () => {
  put("old");
  cut = () => {
    cut = false;
    put("new");
  };
  gets.length = 0;
  const url = await local.ready({ install: true });
  assert.deepEqual(gets.map(([range, tag]) => [!!range, tag]), [[false, undefined], [true, '"old"']]);
  assert.equal(await (await fetch(url)).text(), "new");
  assert.equal(local.info().status, "running");
});

test("a page's address works however an agent writes it", () => {
  for (const [page, url] of [["localhost:5173", "http://localhost:5173"], [" LOCALHOST:80/a?b ", "http://LOCALHOST:80/a?b"], [":3000/x", "http://localhost:3000/x"], ["[::1]:8080", "http://[::1]:8080"], ["HTTPS://a.dev", "HTTPS://a.dev"]]) assert.deepEqual([link(page), isUrl(page)], [url, true]);
  for (const page of ["index.html", "my-localhost/index.html", "localhosted.html", "a/http://x.html", undefined, null]) assert.equal(isUrl(page), false, page);
});
