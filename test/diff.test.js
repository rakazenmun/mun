import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-diff-"));
const { diff } = await import("../src/diff.js");
const undo = await import("../src/undo.js");

test("diff shows changed lines with a little around them", () => {
  const a = Array.from({ length: 12 }, (_, i) => `${i + 1}`).join("\n") + "\n";
  const b = a.replace("2\n", "X\n").replace("11\n", "Y\n");
  assert.deepEqual(diff(a, b).map((l) => l.t + (l.text ?? "")), [" 1", "-2", "+X", " 3", " 4", " 5", "gap", " 8", " 9", " 10", "-11", "+Y", " 12"]);
  assert.deepEqual(diff("", "one\n"), [{ t: "+", text: "one", a: null, b: 1 }]);
  assert.deepEqual(diff("same\n", "same\n"), []);
});

test("each change keeps both versions so its lines can be shown", async () => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-diff-f-")));
  const agent = { id: "d1", folder };
  const file = path.join(folder, "a.txt");
  fs.writeFileSync(file, "hi\nthere\n");
  let done = undo.track(agent, "edit_file", "a.txt", file, "a.txt");
  fs.writeFileSync(file, "hi\nyou\n");
  done();
  done = undo.track(agent, "write_file", "a.txt", file, "a.txt");
  fs.writeFileSync(file, "bye\n");
  done();
  const [first, second] = undo.list("d1");
  assert.deepEqual(undo.lines("d1", first.id, 0).lines.map((l) => l.t + l.text), [" hi", "-there", "+you"]);
  assert.deepEqual(undo.lines("d1", second.id, 0).lines.map((l) => l.t + l.text), ["-hi", "-you", "+bye"]);
  fs.writeFileSync(path.join(folder, "b.bin"), Buffer.from([1, 0, 2]));
  const ran = await undo.watch(agent);
  fs.writeFileSync(path.join(folder, "b.bin"), Buffer.from([1, 0, 3]));
  await ran("touch b.bin");
  assert.match(undo.lines("d1", undo.list("d1")[2].id, 0).note, /isn't a text file/);
  assert.throws(() => undo.lines("d1", "nope", 0), /That change is gone/);
});

test("a very long file with edits far apart still compares", () => {
  const a = Array.from({ length: 60000 }, (_, i) => `line ${i}`);
  const b = [...a];
  for (const i of [5, 15000, 30000, 59990]) b[i] = `new ${i}`;
  b.splice(40000, 0, "one more", "and more");
  const out = diff(a.join("\n"), b.join("\n"));
  assert.deepEqual(out.filter((l) => l.t === "+").map((l) => [l.text, l.b]), [["new 5", 6], ["new 15000", 15001], ["new 30000", 30001], ["one more", 40001], ["and more", 40002], ["new 59990", 59993]]);
  assert.equal(out.filter((l) => l.t === "-").length, 4);
});
