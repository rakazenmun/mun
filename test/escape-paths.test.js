import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-paths-")));
process.env.MUN_HOME = path.join(home, ".mun");
const { runTool } = await import("../src/tools.js");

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

const tool = (s, name, input) => runTool(s.agent, name, input, s.ctx);

test("../ paths ask first", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: "../outside/secret.txt" }), /denied/);
  assert.equal(s.asks.length, 1);
});

test("absolute paths ask first", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: path.join(s.outside, "secret.txt") }), /denied/);
  assert.equal(s.asks.length, 1);
});

test("a link to a folder outside asks first", async () => {
  const s = setup();
  fs.symlinkSync(s.outside, path.join(s.folder, "link"));
  await assert.rejects(tool(s, "read_file", { path: "link/secret.txt" }), /denied/);
  await assert.rejects(tool(s, "write_file", { path: "link/new.txt", content: "x" }), /denied/);
  assert.equal(s.asks.length, 2);
  assert.ok(!fs.existsSync(path.join(s.outside, "new.txt")));
});

test("a link to a file outside asks first", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "secret.txt"), path.join(s.folder, "s.txt"));
  await assert.rejects(tool(s, "edit_file", { path: "s.txt", old: "secret", new: "owned" }), /denied/);
  assert.equal(fs.readFileSync(path.join(s.outside, "secret.txt"), "utf8"), "secret");
});

test("a dangling link can't write a new file outside", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "planted.txt"), path.join(s.folder, "dangle"));
  await assert.rejects(tool(s, "write_file", { path: "dangle", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "planted.txt")));
  assert.equal(s.asks[0]?.target, path.join(s.outside, "planted.txt"));
});

test("a dangling link to a folder can't make files outside", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "newdir"), path.join(s.folder, "dd"));
  await assert.rejects(tool(s, "write_file", { path: "dd/x.txt", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "newdir")));
});

test("a chain of dangling links is followed to the end", async () => {
  const s = setup();
  fs.symlinkSync("two", path.join(s.folder, "one"));
  fs.symlinkSync(path.join(s.outside, "far.txt"), path.join(s.folder, "two"));
  await assert.rejects(tool(s, "write_file", { path: "one", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "far.txt")));
});

test("a link loop gives an error, not a hang", async () => {
  const s = setup();
  fs.symlinkSync("b", path.join(s.folder, "a"));
  fs.symlinkSync("a", path.join(s.folder, "b"));
  await assert.rejects(tool(s, "write_file", { path: "a", content: "x" }), /too many links/);
});

test("lookalike names stay inside", async () => {
  const s = setup();
  for (const name of ["..notes", "．．", "%2e%2e"]) {
    await tool(s, "write_file", { path: `${name}/f.txt`, content: name });
    assert.equal(fs.readFileSync(path.join(s.folder, name, "f.txt"), "utf8"), name);
  }
  assert.equal(s.asks.length, 0);
});

test("network paths are refused before mun touches them", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: "//attacker.example/share/x" }), /Network/);
  await assert.rejects(tool(s, "read_file", { path: "\\\\attacker.example\\share\\x" }), /Network/);
  assert.equal(s.asks.length, 0);
});

test("a folder swapped for a link mid-write doesn't write outside", async () => {
  const s = setup();
  fs.mkdirSync(path.join(s.folder, "sub"));
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = (p, o) => {
    if (String(p) === path.join(s.folder, "sub")) {
      fs.renameSync(p, path.join(s.folder, "sub2"));
      fs.symlinkSync(s.outside, p);
    }
    return mkdir(p, o);
  };
  try {
    await assert.rejects(tool(s, "write_file", { path: "sub/x.txt", content: "x" }), /changed into a link/);
  } finally {
    fs.mkdirSync = mkdir;
  }
  assert.ok(!fs.existsSync(path.join(s.outside, "x.txt")));
});

test("a pipe in the folder gives an error, not a hang", { skip: process.platform === "win32" }, async () => {
  const s = setup();
  execFileSync("mkfifo", [path.join(s.folder, "pipe")]);
  await assert.rejects(tool(s, "read_file", { path: "pipe" }), /isn't a file/);
  await assert.rejects(tool(s, "edit_file", { path: "pipe", old: "a", new: "b" }), /isn't a file/);
  await assert.rejects(tool(s, "write_file", { path: "pipe", content: "b" }));
});

const loose = fs.existsSync(path.join(home, ".MUN"));
test("mun's own files stay closed under another spelling", { skip: !loose }, async () => {
  const s = setup();
  s.agent.folder = home;
  fs.writeFileSync(path.join(home, ".mun", "keys.json"), "[]");
  for (const p of [".mun/keys.json", ".MUN/keys.json", ".Mun/KEYS.json", ".MUN/new.json"]) await assert.rejects(tool(s, "write_file", { path: p, content: "x" }), /denied/, p);
  await assert.rejects(tool(s, "read_file", { path: ".MUN/keys.json" }), /denied/);
  await tool(s, "write_file", { path: "fine.txt", content: "x" });
  assert.equal(fs.readFileSync(path.join(home, ".mun", "keys.json"), "utf8"), "[]");
});
