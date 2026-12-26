import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-back-")));
const home = path.join(top, ".mun");
process.env.MUN_HOME = home;
const undo = await import("../src/undo.js");

const make = (id) => ({ id, folder: fs.mkdtempSync(path.join(top, "f-")) });
const at = (a, p) => path.join(a.folder, p);

function step(a, label, change) {
  const done = undo.watch(a);
  change();
  done(label);
  return undo.list(a.id).at(-1);
}

test("a file over 10 MB that you changed since isn't deleted by Undo", () => {
  const a = make("grown");
  const file = at(a, "data.db");
  const c = step(a, "make it", () => fs.writeFileSync(file, Buffer.alloc(undo.BIG + 1)));
  step(a, "add to it", () => fs.appendFileSync(file, "agent"));
  fs.appendFileSync(file, "yours");
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.throws(() => undo.undo("grown", c.id), /data\.db changed since then, so mun left it alone/);
  assert.equal(fs.statSync(file).size, undo.BIG + 11);
  step(a, "add more", () => fs.appendFileSync(file, "agent"));
  undo.undo("grown", c.id);
  assert.ok(!fs.existsSync(file));
});
