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

test("edit_file keeps every other letter of a file that isn't UTF-8", async () => {
  const agent = { id: "e3", folder: fs.mkdtempSync(path.join(os.tmpdir(), "mun-edit-f-")) };
  const file = path.join(agent.folder, "a.txt");
  const run = (name, input) => runTool(agent, name, { path: "a.txt", ...input }, {});
  const save = (data) => fs.writeFileSync(file, data);
  const hex = () => fs.readFileSync(file).toString("hex");

  const all = Buffer.from([...Array(256).keys()].filter((b) => b !== 0));
  save(Buffer.concat([Buffer.from("caf\xe9 \x96 5\x80\nend\n", "latin1"), all]));
  assert.ok((await run("read_file")).output.startsWith("café – 5€\nend\n"));
  await run("edit_file", { old: "café", new: "thé" });
  assert.equal(hex(), Buffer.concat([Buffer.from("th\xe9 \x96 5\x80\nend\n", "latin1"), all]).toString("hex"));
  const was = hex();
  await assert.rejects(run("edit_file", { old: "end", new: "đủ" }), /old Windows encoding that has no đ ủ/);
  assert.equal(hex(), was);

  save(Buffer.from("\ufeffone\r\ntwo é\r\n", "utf16le"));
  assert.equal((await run("read_file")).output, "\ufeffone\r\ntwo é\r\n");
  assert.match((await run("search_files", { query: "two" })).output, /2: two é/);
  await run("edit_file", { old: "one", new: "một" });
  assert.equal(hex(), Buffer.from("\ufeffmột\r\ntwo é\r\n", "utf16le").toString("hex"));

  save(Buffer.concat([Buffer.from("tiếng Việt\nend\n"), Buffer.from([0xff])]));
  const mixed = hex();
  assert.match((await run("read_file")).output, /^tiếng Việt/);
  await assert.rejects(run("edit_file", { old: "end", new: "END" }), /isn't text/);
  assert.equal(hex(), mixed);

  save("\ufefftiếng Việt\n");
  await run("edit_file", { old: "Việt", new: "Anh" });
  assert.equal(hex(), Buffer.from("\ufefftiếng Anh\n").toString("hex"));
});
