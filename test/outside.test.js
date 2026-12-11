import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-outside-"));
const mock = await mockServer();
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = mock.url;
process.env.MUN_OLLAMA_RELEASE = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = (await (await fetch(base)).text()).match(/name="mun-token" content="(\w+)"/)[1];
const api = async (method, url) => (await fetch(base + url, { method, headers: { "x-mun-token": token } })).json();

test.after(() => {
  server.close();
  mock.server.close();
});

test("local models use an ollama that's already running", async () => {
  assert.deepEqual((await api("GET", "/api/keys/local/models")).models, ["qwen3:8b", "tiny:1b"]);
  const local = (await api("GET", "/api/state")).local;
  assert.equal(local.status, "outside");
  assert.equal(local.url, mock.url);
  assert.equal(local.installed, false);
  assert.ok(!fs.existsSync(path.join(home, "ollama")));
});
