import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, execFileSync } from "node:child_process";

const skip = process.platform === "win32";
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-gone-")));
const asset = process.platform === "darwin" ? "ollama-darwin.tgz" : process.arch === "arm64" ? "ollama-linux-arm64.tar.zst" : "ollama-linux-amd64.tar.zst";
const server = `#!/usr/bin/env node
const [host, port] = process.env.OLLAMA_HOST.split(":");
require("node:http").createServer((q, r) => r.end("{}")).listen(port, host);
`;

function pack(program) {
  const dir = fs.mkdtempSync(path.join(home, "pack-"));
  fs.mkdirSync(path.join(dir, "bin"));
  fs.writeFileSync(path.join(dir, "bin", "ollama"), program, { mode: 0o755 });
  const zst = asset.endsWith(".zst");
  const tar = execFileSync("tar", [zst ? "-cf" : "-czf", "-", "-C", dir, "bin"]);
  return zst ? zlib.zstdCompressSync(tar) : tar;
}

let data = Buffer.from("x");
let gets = 0;
const release = http.createServer((req, res) => {
  if (!req.url.endsWith(asset)) return res.writeHead(404).end();
  if (req.method === "GET") gets++;
  res.writeHead(200, { "content-length": data.length }).end(data);
});
await new Promise((ok) => release.listen(0, "127.0.0.1", ok));

const spare = () => new Promise((ok) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => ok(port));
  });
});
const port = await spare();
let app;
const open = (tags) => new Promise((ok) => {
  app = http.createServer((q, r) => r.end(JSON.stringify({ models: tags.map((name) => ({ name })) }))).listen(port, "127.0.0.1", ok);
});
const close = () => new Promise((ok) => {
  app.close(ok);
  app.closeAllConnections();
});

Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: `http://127.0.0.1:${port}`, MUN_OLLAMA_RELEASE: `http://127.0.0.1:${release.address().port}` });
const local = await import("../src/local.js");
const store = await import("../src/store.js");
const { print } = await import("../src/procs.js");
const { explain } = await import("../src/errors.js");
const bin = path.join(home, "ollama", "app", "bin", "ollama");

test.after(() => {
  local.stop();
  app?.closeAllConnections();
  app?.close();
  release.closeAllConnections();
  release.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("an Ollama app opened after mun is found, and one that's closed is missed", async () => {
  await local.look();
  assert.equal(local.info().status, "off");
  await open(["mine:1b"]);
  await local.look();
  assert.equal(local.info().status, "outside");
  await close();
  const err = await local.ready().catch((e) => e);
  assert.equal(err.message, `Ollama isn't running at http://127.0.0.1:${port}.`);
  assert.match(err.fix, /^Open the Ollama app/);
  assert.equal(local.info().status, "off");
  await open(["mine:1b"]);
  assert.equal(await local.ready(), `http://127.0.0.1:${port}`);
  await close();
});

test("a full disk says so at once and doesn't blame the internet", { skip }, async () => {
  const real = fs.writeSync;
  fs.writeSync = (...a) => {
    if (Buffer.isBuffer(a[1]) || a[1] instanceof Uint8Array) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" });
    return real(...a);
  };
  gets = 0;
  try {
    await assert.rejects(local.ready({ install: true }), /^Error: Your disk is full/);
  } finally {
    fs.writeSync = real;
  }
  assert.equal(gets, 1);
  assert.equal(local.info().status, "error");
});

test("an Ollama this computer won't run is an error and doesn't end mun", { skip }, async () => {
  data = pack("#!/no/such/program\n");
  await assert.rejects(local.ready({ install: true }), /This computer didn't let Ollama run \(E\w+\)/);
  assert.equal(local.info().status, "error");
  await assert.rejects(local.ready(), /didn't let Ollama run/);
});

test("an Ollama left from before that dies is started again", { skip }, async () => {
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, server, { mode: 0o755 });
  const at = await spare();
  const old = spawn(process.execPath, ["-e", server.split("\n").slice(1).join("\n")], { env: { ...process.env, OLLAMA_HOST: `127.0.0.1:${at}` }, stdio: "ignore" });
  const died = new Promise((ok) => old.on("exit", ok));
  for (let i = 0; i < 200 && !(await fetch(`http://127.0.0.1:${at}`).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 50));
  store.save("ollama-serve.json", { pid: old.pid, port: at, at: Date.now(), print: print(old.pid) });
  assert.equal(await local.ready(), `http://127.0.0.1:${at}`);
  old.kill("SIGKILL");
  await died;
  const url = await local.ready();
  assert.notEqual(url, `http://127.0.0.1:${at}`);
  assert.ok((await fetch(url)).ok);
  const why = explain(new Error("unknown model architecture: 'x'"), { provider: "ollama", local: true }, "new:4b");
  assert.match(`${why.line} ${why.fix}`, /newer Ollama than the one mun downloaded\. Quit mun, delete .*ollama, open mun again and download new:4b/);
  local.stop();
});

test("agents keep the models mun downloaded when the Ollama app comes along", { skip }, async () => {
  for (let i = 0; i < 100 && local.info().status !== "off"; i++) await new Promise((r) => setTimeout(r, 50));
  await open(["other:1b"]);
  assert.equal(await local.ready(), `http://127.0.0.1:${port}`, "no agent needs mun's own yet");
  await close();
  await local.look();
  const dir = path.join(home, "models", "manifests", "registry.ollama.ai");
  for (const f of ["library/qwen/4b", "someone/tuned/latest"]) {
    fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), "{}");
  }
  store.addAgent({ keyId: "local", name: "Ann", model: "qwen:4b" });
  store.addAgent({ keyId: "local", name: "Bob", model: "someone/tuned" });
  store.addAgent({ keyId: "local", name: "Cy", model: "other:1b" });
  await open(["other:1b"]);
  const url = await local.ready();
  assert.equal(local.info().status, "running");
  assert.notEqual(url, `http://127.0.0.1:${port}`);
  await close();
});

test("an Ollama on another port is found by what its owner set", () => {
  for (const [set, url] of [["127.0.0.1:11500", "http://127.0.0.1:11500"], [":11500", "http://127.0.0.1:11500"], ["0.0.0.0:11500", "http://127.0.0.1:11500"], ["http://localhost:11500/", "http://127.0.0.1:11500"], ["[::1]:9", "http://[::1]:9"], ["0.0.0.0", ""], ["192.168.1.5:11434", ""], ["https://a.dev:443", ""], ["", ""], [undefined, ""]]) assert.equal(local.moved(set), url, String(set));
});
