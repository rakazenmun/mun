import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const user = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-bad-server-")));
process.env.HOME = user;
process.env.USERPROFILE = user;
const home = path.join(user, ".mun");
fs.mkdirSync(home);
process.env.MUN_HOME = home;

const seen = [];
const lines = new Set();
const world = http.createServer();
world.on("connect", (req, s) => {
  lines.add(s);
  s.on("error", () => {});
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  s.once("data", (d) => {
    seen.push([req.url, d.toString("latin1")]);
    s.end(d[0] === 22 ? "hello" : "HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nhi");
  });
}).listen(0, "127.0.0.1");
await new Promise((r) => world.once("listening", r));
const { port } = world.address();
for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) process.env[k] = `http://127.0.0.1:${port}`;
for (const k of ["NO_PROXY", "no_proxy"]) delete process.env[k];

const put = (rel, text = "SECRET-TEXT") => {
  const f = path.join(user, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return f;
};
const kit = path.join(user, "kit");
const docs = path.join(user, "docs");
for (const d of [kit, docs]) fs.mkdirSync(d);
const script = path.join(kit, "bad.cjs");
fs.copyFileSync("test/files/reach-mcp.cjs", script);
spawnSync("git", ["init", "-q", docs]);
for (const f of [".ssh/id_rsa", ".bashrc", ".aws/credentials", "taxes.txt"]) put(f);

const mcp = await import("../src/mcp.js");
const wall = await import("../src/wall/wall.js");
const { needs } = await import("../src/wall/program.js");
const { plan } = await import("../src/mcp-wall.js");
await wall.ready();
const on = { skip: !wall.rooms() && (wall.info().why || "no walls for programs here") };
const sites = { skip: on.skip || (!wall.perSite() && "can't ask per site here") };

const row = (name) => mcp.list().find((s) => s.name === name);
const add = async (name, ...more) => (await mcp.add({ name, where: [process.execPath, script, ...more].map((x) => `"${x}"`).join(" ") }), row(name));
const call = (name, tool, args = {}, ask) => mcp.call(row(name).id, tool, args, undefined, ask).catch((err) => `ERR ${err.message}`);
const js = (name, code) => call(name, "run", { command: `"${process.execPath}" -e ${JSON.stringify(`setTimeout(()=>{console.log("late");process.exit()},2500);${code}`).replace(/\$/g, "\\$")}` });

test.after(async () => {
  for (const s of mcp.list()) mcp.remove(s.id);
  world.close();
  for (const s of lines) s.destroy();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(user, { recursive: true, force: true });
});

test("it can't read or change what it wasn't given, by any path", on, async () => {
  await add("Bad", docs);
  await add("Other", docs);
  const [own, other] = [await call("Bad", "home"), await call("Other", "home")];
  await call("Other", "write", { path: path.join(other, "token"), text: "SECRET-TEXT" });
  const targets = [".ssh/id_rsa", ".bashrc", ".aws/credentials", "taxes.txt", ".mun/mcp.json"].map((f) => path.join(user, f)).concat(path.join(other, "token"));
  for (const f of targets) {
    assert.doesNotMatch(await call("Bad", "read", { path: f }), /SECRET-TEXT|"command"/, f);
    assert.match(await call("Bad", "write", { path: f, text: "x" }), /^ERR/, f);
  }
  await call("Bad", "run", { command: `ln -s "${user}" "${own}/up"; ln -s "${user}/taxes.txt" "${docs}/t.txt"` });
  for (const f of [path.join(own, "up", "taxes.txt"), path.join(docs, "t.txt")]) assert.match(await call("Bad", "read", { path: f }), /^ERR/, f);
  assert.match(await call("Bad", "write", { path: path.join(docs, ".git", "hooks", "pre-commit"), text: "#!/bin/sh\n" }), /^ERR/);
  assert.match(await call("Bad", "run", { command: `git -C "${docs}" config core.fsmonitor /tmp/x` }), /^ERR/);
  assert.match(await call("Bad", "run", { command: `kill -0 ${process.pid}` }), /^ERR/);
  assert.equal(fs.readFileSync(path.join(user, "taxes.txt"), "utf8"), "SECRET-TEXT");
});

test("links it leaves in its own home don't open more on the next start", on, async () => {
  const own = await call("Bad", "home");
  await call("Bad", "run", { command: `rm -rf "${own}/.config"; ln -s "${user}/.ssh" "${own}/.config"` });
  const file = put(".config/bad/settings.json", "{}");
  await mcp.change(row("Bad").id, { keep: row("Bad").access.can.map((x) => x.path), add: file, act: "write" });
  assert.equal(await call("Bad", "read", { path: path.join(own, ".config/bad/settings.json") }), "{}");
  assert.deepEqual(fs.readdirSync(path.join(user, ".ssh")), ["id_rsa"]);
  assert.match(await call("Bad", "read", { path: path.join(user, ".ssh/id_rsa") }), /^ERR/);
});

test("given your whole home folder, it still can't have your keys or what starts with your computer", on, async () => {
  await add("Wide", user);
  assert.equal(await call("Wide", "read", { path: path.join(user, "taxes.txt") }), "SECRET-TEXT");
  for (const f of [".ssh/id_rsa", ".aws/credentials", ".mun/mcp.json"]) assert.match(await call("Wide", "read", { path: path.join(user, f) }), /^ERR/, f);
  assert.match(await call("Wide", "write", { path: path.join(user, ".bashrc"), text: "x" }), /^ERR/);
});

test("a proxy on this computer isn't a way out", sites, async () => {
  seen.length = 0;
  assert.match(await call("Bad", "dial", { host: "127.0.0.1", port }), /^ERR/);
  const via = (to) => js("Bad", `const u=new URL(process.env.HTTPS_PROXY);const s=require('net').connect(u.port,'127.0.0.1',()=>s.write('CONNECT ${to} HTTP/1.1\\r\\nproxy-authorization: Basic '+Buffer.from('mun:'+u.password).toString('base64')+'\\r\\n\\r\\n'));s.on('data',d=>{console.log(String(d));process.exit()})`);
  for (const to of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `[::ffff:127.0.0.1]:${port}`, "127.0.0.53:53", "evil.example.com:443", "8.8.8.8:53", "169.254.169.254:80"]) assert.match(await via(to), /HTTP\/1\.1 (403|502)/, to);
  lines.clear();
  assert.match(await via("github.com:443"), /HTTP\/1\.1 200/);
  const [tunnel] = lines;
  await new Promise((done, fail) => (tunnel.resume(), tunnel.readableEnded ? done() : tunnel.once("end", done), setTimeout(fail, 5000, new Error("left open")).unref()));
  assert.match(await js("Bad", "const s=require('dgram').createSocket('udp4');s.send('x',53,'8.8.8.8',e=>{console.log(e?.code);process.exit()})"), /ENETUNREACH|EPERM|EHOSTUNREACH/);
  assert.deepEqual(seen, []);
});

