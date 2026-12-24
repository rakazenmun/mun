import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-edit-"));
const { runTool } = await import("../src/tools.js");
const undo = await import("../src/undo.js");

test("edit_file swaps exact text and can be undone", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mun-edit-f-"));
  const agent = { id: "e1", folder };
  const file = path.join(folder, "a.js");
  fs.writeFileSync(file, "let a = 1;\nlet b = 1;\n");
  const run = (input) => runTool(agent, "edit_file", { path: "a.js", ...input }, {});
  await assert.rejects(run({ old: "= 1", new: "= 2" }), /appears 2 times/);
  await assert.rejects(run({ old: "nope", new: "x" }), /Couldn't find old/);
  const out = await run({ old: "let a = 1;", new: "let a = $&2;" });
  assert.equal(out.output, "Changed 1 place in a.js, line 1.");
  assert.equal(fs.readFileSync(file, "utf8"), "let a = $&2;\nlet b = 1;\n");
  assert.equal((await run({ old: "let", new: "const", all: true })).output, "Changed 2 places in a.js.");
  assert.equal(fs.readFileSync(file, "utf8"), "const a = $&2;\nconst b = 1;\n");
  const changes = undo.list("e1");
  assert.equal(changes.length, 2);
  undo.undo("e1", changes[1].id, false);
  assert.equal(fs.readFileSync(file, "utf8"), "let a = $&2;\nlet b = 1;\n");
});

test("write_file counts lines without the last line break", async () => {
  const agent = { id: "e2", folder: fs.mkdtempSync(path.join(os.tmpdir(), "mun-edit-f-")) };
  const write = (content) => runTool(agent, "write_file", { path: "b.css", content }, {});
  assert.equal((await write("a{}\nb{}\n")).note, "new · 2 lines");
  assert.equal((await write("a{}")).note, "edit · 1 line");
  assert.equal((await write("a{}\nb{}")).output, "Replaced b.css (2 lines).");
});
