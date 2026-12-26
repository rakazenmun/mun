import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { mockServer } from "./mock.js";

const win = process.platform === "win32";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-light-"));
const calls = path.join(home, "calls.txt");
const fake = path.join(home, "engine.sh");
fs.writeFileSync(fake, `#!/bin/sh
echo "$*" >> "${calls}"
case "$1" in
  ps) case "$*" in *-a*) ;; *) printf 'aaa\\tmun-old-1\\n' ;; esac ;;
  stats) printf 'aaa\\t64MiB / 1GiB\\n' ;;
esac
exit 0
`, { mode: 0o755 });
Object.assign(process.env, { MUN_HOME: home, MUN_BOX_ENGINE: fake, MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_RELEASES_URL: "http://127.0.0.1:9" });

const libs = [];
registerHooks?.({
  load(url, context, next) {
    const lib = /node_modules\/((?:@[\w-]+\/)?[\w-]+)/.exec(url)?.[1];
    if (lib && !libs.includes(lib)) libs.push(lib);
    return next(url, context);
  },
});

mock.timers.enable({ apis: ["setInterval"] });
const store = await import("../src/store.js");
const { start } = await import("../src/server.js");
const box = await import("../src/box.js");
const { provider } = await import("../src/providers/index.js");
const ai = await mockServer();
const server = await start({ port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (method, url) => (await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" } })).json();
const counted = () => fs.readFileSync(calls, "utf8").split("\n").filter((l) => l.startsWith("stats")).length;

test.after(() => {
  ai.server.close();
  server.close();
  setTimeout(() => process.exit(), 200).unref();
});

test("mun starts without the AI and MCP libraries and loads one when its key is used", { skip: !registerHooks && "needs Node 22.15" }, async () => {
  const heavy = ["openai", "@google/genai", "@anthropic-ai/sdk", "@modelcontextprotocol/sdk", "zod"];
  assert.deepEqual(libs.filter((l) => heavy.includes(l)), []);
  const id = store.addKey({ provider: "anthropic", secret: "sk-ant-light-1", url: ai.url });
  assert.ok((await provider(store.getKey(id)).models()).length);
  assert.deepEqual(libs.filter((l) => heavy.includes(l)), ["@anthropic-ai/sdk"]);
});

test("boxes are counted when someone looks, not all day", { skip: win && "the fake engine is a shell script" }, async () => {
  store.setSettings({ boxes: true });
  await box.ready();
  await box.measure();
  const at = counted();
  for (let i = 0; i < 60; i++) mock.timers.tick(60000);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(counted(), at);

  const now = Date.now;
  Date.now = () => now() + 10000;
  try {
    const m = await api("GET", "/api/memory");
    assert.deepEqual(m.boxes, [{ name: "mun-old-1", size: 64 * 1024 ** 2 }]);
    assert.equal(counted(), at + 1);
    await api("POST", "/api/box/look");
    assert.equal(counted(), at + 1);
  } finally {
    Date.now = now;
  }
});

test("a box that started after the last count still stops when mun closes", { skip: win && "the fake engine is a shell script" }, async () => {
  const folder = path.join(home, "work");
  fs.mkdirSync(folder);
  await box.run({ id: "new1", name: "New", folder }, "true");
  assert.ok(!box.info().boxes.some((b) => b.name.startsWith("mun-new1-")));
  box.shutdown();
  const stopped = () => fs.readFileSync(calls, "utf8").split("\n").filter((l) => l.startsWith("stop "));
  for (let i = 0; i < 50 && stopped().length < 2; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(stopped().some((l) => l.includes("mun-new1-")), stopped().join("\n"));
  assert.ok(stopped().some((l) => l.includes("mun-old-1")), stopped().join("\n"));
});
