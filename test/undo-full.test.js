import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-undo-full-")));
process.env.MUN_HOME = path.join(top, ".mun");
const undo = await import("../src/undo.js");
const { flush } = await import("../src/scan.js");

const make = (id) => ({ id, folder: fs.mkdtempSync(path.join(top, "f-")) });
const at = (a, p) => path.join(a.folder, p);
const read = (a, p) => fs.readFileSync(at(a, p), "utf8");
const put = (a, p, text) => fs.writeFileSync(at(a, p), text);
const undoDir = (a) => path.join(process.env.MUN_HOME, "agents", a.id, "undo");
const blobs = (a) => path.join(undoDir(a), "blobs");
const last = (a) => undo.list(a.id).at(-1);

// disk
const real = { ...fs };
const writes = ["writeFileSync", "appendFileSync", "renameSync", "symlinkSync"];
let broken = () => false;
for (const name of writes) fs[name] = (...args) => {
  const file = path.resolve(String(args[["renameSync", "symlinkSync"].includes(name) ? 1 : 0]));
  if (!broken(file, name)) return real[name](...args);
  if (name === "appendFileSync") real.appendFileSync(file, Buffer.from(args[1]).subarray(0, args[1].length >> 1));
  throw Object.assign(new Error(`ENOSPC: no space left on device, ${file}`), { code: "ENOSPC" });
};

async function step(a, label, change) {
  const done = await undo.watch(a);
  change();
  await done(label);
  return last(a);
}

test.afterEach(() => (broken = () => false));

async function slow() {
  const files = await import("../src/files.js");
  const { open } = fs.promises;
  const flushed = [];
  fs.promises.open = async (...args) => {
    const fd = await open(...args);
    const sync = fd.sync.bind(fd);
    fd.sync = async () => {
      await new Promise((r) => setTimeout(r, 250));
      await sync();
      flushed.push(args[0]);
    };
    return fd;
  };
  files.put(path.join(process.env.MUN_HOME, "slow.json"), "[1]", { sure: true });
  await files.landed();
  return { files, flushed, back: () => (fs.promises.open = open) };
}

test("on a slow disk the note of an edit keeps the rows that aren't safe yet", async () => {
  const { files, back } = await slow();
  try {
    const a = make("chain");
    const rows = path.join(undoDir(a), "changes.json");
    let had;
    // the note waits behind this one
    files.put(path.join(process.env.MUN_HOME, "first.json"), "[1]", { sure: true, turn: 0 });
    await step(a, "make", () => {
      had = real.readFileSync(path.join(undoDir(a), "open.json"), "utf8");
      put(a, "cmd.txt", "made");
    });
    assert.ok(files.behind(rows));
    const done = undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt");
    put(a, "a.txt", "new");
    const left = real.readFileSync(path.join(undoDir(a), "open.json"));
    assert.equal(real.readFileSync(path.join(process.env.MUN_HOME, "good", "agents", a.id, "undo", "open.json"), "utf8"), had);
    done();
    await files.landed();
    // what the power cut leaves
    real.rmSync(rows);
    real.writeFileSync(path.join(undoDir(a), "open.json"), left);
    await undo.catchUp(a);
    assert.deepEqual(undo.list(a.id).map((c) => c.files.map((f) => f.show)), [["cmd.txt"], ["a.txt"]]);
  } finally {
    back();
  }
});

test("on a slow disk the note of a command stays until its row is safe, and doesn't make a second one", async () => {
  const { files, back, flushed } = await slow();
  try {
    const a = make("behind");
    const open = path.join(undoDir(a), "open.json");
    await step(a, "make", () => {
      assert.ok(flushed.includes(open));
      put(a, "made.txt", "made");
    });
    assert.ok(fs.existsSync(open));
    const left = real.readFileSync(open);
    await files.landed();
    assert.ok(!fs.existsSync(open));
    real.writeFileSync(open, left);
    await undo.catchUp(a);
    assert.equal(undo.list(a.id).length, 1);
    await files.landed();
    assert.ok(!fs.existsSync(open));
  } finally {
    back();
  }
});

test("a disk that's full for a moment doesn't stop the saves behind the app", async () => {
  const { files, back } = await slow();
  const file = path.join(process.env.MUN_HOME, "full.json");
  const gone = path.join(process.env.MUN_HOME, "gone.json");
  try {
    files.put(file, "[1]", { sure: true });
    await new Promise((r) => setTimeout(r, 100));
    files.put(file, "[2]", { sure: true });
    // the flushed one can't take the place of the copy before it
    broken = (to) => to.includes(`${path.sep}good${path.sep}`);
    await new Promise((r) => setTimeout(r, 400));
    broken = () => false;
    real.writeFileSync(gone, "x");
    files.put(file, "[3]", { sure: true });
    files.drop(gone);
    const from = Date.now();
    await files.landed();
    assert.ok(Date.now() - from < 5000);
    assert.deepEqual([files.read(file, []), fs.existsSync(gone), files.behind(file)], [[3], false, false]);
  } finally {
    back();
  }
});

