import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-rules-")));
process.env.MUN_HOME = path.join(home, ".mun");
const { runTool } = await import("../src/tools.js");
const broker = await import("../src/broker.js");
const store = await import("../src/store.js");

let n = 0;
function setup() {
  const root = path.join(home, `case-${++n}`);
  const folder = path.join(root, "folder");
  const outside = path.join(root, "outside");
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  const agent = { id: `a${n}`, name: "Eve", folder, full: false };
  const asks = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asks.push(req), "deny") };
  return { root, folder, outside, agent, asks, ctx };
}

test("allow always to list a folder doesn't allow writing in it", async () => {
  const s = setup();
  const req = broker.ask(s.agent, { kind: "path", target: s.outside, act: "list" });
  broker.answer(broker.list().at(-1).id, "always");
  await req;
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "a"), "list"), true);
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "secret.txt"), "write"), false);
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "secret.txt"), "delete"), false);
  assert.equal(broker.allowed(s.agent, "path", s.outside + "-other/x", "list"), false);
});

test("an old rule with no action only covers looking", () => {
  const s = setup();
  store.addRule(s.agent.id, { kind: "path", target: s.outside });
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "secret.txt"), "read"), true);
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "secret.txt"), "write"), false);
});

test("tools tell the broker what they want to do", async () => {
  const s = setup();
  const p = path.join(s.outside, "secret.txt");
  await assert.rejects(tool(s, "list_files", { path: s.outside }));
  await assert.rejects(tool(s, "read_file", { path: p }));
  await assert.rejects(tool(s, "write_file", { path: p, content: "x" }));
  await assert.rejects(tool(s, "edit_file", { path: p, old: "s", new: "x" }));
  await assert.rejects(tool(s, "delete_file", { path: p }));
  assert.deepEqual(s.asks.map((a) => a.act), ["list", "read", "write", "write", "delete"]);
});

const tool = (s, name, input) => runTool(s.agent, name, input, s.ctx);

test("allow always never covers mun's own data", () => {
  const s = setup();
  store.addRule(s.agent.id, { kind: "path", target: home, act: "read" });
  assert.equal(broker.allowed(s.agent, "path", path.join(s.outside, "secret.txt"), "read"), true);
  assert.equal(broker.allowed(s.agent, "path", path.join(store.home, "keys.json"), "read"), false);
  assert.equal(broker.allowed(s.agent, "path", path.join(store.home, "plugins", "x", "main.js"), "write"), false);
});

test("a folder that holds mun's data still asks before touching it", async () => {
  const s = setup();
  fs.writeFileSync(path.join(store.home, "keys.json"), "[]");
  const agent = { ...s.agent, folder: home };
  await assert.rejects(runTool(agent, "read_file", { path: ".mun/keys.json" }, s.ctx), /denied/);
  assert.equal(s.asks.length, 1);
  const inMun = { ...s.agent, folder: path.join(store.home, "sandboxes", "eve") };
  fs.mkdirSync(inMun.folder, { recursive: true });
  await runTool(inMun, "write_file", { path: "a.txt", content: "a" }, s.ctx);
  assert.equal(s.asks.length, 1);
});
