import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cookie-"));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const link = `${base}/?k=${server.token}`;

test.after(() => server.close());

test("a server on another localhost port can't use the cookie the browser sends it", async () => {
  const page = await fetch(link);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  const [name, value] = cookie.split("=");
  assert.equal(name, "mun");
  assert.ok(value.length > 20);
  assert.ok(!cookie.includes(server.token));
  for (const url of ["/", "/index.html", `/?k=${value}`]) {
    const res = await fetch(base + url, { headers: { cookie } });
    assert.equal(res.status, 401, url);
    assert.ok(!(await res.text()).includes(server.token), url);
  }
  for (const headers of [{ cookie }, { cookie, "x-mun-token": value }, { "x-mun-token": value }]) {
    assert.equal((await fetch(`${base}/api/state`, { headers })).status, 401);
    assert.equal((await fetch(`${base}/api/agents`, { method: "POST", headers, body: "{}" })).status, 401);
    assert.equal((await fetch(`${base}/api/events?token=${value}`, { headers })).status, 401);
  }
});

test("no other page can put mun in a frame", async () => {
  assert.match((await fetch(link)).headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("mun's own link opens it as often as you like, and an old one says what to do", async () => {
  for (let i = 0; i < 2; i++) assert.ok((await (await fetch(link)).text()).includes(server.token));
  const old = await fetch(`${base}/?k=${"a".repeat(48)}`);
  assert.equal(old.status, 401);
  assert.match(await old.text(), /Open mun from its own link/);
});
