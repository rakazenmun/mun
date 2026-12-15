import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-esc-")));
process.env.MUN_HOME = path.join(home, ".mun");
const { runTool } = await import("../src/tools.js");
const undo = await import("../src/undo.js");

function setup(id) {
  const folder = path.join(home, id, "folder");
  const outside = path.join(home, id, "outside");
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  const agent = { id, name: "Eve", folder, full: false };
  const ctx = { signal: new AbortController().signal, ask: async () => "deny" };
  return { folder, outside, agent, tool: (name, input) => runTool(agent, name, input, ctx) };
}

test("undo won't write through a folder swapped for a link", async () => {
  const s = setup("u1");
  await s.tool("write_file", { path: "d/evil.txt", content: "planted" });
  await s.tool("delete_file", { path: "d/evil.txt" });
  const del = undo.list("u1").at(-1);
  fs.renameSync(path.join(s.folder, "d"), path.join(s.folder, "d2"));
  fs.symlinkSync(s.outside, path.join(s.folder, "d"));
  assert.throws(() => undo.undo("u1", del.id, false), /behind a link/);
  assert.ok(!fs.existsSync(path.join(s.outside, "evil.txt")));
});

test("undo won't delete a file outside through a swapped folder", async () => {
  const s = setup("u2");
  fs.writeFileSync(path.join(s.outside, "keep.txt"), "same");
  await s.tool("write_file", { path: "d/keep.txt", content: "same" });
  const made = undo.list("u2").at(-1);
  fs.renameSync(path.join(s.folder, "d"), path.join(s.folder, "d2"));
  fs.symlinkSync(s.outside, path.join(s.folder, "d"));
  assert.throws(() => undo.undo("u2", made.id, false), /behind a link/);
  assert.equal(fs.readFileSync(path.join(s.outside, "keep.txt"), "utf8"), "same");
});

test("undo won't write through a file swapped for a link", async () => {
  const s = setup("u3");
  await s.tool("write_file", { path: "f.txt", content: "one" });
  await s.tool("write_file", { path: "f.txt", content: "two" });
  const second = undo.list("u3").at(-1);
  fs.rmSync(path.join(s.folder, "f.txt"));
  fs.writeFileSync(path.join(s.outside, "target.txt"), "two");
  fs.symlinkSync(path.join(s.outside, "target.txt"), path.join(s.folder, "f.txt"));
  assert.throws(() => undo.undo("u3", second.id, false));
  assert.equal(fs.readFileSync(path.join(s.outside, "target.txt"), "utf8"), "two");
});

test("undo still works when nothing moved", async () => {
  const s = setup("u4");
  await s.tool("write_file", { path: "a/b.txt", content: "one" });
  await s.tool("write_file", { path: "a/b.txt", content: "two" });
  undo.undo("u4", undo.list("u4").at(-1).id, false);
  assert.equal(fs.readFileSync(path.join(s.folder, "a", "b.txt"), "utf8"), "one");
});
