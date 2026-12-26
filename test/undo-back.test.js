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
const read = (a, p) => fs.readFileSync(at(a, p), "utf8");

async function step(a, label, change) {
  const done = await undo.watch(a);
  change();
  await done(label);
  return undo.list(a.id).at(-1);
}

test("copies of versions you can't go back to anymore don't pile up", () => {
  const a = make("pile");
  for (let i = 0; i < undo.KEEP + 20; i++) {
    const done = undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt");
    fs.writeFileSync(at(a, "a.txt"), `version ${i}`);
    done();
  }
  assert.equal(undo.list("pile").length, undo.KEEP);
  assert.equal(fs.readdirSync(path.join(home, "agents", "pile", "undo", "blobs")).length, undo.KEEP + 1);
  undo.undo("pile", undo.list("pile")[0].id, true);
  assert.equal(read(a, "a.txt"), "version 19");
});

test("each command's lines stay readable after later commands change the file again", async () => {
  const a = make("lines");
  for (const text of ["one\n", "two\n", "three\n"]) await step(a, text, () => fs.writeFileSync(at(a, "a.txt"), text));
  const [, second] = undo.list("lines");
  const out = undo.lines("lines", second.id, 0);
  assert.deepEqual(out.lines.map((l) => l.t + l.text), ["-one", "+two"]);
  assert.equal(out.path, at(a, "a.txt"));
});

test("a script still runs after its change is undone", { skip: process.platform === "win32" }, async () => {
  const a = make("mode");
  fs.writeFileSync(at(a, "go.sh"), "#!/bin/sh\n", { mode: 0o755 });
  const c = await step(a, "break it", () => fs.writeFileSync(at(a, "go.sh"), "oops", { mode: 0o755 }));
  undo.undo("mode", c.id);
  assert.equal(fs.statSync(at(a, "go.sh")).mode & 0o777, 0o755);
  const gone = await step(a, "delete it", () => fs.rmSync(at(a, "go.sh")));
  undo.undo("mode", gone.id);
  assert.equal(fs.statSync(at(a, "go.sh")).mode & 0o777, 0o755);
  assert.equal(read(a, "go.sh"), "#!/bin/sh\n");
});

test("undo puts back a deleted folder with everything in it, links too", { skip: process.platform === "win32" }, async () => {
  const a = make("tree");
  fs.mkdirSync(at(a, "src/deep"), { recursive: true });
  fs.writeFileSync(at(a, "src/deep/a.js"), "a");
  fs.symlinkSync("deep/a.js", at(a, "src/link.js"));
  const c = await step(a, "rm -rf src", () => fs.rmSync(at(a, "src"), { recursive: true }));
  assert.deepEqual(c.files.map((f) => f.show).sort(), ["src", "src/deep", "src/deep/a.js", "src/link.js"]);
  assert.deepEqual(undo.undo("tree", c.id), { done: 1, skipped: [] });
  assert.equal(read(a, "src/deep/a.js"), "a");
  assert.equal(fs.readlinkSync(at(a, "src/link.js")), "deep/a.js");
});

test("undoing a new folder keeps what you put in it since, and says so", async () => {
  const a = make("mine");
  const c = await step(a, "mkdir out", () => {
    fs.mkdirSync(at(a, "out"));
    fs.writeFileSync(at(a, "out/made.txt"), "agent");
  });
  fs.writeFileSync(at(a, "out/notes.txt"), "yours");
  assert.deepEqual(undo.undo("mine", c.id), { done: 1, skipped: ["out"] });
  assert.deepEqual(fs.readdirSync(at(a, "out")), ["notes.txt"]);
  assert.equal(read(a, "out/notes.txt"), "yours");
});

test("undo leaves a file you changed since alone, and nothing else moves", async () => {
  const a = make("since");
  const c = await step(a, "make two", () => {
    fs.writeFileSync(at(a, "a.txt"), "agent a");
    fs.writeFileSync(at(a, "b.txt"), "agent b");
  });
  fs.writeFileSync(at(a, "b.txt"), "yours");
  assert.throws(() => undo.undo("since", c.id), /b\.txt changed since then.*Nothing from this change was undone/);
  assert.deepEqual([read(a, "a.txt"), read(a, "b.txt")], ["agent a", "yours"]);
  assert.ok(!undo.list("since")[0].undone);
});