test("one failed write anywhere in a command's copies still leaves an undo", async () => {
  for (let k = 1, hit = true; hit; k++) {
    const a = make(`once${k}`);
    put(a, "a.txt", "old");
    put(a, "gone.txt", "gone");
    let n = 0;
    hit = false;
    broken = (file) => file.startsWith(undoDir(a)) && ++n === k && (hit = true);
    await step(a, "change", () => {
      put(a, "a.txt", "new");
      put(a, "made.txt", "made");
      fs.rmSync(at(a, "gone.txt"));
    });
    broken = () => false;
    assert.equal(undo.list(a.id).length, 1, `write ${k}`);
    assert.deepEqual(undo.undo(a.id, last(a).id).skipped, [], `write ${k}`);
    assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a.txt", "gone.txt"]);
    assert.equal(read(a, "a.txt"), "old");
    assert.ok(k < 40);
    if (!hit) assert.ok(k > 5);
  }
});

test("on a full disk a command still runs, and its change says what has no undo", async () => {
  const a = make("full");
  put(a, "a.txt", "old");
  broken = (file) => file.startsWith(undoDir(a));
  const c = await step(a, "change", () => {
    put(a, "a.txt", "new");
    put(a, "made.txt", "made");
  });
  assert.deepEqual(c.files.map((f) => [f.show, f.before, !!f.lost]).sort(), [["a.txt", "big", true], ["made.txt", null, false]]);
  assert.match(undo.lines(a.id, c.id, c.files.findIndex((f) => f.lost)).note, /couldn't save a copy/);
  broken = () => false;
  const next = await step(a, "again", () => put(a, "a.txt", "newer"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(undoDir(a), "changes.json"))).length, 2);
  undo.undo(a.id, next.id);
  assert.equal(read(a, "a.txt"), "new");
  assert.deepEqual(undo.undo(a.id, c.id).skipped, ["a.txt"]);
  assert.equal(read(a, "a.txt"), "new");
  assert.equal(fs.existsSync(at(a, "made.txt")), false);
});

test("the list of changes is saved by itself once there's room", async () => {
  const a = make("room");
  put(a, "a.txt", "old");
  broken = (file) => /changes\.json/.test(file);
  await step(a, "change", () => put(a, "a.txt", "new"));
  const file = path.join(undoDir(a), "changes.json");
  assert.equal(fs.existsSync(file), false);
  assert.equal(undo.list(a.id).length, 1);
  broken = () => false;
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(JSON.parse(fs.readFileSync(file)).length, 1);
});

