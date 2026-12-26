import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-far-"));
process.env.MUN_OUT_PORT = "47479";
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const at = { host: "homepc.example.ts.net", origin: "https://homepc.example.ts.net" };
const server = await start({ port: 0, at });
const { port } = server.address();
test.after(() => { server.close(); server.closeAllConnections(); });
const ask = (method, url, { token, body, host = at.host, ...h } = {}) => new Promise((done, fail) => {
  const req = http.request({ host: "127.0.0.1", port, method, path: url, agent: false, headers: { host, "content-type": "application/json", ...(token && { "x-mun-token": token }), ...h } }, (res) => {
    let t = ""; res.on("data", (d) => (t += d)).on("end", () => done({ status: res.statusCode, t }));
  });
  req.on("error", fail); req.end(body && JSON.stringify(body));
});
const doors = [["POST", "/api/search", { q: "hello" }], ["GET", "/api/old"], ["POST", "/api/old/look", {}], ["POST", "/api/old/bring", { ids: [] }], ["GET", "/api/old/abc/0"], ["POST", "/api/old/abc/go", {}], ["DELETE", "/api/old/abc"], ["DELETE", "/api/old"]];
test("a browser needs its own sign-in for old chats and search, and loses them when signed out", async () => {
  for (const [m, u, body] of doors) for (const token of [undefined, "nope", server.token]) assert.equal((await ask(m, u, { body, token })).status, 401, `${m} ${u}`);
  const local = `localhost:${port}`;
  const code = JSON.parse((await ask("POST", "/api/devices/code", { host: local, token: server.token, body: {} })).t).code;
  const key = JSON.parse((await ask("POST", "/api/devices", { body: { code } })).t).token;
  assert.equal((await ask("POST", "/api/search", { token: key, body: { q: "hello" } })).status, 200);
  assert.equal((await ask("GET", "/api/old", { token: key })).status, 200);
  assert.equal((await ask("POST", "/api/search", { token: key, body: { q: "hello" }, origin: "https://evil.example" })).status, 403);
  const { devices } = JSON.parse((await ask("GET", "/api/state", { host: local, token: server.token })).t);
  await ask("DELETE", `/api/devices/${devices[0].id}`, { host: local, token: server.token });
  for (const [m, u, body] of doors) assert.equal((await ask(m, u, { body, token: key })).status, 401, `${m} ${u}`);
});