test("one change can't be undone twice, under a later one, or once it's gone", async () => {
  const a = make("order");
  const one = await step(a, "1", () => fs.writeFileSync(at(a, "a.txt"), "1"));
  const two = await step(a, "2", () => fs.writeFileSync(at(a, "a.txt"), "2"));
  const side = await step(a, "side", () => fs.writeFileSync(at(a, "b.txt"), "b"));
  assert.throws(() => undo.undo("order", one.id), /A later change touched a\.txt/);
  undo.undo("order", side.id);
  assert.throws(() => undo.undo("order", side.id), /already undone/);
  assert.throws(() => undo.undo("order", "nope"), /That change is gone/);
  undo.undo("order", two.id);
  undo.undo("order", one.id);
  assert.deepEqual(fs.readdirSync(a.folder), []);
});

test("rolling back stops at the first change that can't be undone and says how far it got", async () => {
  const a = make("part");
  const first = await step(a, "a", () => fs.writeFileSync(at(a, "a.txt"), "a"));
  await step(a, "b", () => fs.writeFileSync(at(a, "b.txt"), "b"));
  fs.writeFileSync(at(a, "a.txt"), "yours");
  assert.throws(() => undo.undo("part", first.id, true), /^Error: Undid 1 change, then stopped\. a\.txt changed since then, so mun left it alone\.$/);
  assert.ok(!fs.existsSync(at(a, "b.txt")));
  assert.deepEqual(undo.list("part").map((c) => !!c.undone), [false, true]);
});

test("a file over 10 MB is left alone and named, and the rest goes back", async () => {
  const a = make("big");
  fs.writeFileSync(at(a, "movie.bin"), Buffer.alloc(undo.BIG + 1));
  fs.writeFileSync(at(a, "a.txt"), "one");
  const c = await step(a, "edit both", () => {
    fs.appendFileSync(at(a, "movie.bin"), "x");
    fs.writeFileSync(at(a, "a.txt"), "two");
    fs.rmSync(at(a, "movie.bin"));
  });
  const n = c.files.findIndex((f) => f.show === "movie.bin");
  assert.match(undo.lines("big", c.id, n).note, /too big for mun to keep a copy/);
  assert.deepEqual(undo.since("big", 0).map((f) => [f.path, f.how, f.plus, f.minus]).sort(), [["a.txt", "edit", 1, 1], ["movie.bin", "gone", undefined, undefined]]);
  assert.deepEqual(undo.undo("big", c.id), { done: 1, skipped: ["movie.bin"] });
  assert.equal(read(a, "a.txt"), "one");
});

test("a kept race changes your folder, and undoing it brings your folder back", () => {
  const a = make("race");
  const from = make("race-from");
  for (const d of ["old", "stay"]) fs.mkdirSync(at(a, d));
  fs.writeFileSync(at(a, "a.txt"), "yours");
  fs.writeFileSync(at(a, "stay/yours.txt"), "yours");
  fs.writeFileSync(at(a, "gone.txt"), "gone");
  fs.mkdirSync(at(from, "new/deep"), { recursive: true });
  fs.writeFileSync(at(from, "a.txt"), "won");
  fs.writeFileSync(at(from, "new/deep/b.txt"), "b");
  const item = (show, more) => ({ show, path: at(a, show), ...more });
  const c = undo.land("race", "r1", "Go", [
    item("new/deep", { from: at(from, "new/deep"), dir: true }),
    item("new", { from: at(from, "new"), dir: true }),
    item("a.txt", { from: at(from, "a.txt") }),
    item("new/deep/b.txt", { from: at(from, "new/deep/b.txt") }),
    item("gone.txt", {}),
    item("old", { dir: true }),
    item("stay", { dir: true }),
  ]);
  assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a.txt", "new", "stay"]);
  assert.deepEqual([read(a, "a.txt"), read(a, "new/deep/b.txt"), read(a, "stay/yours.txt")], ["won", "b", "yours"]);
  assert.deepEqual(undo.undo("race", c.id), { done: 1, skipped: [] });
  assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a.txt", "gone.txt", "old", "stay"]);
  assert.deepEqual([read(a, "a.txt"), read(a, "gone.txt")], ["yours", "gone"]);
});

