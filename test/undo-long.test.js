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

test("a folder mun can't read doesn't stop commands", async () => {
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
    const done = await undo.watch(a);
    fs.writeFileSync(path.join(a.folder, "new.txt"), "made");
    await done("make new.txt");
  } finally {
    Object.assign(fs, { readdirSync, readFileSync });
  }
  assert.deepEqual(undo.list("u1")[0].files.map((f) => f.show), ["new.txt"]);
});

test("a big log that every command adds to doesn't fill the disk", async () => {
  const a = make("u2");
  const log = path.join(a.folder, "app.log");
  fs.writeFileSync(log, "x".repeat(9e6));
  for (let i = 0; i < 70; i++) {
    const done = await undo.watch(a);
    fs.appendFileSync(log, `line ${i}\n`);
    await done(`step ${i}`);
  }
  assert.ok(kept("u2") <= undo.SPACE + 1e7, `${kept("u2")}`);
  const all = undo.list("u2");
  assert.ok(all.length > 40 && all.length < 60, `${all.length}`);
  undo.undo("u2", all.at(-3).id, true);
  assert.ok(fs.readFileSync(log, "utf8").endsWith("line 66\n"));
});

test("a command that changes nothing in a big folder leaves files it can't keep alone", async () => {
  const a = make("u3");
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(a.folder, `video${i}.bin`), Buffer.alloc(9.9e6, i));
  fs.writeFileSync(path.join(a.folder, "main.js"), "one");
  const done = await undo.watch(a);
  fs.writeFileSync(path.join(a.folder, "main.js"), "two");
  await done("edit");
  const [c] = undo.list("u3");
  assert.deepEqual(c.files.map((f) => f.show), ["main.js"]);
  assert.ok(kept("u3") <= undo.SPACE / 2 + 1e7);
  undo.undo("u3", c.id, false);
  assert.equal(fs.readFileSync(path.join(a.folder, "main.js"), "utf8"), "one");
});

test("two quick edits of the same size in a row are both seen", async () => {
  const a = make("u4");
  const file = path.join(a.folder, "a.txt");
  fs.writeFileSync(file, "aaa");
  for (const text of ["bbb", "ccc", "ddd"]) {
    const done = await undo.watch(a);
    fs.writeFileSync(file, text);
    await done(text);
  }
  assert.equal(undo.list("u4").length, 3);
});

test("a file that became a folder, and a folder that became a file, both go back", async () => {
  const a = make("swap");
  const at = (p) => path.join(a.folder, p);
  fs.writeFileSync(at("one"), "1");
  fs.mkdirSync(at("two"));
  fs.writeFileSync(at("two/in.txt"), "2");
  const done = await undo.watch(a);
  fs.rmSync(at("one"));
  fs.mkdirSync(at("one"));
  fs.writeFileSync(at("one/new.txt"), "x");
  fs.rmSync(at("two"), { recursive: true });
  fs.writeFileSync(at("two"), "y");
  await done("swap them");
  const [c] = undo.list(a.id);
  assert.deepEqual(c.files.map((f) => f.show).sort(), ["one", path.join("one", "new.txt"), "two", path.join("two", "in.txt")]);
  undo.undo(a.id, c.id);
  assert.equal(fs.readFileSync(at("one"), "utf8"), "1");
  assert.equal(fs.readFileSync(at("two/in.txt"), "utf8"), "2");
});

test("undo puts back permissions a command changed", { skip: process.platform === "win32" }, async () => {
  const a = make("u8");
  const at = (n) => path.join(a.folder, n);
  const mode = (n) => (fs.statSync(at(n)).mode & 0o777).toString(8);
  fs.mkdirSync(at("bin"));
  fs.chmodSync(at("bin"), 0o755);
  for (const [n, m] of [["bin/go.sh", 0o755], ["key.pem", 0o600], ["both.sh", 0o644]]) {
    fs.writeFileSync(at(n), n);
    fs.chmodSync(at(n), m);
  }
  fs.writeFileSync(at("big.bin"), Buffer.alloc(undo.BIG + 1));
  fs.chmodSync(at("big.bin"), 0o644);
  const done = await undo.watch(a);
  fs.chmodSync(at("bin/go.sh"), 0o644);
  fs.chmodSync(at("key.pem"), 0o666);
  fs.chmodSync(at("bin"), 0o700);
  fs.chmodSync(at("big.bin"), 0o755);
  fs.writeFileSync(at("both.sh"), "new");
  fs.chmodSync(at("both.sh"), 0o777);
  await done("chmod");
  const [c] = undo.list("u8");
  assert.deepEqual(c.files.map((f) => f.show).sort(), ["big.bin", "bin", path.join("bin", "go.sh"), "both.sh", "key.pem"].sort());
  assert.deepEqual(undo.lines("u8", c.id, c.files.findIndex((f) => f.show === "key.pem")), { note: "Only its permissions changed." });
  fs.chmodSync(at("key.pem"), 0o400);
  assert.throws(() => undo.undo("u8", c.id), /key.pem changed since then/);
  fs.chmodSync(at("key.pem"), 0o666);
  assert.deepEqual(undo.undo("u8", c.id), { done: 1, skipped: [] });
  assert.deepEqual(["bin", "bin/go.sh", "key.pem", "big.bin", "both.sh"].map(mode), ["755", "755", "600", "644", "644"]);
  assert.equal(fs.readFileSync(at("both.sh"), "utf8"), "both.sh");
});

test("undo opens a folder a command locked with chmod -R", { skip: process.platform === "win32" }, async () => {
  const a = make("u9");
  const dir = path.join(a.folder, "src");
  fs.mkdirSync(dir);
  fs.chmodSync(dir, 0o755);
  fs.writeFileSync(path.join(dir, "a.js"), "one");
  fs.chmodSync(path.join(dir, "a.js"), 0o644);
  fs.symlinkSync("a.js", path.join(dir, "b.js"));
  const { lstatSync } = fs;
  const done = await undo.watch(a);
  fs.chmodSync(path.join(dir, "a.js"), 0o600);
  fs.chmodSync(dir, 0o600);
  fs.lstatSync = (f, ...x) => {
    if (path.dirname(path.resolve(String(f))) === dir && !(lstatSync(dir).mode & 0o100)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    return lstatSync(f, ...x);
  };
  try {
    await done("chmod -R 600 src");
    const [c] = undo.list("u9");
    assert.deepEqual(c.files.map((f) => [f.show, f.after]), [["src", "dir"], [path.join("src", "a.js"), "shut"], [path.join("src", "b.js"), "shut"]]);
    assert.deepEqual(undo.undo("u9", c.id), { done: 1, skipped: [] });
  } finally {
    fs.lstatSync = lstatSync;
  }
  assert.equal(fs.statSync(dir).mode & 0o777, 0o755);
  assert.equal(fs.statSync(path.join(dir, "a.js")).mode & 0o777, 0o644);
});

test("a file that was put back has a new time, so git sees it", async () => {
  const a = make("u20");
  const file = path.join(a.folder, "price.js");
  fs.writeFileSync(file, "five");
  const done = await undo.watch(a);
  fs.writeFileSync(file, "nine");
  await done("edit");
  const blobs = path.join(home, "agents", "u20", "undo", "blobs");
  for (const b of fs.readdirSync(blobs)) fs.utimesSync(path.join(blobs, b), new Date(5000), new Date(5000));
  undo.undo("u20", undo.list("u20")[0].id);
  assert.equal(fs.readFileSync(file, "utf8"), "five");
  assert.ok(Date.now() - fs.statSync(file).mtimeMs < 60000);
});