test("mun doesn't edit a file when it can't keep a copy first", () => {
  const a = make("edit");
  put(a, "a.txt", "old");
  broken = (file) => file.startsWith(blobs(a));
  assert.throws(() => undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt"), /couldn't save a copy of a\.txt first.*disk is full/);
  broken = () => false;
  const done = undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt");
  put(a, "a.txt", "new");
  broken = (file) => file.startsWith(undoDir(a));
  done();
  broken = () => false;
  undo.undo(a.id, last(a).id);
  assert.equal(read(a, "a.txt"), "old");
});

test("a copy that a power cut emptied or zeroed is never put back", async () => {
  for (const [how, bad] of [["empty", () => ""], ["zeros", (n) => Buffer.alloc(n)], ["half", (n) => "x".repeat(n >> 1)]]) {
    const a = make(`cut-${how}`);
    put(a, "a.txt", "old text");
    put(a, "b.txt", "other");
    const c = await step(a, "change", () => {
      put(a, "a.txt", "new");
      put(a, "b.txt", "new b");
    });
    const f = c.files.find((f) => f.show === "a.txt");
    const blob = path.join(blobs(a), f.before);
    fs.writeFileSync(blob, bad(fs.statSync(blob).size));
    assert.throws(() => undo.undoPart(a.id, c.id, c.files.indexOf(f)), /damaged/);
    fs.writeFileSync(blob, bad(8));
    assert.deepEqual(undo.undo(a.id, c.id).skipped, ["a.txt"]);
    assert.equal(read(a, "a.txt"), "new");
    assert.equal(read(a, "b.txt"), "other");
  }
});

test("a damaged copy of the folder is noticed, and the good one is kept again after", async () => {
  const a = make("bin");
  put(a, "a.txt", "old text");
  await step(a, "nothing", () => {});
  const bin = path.join(undoDir(a), fs.readdirSync(undoDir(a)).find((f) => f.endsWith(".bin")));
  fs.writeFileSync(bin, Buffer.alloc(fs.statSync(bin).size));
  const c = await step(a, "change", () => put(a, "a.txt", "new"));
  assert.equal(c.files[0].lost, true);
  assert.deepEqual(undo.undo(a.id, c.id).skipped, ["a.txt"]);
  assert.equal(read(a, "a.txt"), "new");
  put(a, "a.txt", "old text");
  const next = await step(a, "change", () => put(a, "a.txt", "new"));
  undo.undo(a.id, next.id);
  assert.equal(read(a, "a.txt"), "old text");
});

test("after a crash with no copies left, Undo doesn't take your files for new ones", async () => {
  const a = make("lostbase");
  put(a, "a.txt", "old");
  put(a, "calm.txt", "calm");
  const script = path.join(top, "crash.mjs");
  fs.writeFileSync(script, `const undo=await import(${JSON.stringify(new URL("../src/undo.js", import.meta.url).href)});const fs=await import("node:fs");await undo.watch(${JSON.stringify(a)});fs.writeFileSync(${JSON.stringify(at(a, "a.txt"))},"new");process.exit(1)`);
  assert.equal(spawnSync(process.execPath, [script], { env: process.env }).status, 1);
  fs.writeFileSync(path.join(undoDir(a), "base.json"), "");
  await undo.catchUp(a);
  const c = last(a);
  for (const f of c.files) assert.deepEqual([f.before, f.lost], ["big", true]);
  undo.undo(a.id, c.id);
  assert.equal(read(a, "a.txt"), "new");
  assert.equal(read(a, "calm.txt"), "calm");
});

test("a disk that fills up while files go back leaves every file whole", async () => {
  for (let k = 1; k < 7; k++) {
    const a = make(`mid${k}`);
    for (const f of ["a", "b", "c"]) put(a, f, `old ${f}`);
    const c = await step(a, "change", () => ["a", "b", "c"].forEach((f) => put(a, f, `new ${f}`)));
    let n = 0;
    broken = (file) => file.startsWith(a.folder) && ++n === k;
    const files = c.files.map(({ path: p, show, before, after }) => ({ path: p, show, before, after }));
    assert.throws(() => undo.goBack(a.id, `back${k}`, c.at, "go", files), /ENOSPC/);
    broken = () => false;
    assert.deepEqual(["a", "b", "c"].map((f) => read(a, f)), ["new a", "new b", "new c"]);
    assert.deepEqual(fs.readdirSync(a.folder).sort(), ["a", "b", "c"]);
    assert.deepEqual(undo.list(a.id).map((x) => x.id), [c.id]);
    undo.undo(a.id, c.id);
    assert.equal(read(a, "a"), "old a");
  }
});

test("a slow disk doesn't hold up every edit and command", async () => {
  const a = make("slow");
  const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const { writeFileSync, fsyncSync } = fs;
  let n = 0;
  fs.writeFileSync = (p, data, how) => (how?.flush && (n++, wait(100)), writeFileSync(p, data, how));
  fs.fsyncSync = (fd) => (n++, wait(100), fsyncSync(fd));
  try {
    put(a, "a.txt", "0");
    const full = at(a, "a.txt");
    for (let i = 1; i <= 15; i++) {
      const done = undo.track(a, "write_file", "a.txt", full, "a.txt");
      writeFileSync(full, String(i));
      done();
    }
    for (let i = 16; i <= 20; i++) await step(a, "change", () => writeFileSync(full, String(i)));
  } finally {
    Object.assign(fs, { writeFileSync, fsyncSync });
  }
  assert.ok(n < 12, `${n} flushes`);
  assert.equal(undo.list(a.id).length, 20);
  assert.equal(undo.undo(a.id, undo.list(a.id)[0].id, true).done, 20);
  assert.equal(read(a, "a.txt"), "0");
});

test("a note a power cut brought back doesn't add an edit twice", async () => {
  const a = make("twice");
  put(a, "a.txt", "old");
  const done = undo.track(a, "write_file", "a.txt", at(a, "a.txt"), "a.txt");
  const note = fs.readFileSync(path.join(undoDir(a), "open.json"));
  put(a, "a.txt", "new");
  done();
  put(a, "a.txt", "mine");
  await (await import("../src/files.js")).landed();
  fs.writeFileSync(path.join(undoDir(a), "open.json"), note);
  await undo.catchUp(a);
  assert.equal(undo.list(a.id).length, 1);
  assert.equal(fs.existsSync(path.join(undoDir(a), "open.json")), false);
});

test("copies from before the last ones aren't taken for how a file was", async () => {
  const a = make("stale");
  put(a, "a.txt", "one");
  const code = (text, more) => `const undo=await import(${JSON.stringify(new URL("../src/undo.js", import.meta.url).href)});const fs=await import("node:fs");const done=await undo.watch(${JSON.stringify(a)});fs.writeFileSync(${JSON.stringify(at(a, "a.txt"))},${JSON.stringify(text)});${more}process.exit(0)`;
  const script = path.join(top, "stale.mjs");
  const go = (text, more = "") => (fs.writeFileSync(script, code(text, more)), assert.equal(spawnSync(process.execPath, [script], { env: process.env }).status, 0));
  go("two", 'await done("x");');
  const base = path.join(undoDir(a), "base.json");
  const old = fs.readFileSync(base);
  put(a, "a.txt", "mine");
  go("three");
  fs.writeFileSync(base, old);
  await undo.catchUp(a);
  const [f] = last(a).files;
  assert.deepEqual([f.before, f.lost], ["big", true]);
});

test("a disk that fails while a copy is closed doesn't stop mun", async () => {
  const { open } = fs.promises;
  fs.promises.open = async () => ({ sync: async () => {}, close: async () => { throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" }); } });
  try {
    await flush(["x"]);
  } finally {
    fs.promises.open = open;
  }
});