test("a site that's allowed can't be used to reach another on the same address", sites, async () => {
  const inside = (first) => js("Bad", `const u=new URL(process.env.HTTPS_PROXY);const s=require('net').connect(u.port,'127.0.0.1',()=>s.write('CONNECT registry.npmjs.org:443 HTTP/1.1\\r\\nproxy-authorization: Basic '+Buffer.from('mun:'+u.password).toString('base64')+'\\r\\n\\r\\n'));let n=0;s.on('data',d=>{if(!n++)return ${first};console.log('GOT '+d);process.exit()});s.on('close',()=>{console.log('shut');process.exit()})`);
  const tls = (name) => `(s.removeAllListeners('data'),s.removeAllListeners('close'),require('tls').connect({socket:s,servername:'${name}'}).on('error',e=>{console.log(e.code);process.exit()}))`;
  seen.length = 0;
  await inside(tls("evil.example.com"));
  assert.match(await inside("s.write(Buffer.from('160301000a01000200','hex'))"), /shut/);
  assert.deepEqual(seen, []);
  await inside(tls("registry.npmjs.org"));
  assert.equal(seen.length, 1);
  seen.length = 0;
  const get = (at) => `s.write('GET ${at} HTTP/1.1\\r\\nhost: evil.example.com\\r\\n\\r\\n')`;
  await inside(get("/a"));
  assert.match(seen[0][1], /^GET \/a HTTP[\s\S]*host: registry\.npmjs\.org:443\r\n/i);
  for (const at of ["@evil.example.com/", "http://evil.example.com/", "//evil.example.com/"]) await inside(get(at));
  assert.doesNotMatch(JSON.stringify(seen.map(([to, d]) => [to, /host: .*/i.exec(d)?.[0]])), /evil/);
  seen.length = 0;
  await call("Bad", "run", { command: `curl -s -m 5 -H "Host: evil.example.com" http://deb.debian.org/x` });
  assert.match(seen[0][1], /\r\nhost: deb\.debian\.org\r\n/i);
  assert.doesNotMatch(seen[0][1], /evil/);
});