test("a race copy that fails halfway leaves your folder as it was", () => {
  const a = make("half");
  const from = make("half-from");
  fs.writeFileSync(at(a, "a.txt"), "yours");
  fs.writeFileSync(at(a, "gone.txt"), "gone");
  fs.writeFileSync(at(from, "a.txt"), "won");
  const item = (show, more) => ({ show, path: at(a, show), ...more });
  assert.throws(() => undo.land("half", "r1", "Go", [item("gone.txt", {}), item("a.txt", { from: at(from, "a.txt") }), item("b.txt", { from: at(from, "missing.txt") })]), /ENOENT/);
  assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a.txt", "gone.txt"]);
  assert.deepEqual([read(a, "a.txt"), read(a, "gone.txt")], ["yours", "gone"]);
  assert.deepEqual(undo.list("half"), []);
});

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("undo never writes through a link that took a folder's place", { skip: process.platform === "win32" }, async () => {
  const a = make("behind");
  const out = fs.mkdtempSync(path.join(top, "yours-"));
  fs.mkdirSync(at(a, "sub"));
  fs.writeFileSync(at(a, "sub/a.txt"), "one");
  const c = await step(a, "edit it", () => fs.writeFileSync(at(a, "sub/a.txt"), "two"));
  fs.writeFileSync(path.join(out, "a.txt"), "two");
  fs.rmSync(at(a, "sub"), { recursive: true });
  fs.symlinkSync(out, at(a, "sub"));
  assert.throws(() => undo.undo("behind", c.id), /behind a link now, so mun left it alone/);
  assert.equal(fs.readFileSync(path.join(out, "a.txt"), "utf8"), "two");
});

test("a file over 10 MB that you changed since isn't deleted by Undo", async () => {
  const a = make("grown");
  const file = at(a, "data.db");
  const c = await step(a, "make it", () => fs.writeFileSync(file, Buffer.alloc(undo.BIG + 1)));
  await step(a, "add to it", () => fs.appendFileSync(file, "agent"));
  fs.appendFileSync(file, "yours");
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.throws(() => undo.undo("grown", c.id), /data\.db changed since then, so mun left it alone/);
  assert.equal(fs.statSync(file).size, undo.BIG + 11);
  await step(a, "add more", () => fs.appendFileSync(file, "agent"));
  undo.undo("grown", c.id);
  assert.ok(!fs.existsSync(file));
});

const nums = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i + 1)).join("\n") + "\n";

test("one file of a change goes back alone, and that can be undone too", async () => {
  const a = make("onefile");
  fs.writeFileSync(at(a, "a.txt"), "a1");
  fs.writeFileSync(at(a, "b.txt"), "b1");
  const c = await step(a, "both", () => ["a", "b"].forEach((n) => fs.writeFileSync(at(a, `${n}.txt`), `${n}2`)));
  const n = c.files.findIndex((f) => f.show === "b.txt");
  undo.undoPart("onefile", c.id, n);
  assert.deepEqual([read(a, "a.txt"), read(a, "b.txt")], ["a2", "b1"]);
  assert.throws(() => undo.undoPart("onefile", c.id, n), /already undone/);
  undo.undo("onefile", undo.list("onefile").at(-1).id);
  assert.equal(read(a, "b.txt"), "b2");
  undo.undoPart("onefile", c.id, n);
  undo.undo("onefile", c.id, true);
  assert.deepEqual([read(a, "a.txt"), read(a, "b.txt")], ["a1", "b1"]);
  fs.writeFileSync(at(a, "a.txt"), "mine");
  const d = await step(a, "again", () => ["a", "b"].forEach((n) => fs.writeFileSync(at(a, `${n}.txt`), `${n}3`)));
  fs.writeFileSync(at(a, "a.txt"), "mine again");
  assert.throws(() => undo.undoPart("onefile", d.id, d.files.findIndex((f) => f.show === "a.txt")), /changed since then/);
  assert.equal(read(a, "a.txt"), "mine again");
});

