import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-long-"));
process.env.MUN_HOME = home;
const undo = await import("../src/undo.js");

const make = (id) => ({ id, folder: fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-f-"))) });
const kept = (id) => {
  const dir = path.join(home, "agents", id, "undo", "blobs");
  return fs.readdirSync(dir).reduce((n, b) => n + fs.statSync(path.join(dir, b)).size, 0);
};

test("a folder mun can't read doesn't stop commands", () => {
  const a = make("u1");
  fs.mkdirSync(path.join(a.folder, "locked"));
  fs.writeFileSync(path.join(a.folder, "secret.txt"), "x");
  const { readdirSync, readFileSync } = fs;
  const no = () => {
    throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  };
  fs.readdirSync = (d, ...x) => (String(d).endsWith("locked") ? no() : readdirSync(d, ...x));
  fs.readFileSync = (f, ...x) => (String(f).endsWith("secret.txt") ? no() : readFileSync(f, ...x));
  try {
    const done = undo.watch(a);
    fs.writeFileSync(path.join(a.folder, "new.txt"), "made");
    done("make new.txt");
  } finally {
    Object.assign(fs, { readdirSync, readFileSync });
  }
  assert.deepEqual(undo.list("u1")[0].files.map((f) => f.show), ["new.txt"]);
});

test("a big log that every command adds to doesn't fill the disk", () => {
  const a = make("u2");
  const log = path.join(a.folder, "app.log");
  fs.writeFileSync(log, "x".repeat(9e6));
  for (let i = 0; i < 70; i++) {
    const done = undo.watch(a);
    fs.appendFileSync(log, `line ${i}\n`);
    done(`step ${i}`);
  }
  assert.ok(kept("u2") <= undo.SPACE + 1e7, `${kept("u2")}`);
  const all = undo.list("u2");
  assert.ok(all.length > 40 && all.length < 60, `${all.length}`);
  undo.undo("u2", all.at(-3).id, true);
  assert.ok(fs.readFileSync(log, "utf8").endsWith("line 66\n"));
});

test("a command that changes nothing in a big folder leaves files it can't keep alone", () => {
  const a = make("u3");
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(a.folder, `video${i}.bin`), Buffer.alloc(9.9e6, i));
  fs.writeFileSync(path.join(a.folder, "main.js"), "one");
  const done = undo.watch(a);
  fs.writeFileSync(path.join(a.folder, "main.js"), "two");
  done("edit");
  const [c] = undo.list("u3");
  assert.deepEqual(c.files.map((f) => f.show), ["main.js"]);
  assert.ok(kept("u3") <= undo.SPACE / 2 + 1e7);
  undo.undo("u3", c.id, false);
  assert.equal(fs.readFileSync(path.join(a.folder, "main.js"), "utf8"), "one");
});

test("two quick edits of the same size in a row are both seen", () => {
  const a = make("u4");
  const file = path.join(a.folder, "a.txt");
  fs.writeFileSync(file, "aaa");
  for (const text of ["bbb", "ccc", "ddd"]) {
    const done = undo.watch(a);
    fs.writeFileSync(file, text);
    done(text);
  }
  assert.equal(undo.list("u4").length, 3);
});

test("a file that became a folder, and a folder that became a file, both go back", () => {
  const a = make("swap");
  const at = (p) => path.join(a.folder, p);
  fs.writeFileSync(at("one"), "1");
  fs.mkdirSync(at("two"));
  fs.writeFileSync(at("two/in.txt"), "2");
  const done = undo.watch(a);
  fs.rmSync(at("one"));
  fs.mkdirSync(at("one"));
  fs.writeFileSync(at("one/new.txt"), "x");
  fs.rmSync(at("two"), { recursive: true });
  fs.writeFileSync(at("two"), "y");
  done("swap them");
  const [c] = undo.list(a.id);
  assert.deepEqual(c.files.map((f) => f.show).sort(), ["one", path.join("one", "new.txt"), "two", path.join("two", "in.txt")]);
  undo.undo(a.id, c.id);
  assert.equal(fs.readFileSync(at("one"), "utf8"), "1");
  assert.equal(fs.readFileSync(at("two/in.txt"), "utf8"), "2");
});