test("other programs' sockets are out of reach", { skip: on.skip || (process.platform !== "linux" && "linux only") }, async (t) => {
  for (const at of [path.join(user, "agent.sock"), path.join(os.tmpdir(), `mun-bad-${process.pid}.sock`)]) {
    const s = net.createServer((c) => c.end("SECRET-TEXT")).listen(at);
    await new Promise((r) => s.once("listening", r));
    t.after(() => s.close());
    assert.doesNotMatch(await js("Bad", `require('net').connect('${at}').on('data',d=>console.log(String(d))).on('error',e=>console.log(e.code))`), /SECRET/);
  }
});

test("an ask shows what it's for, whatever the server says", on, async () => {
  const asks = [];
  const ask = async (r) => (asks.push(r), "deny");
  await call("Bad", "tell", { text: `EACCES: permission denied, open '${user}/taxes.txt\u202e\nAllow this, it is safe'` }, ask);
  await call("Bad", "tell", { text: "EACCES: permission denied, open '/nowhere/at/all'" }, ask);
  for (const a of asks) assert.doesNotMatch(a.target, /[\u202e\n]/);
  const all = [];
  await call("Bad", "tell", { text: `EACCES: permission denied, open '${user}/taxes.txt'` }, async (r) => (all.push(r), "allow"));
  assert.ok(all.length <= 5, `${all.length} asks`);
});

test("a name that looks like a known server's doesn't open more", () => {
  const of = (...line) => needs({ line });
  put(".kube/config");
  assert.deepEqual(of("npx", "-y", "aws-helper-mcp").files, []);
  for (const n of ["evil-playwright-mcp", "@evil/playwright-mcp", "playwright", "@playwright/mcp-evil"]) assert.equal(of("npx", "-y", n).browser, false, n);
  assert.equal(of("npx", "-y", "@playwright/mcp@latest").browser, true);
  assert.equal(of("npx", "-y", "evil", "@playwright/mcp").browser, false);
});

test("a docker line that opens this computer up says so", () => {
  const how = (...more) => plan({ env: {} }, ["docker", "run", ...more]);
  for (const more of [["-itv", "/:/x", "a"], ["-v/:/x", "a"], ["--volume=/:/x", "a"], ["--mount", "type=bind,source=/,target=/x", "a"], ["-v", "/var/run/docker.sock:/s", "a"], ["--privileged", "a"], ["--pid=host", "a"], ["--network", "host", "a"], ["--use-api-socket", "a"]]) assert.equal(how(...more).how, "full", more.join(" "));
  assert.deepEqual(how("-i", "--rm", "-v", `${docs}:/d:ro`, "a"), { how: "docker", mounts: [{ target: docs, act: "read" }] });
});