test("parts of a file go back in any order and keep what you wrote around them", async () => {
  const a = make("parts");
  const old = nums(40);
  fs.writeFileSync(at(a, "a.txt"), old, { mode: 0o755 });
  const next = old.replace("line 5\n", "five\nfive and a half\n").replace("line 20\n", "").replace("line 35\n", "line 35\nnew\n");
  const c = await step(a, "edit", () => fs.writeFileSync(at(a, "a.txt"), next));
  const { cuts } = undo.lines("parts", c.id, 0);
  assert.equal(cuts.length, 3);
  fs.writeFileSync(at(a, "a.txt"), `top\n${read(a, "a.txt")}`);
  undo.undoPart("parts", c.id, 0, cuts[2]);
  assert.equal(read(a, "a.txt"), `top\n${next.replace("new\n", "")}`);
  undo.undoPart("parts", c.id, 0, cuts[0]);
  assert.deepEqual(undo.lines("parts", c.id, 0).cut, [cuts[2], cuts[0]]);
  undo.undoPart("parts", c.id, 0, cuts[1]);
  assert.equal(read(a, "a.txt"), `top\n${old}`);
  if (process.platform !== "win32") assert.equal(fs.statSync(at(a, "a.txt")).mode & 0o777, 0o755);
  assert.throws(() => undo.undoPart("parts", c.id, 0, cuts[1]), /already undone/);
});

test("a part you changed yourself is left alone", async () => {
  const a = make("partmine");
  const old = nums(30);
  fs.writeFileSync(at(a, "a.txt"), old);
  const c = await step(a, "edit", () => fs.writeFileSync(at(a, "a.txt"), old.replace("line 5\n", "five\n").replace("line 25\n", "")));
  const { cuts } = undo.lines("partmine", c.id, 0);
  const mine = read(a, "a.txt").replace("five\n", "FIVE\n").replace("line 24\n", "line 24\nmine\n");
  fs.writeFileSync(at(a, "a.txt"), mine);
  for (const i of cuts) assert.throws(() => undo.undoPart("partmine", c.id, 0, i), /changed since then/);
  assert.equal(read(a, "a.txt"), mine);
});

test("random edits taken back part by part end where they started", async () => {
  const a = make("random");
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 60; k++) {
    const lines = Array.from({ length: rnd(12) }, () => "abcd"[rnd(4)]);
    const text = (l) => (l.length ? l.join("\n") + "\n" : "");
    const next = lines.flatMap((l) => (rnd(3) ? [l] : rnd(2) ? [] : ["x" + rnd(9), l]));
    if (rnd(2)) next.push("end");
    if (text(lines) === text(next)) continue;
    fs.writeFileSync(at(a, "r.txt"), text(lines));
    const c = await step(a, `r${k}`, () => fs.writeFileSync(at(a, "r.txt"), text(next)));
    const { cuts } = undo.lines("random", c.id, 0);
    for (const i of cuts || []) undo.undoPart("random", c.id, 0, i);
    if (cuts) assert.equal(read(a, "r.txt"), text(lines), JSON.stringify([lines, next]));
  }
});

test("an edit whose row was lost when mun was killed is found again", async () => {
  const a = make("lostrow");
  fs.writeFileSync(at(a, "a.txt"), "1");
  undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt");
  fs.writeFileSync(at(a, "a.txt"), "2");
  assert.equal(undo.list("lostrow").length, 0);
  await undo.catchUp(a);
  const [c] = undo.list("lostrow");
  assert.deepEqual([c.tool, c.label, c.loose], ["write_file", "a.txt", true]);
  undo.undo("lostrow", c.id);
  assert.equal(read(a, "a.txt"), "1");
});

test("a big file mun couldn't look at for a moment stays when you changed it since", () => {
  const a = make("blink");
  const big = at(a, "clip.bin");
  const done = undo.track(a, "write_file", "clip.bin", big, "clip.bin");
  fs.writeFileSync(big, Buffer.alloc(undo.BIG + 1));
  const { lstatSync } = fs;
  // a Mac says this when a folder on the way turns into a link at that moment
  fs.lstatSync = (p, ...rest) => {
    if (String(p) === big) throw Object.assign(new Error("EINVAL: invalid argument, lstat"), { code: "EINVAL" });
    return lstatSync(p, ...rest);
  };
  let id;
  try {
    id = done();
  } finally {
    fs.lstatSync = lstatSync;
  }
  fs.appendFileSync(big, "mine");
  assert.throws(() => undo.undo("blink", id), /changed since then/);
  assert.equal(fs.statSync(big).size, undo.BIG + 5);
});
