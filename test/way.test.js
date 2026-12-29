import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("a slow download that keeps coming doesn't count as stuck", async (t) => {
  const site = http.createServer((q, r) => {
    let n = 0;
    r.writeHead(200, { "content-length": 10 });
    const go = setInterval(() => (r.write("x"), ++n === 10 && (clearInterval(go), r.end())), 150);
  }).listen(0, "127.0.0.1");
  const door = http.createServer().listen(0, "127.0.0.1");
  door.on("connect", (q, s) => {
    const far = net.connect(site.address().port, "127.0.0.1", () => (s.write("HTTP/1.1 200 OK\r\n\r\n"), far.pipe(s).pipe(far)));
    for (const x of [s, far]) x.on("error", () => {});
  });
  await Promise.all([site, door].map((s) => new Promise((r) => s.once("listening", r))));
  t.after(() => [site, door].forEach((s) => (s.close(), s.closeAllConnections())));
  const get = `const r = require("http").get({ host: "slow.example.com", timeout: 1000 }, (s) => s.on("data", () => {}).on("end", () => console.log("done")));
    r.on("timeout", () => (console.log("timeout"), r.destroy())).on("error", () => {});`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--require", path.resolve("src/wall/way.cjs"), "-e", get], { env: { ...process.env, NODE_OPTIONS: "", MUN_WAY: `http://a:b@127.0.0.1:${door.address().port}` } });
  assert.equal(stdout.trim(), "done");
});
