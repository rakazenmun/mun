import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-saves-")));
Object.assign(process.env, { MUN_HOME: home, MUN_SAVE_MS: "30", MUN_FOLD_MS: "300" });
const files = await import("../src/files.js");
const store = await import("../src/store.js");
const saves = await import("../src/saves.js");
const at = (name) => path.join(home, name);
const text = (name) => fs.readFileSync(at(name), "utf8");
const real = { ...fs };
const broken = (code, only = () => true) => {
  for (const name of ["writeFileSync", "appendFileSync", "renameSync", "rmSync"]) {
    fs[name] = (p, ...rest) => {
      if (String(p).startsWith(home) && only(String(p), name)) throw Object.assign(new Error(`${code}: ${name}`), { code });
      return real[name](p, ...rest);
    };
  }
};
const fixed = () => Object.assign(fs, { writeFileSync: real.writeFileSync, appendFileSync: real.appendFileSync, renameSync: real.renameSync, rmSync: real.rmSync });
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check());
};
const set = (name) => at(`${name}.json`);

test.afterEach(fixed);
test.after(() => real.rmSync(home, { recursive: true, force: true }));

for (const [code, says] of [["ENOSPC", /disk is full/], ["EROFS", /can only be read right now/], ["EACCES", /isn't allowed to write/], ["EIO", /has an error/]]) {
  test(`what can't be saved (${code}) waits, mun says why, and it goes in later`, async () => {
    const file = set(code);
    files.put(file, "[1]");
    broken(code);
    const err = files.put(file, "[2]");
    if (process.platform !== "win32" || code !== "EACCES") assert.match(files.stuck(err), says);
    await until(() => saves.view().stuck);
    assert.match(saves.view().stuck, /^mun can't save right now\. .+ Keep mun open and it saves once it can\.$/);
    assert.match(saves.view().stuck, says);
    assert.equal(real.readFileSync(file, "utf8"), "[1]");
    assert.deepEqual(files.read(file, []), [2]);
    fixed();
    await until(() => !saves.view().stuck);
    assert.equal(fs.readFileSync(file, "utf8"), "[2]");
  });
}

test("while mun tries again, what isn't saved still counts as not saved", () => {
  const file = at("again.json");
  files.put(file, "[1]");
  const seen = [];
  fs.writeFileSync = () => {
    seen.push(files.read(file, []));
    throw Object.assign(new Error("ENOSPC: write"), { code: "ENOSPC" });
  };
  files.put(file, "[2]");
  seen.length = 0;
  assert.equal(files.settle(), false);
  assert.deepEqual(seen, [[2]]);
  fixed();
  assert.equal(files.settle(), true);
  assert.equal(fs.readFileSync(file, "utf8"), "[2]");
});

test("lines added on a full disk go in later, in order", async () => {
  const file = at("lines.jsonl");
  files.add(file, "one\n");
  broken("ENOSPC", (p, how) => how !== "rmSync");
  files.add(file, "two\n");
  files.add(file, "three\n");
  assert.equal(files.text(file), "one\ntwo\nthree\n");
  fixed();
  await until(() => !files.trouble());
  assert.equal(text("lines.jsonl"), "one\ntwo\nthree\n");
});

test("half a line left by a crash doesn't take the next one with it", () => {
  const file = at("half.jsonl");
  fs.writeFileSync(file, '{"id":1}\n{"id":');
  files.add(file, '{"id":2}\n');
  assert.deepEqual(store.rows(text("half.jsonl")).map((x) => x.id), [1, 2]);
});

test("zeros a power cut left at the end don't take the line before them", () => {
  assert.deepEqual(store.rows(`{"a":1}\n{"a":2}${"\0".repeat(20)}`), [{ a: 1 }, { a: 2 }]);
});

test("half a line written on a full disk is taken back", () => {
  const file = at("cut.jsonl");
  files.add(file, "one\n");
  fs.appendFileSync = (p, data) => {
    real.appendFileSync(p, data.slice(0, 2));
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  files.add(file, "two\n");
  assert.equal(text("cut.jsonl"), "one\n");
});

test("something saved while the disk was full and then deleted stays deleted", async () => {
  const file = at("gone.json");
  files.put(file, "[1]");
  broken("ENOSPC", (p, how) => how !== "rmSync");
  files.put(file, "[2]");
  files.drop(file);
  fixed();
  await until(() => !files.trouble());
  assert.ok(!fs.existsSync(file));
  assert.deepEqual(files.read(file, []), []);
});

// what a power cut would find, on a disk where each flush takes a while
function disk(ms) {
  const { open } = fs.promises;
  const { openSync, fsyncSync, closeSync } = fs;
  const names = new Map();
  const order = [];
  const nameOf = (p) => path.relative(home, String(p)).replaceAll("\\", "/");
  fs.promises.open = async (p, how) => {
    const fd = await open(p, how);
    const sync = fd.sync.bind(fd);
    fd.sync = async () => {
      await new Promise((r) => setTimeout(r, ms));
      await sync();
      order.push(nameOf(p));
    };
    return fd;
  };
  fs.openSync = (p, ...rest) => {
    const fd = openSync(p, ...rest);
    names.set(fd, nameOf(p));
    return fd;
  };
  fs.fsyncSync = (fd) => (order.push(names.get(fd)), fsyncSync(fd));
  fs.closeSync = (fd) => (names.delete(fd), closeSync(fd));
  return { order, names, back: () => (Object.assign(fs, { openSync, fsyncSync, closeSync }), (fs.promises.open = open)) };
}

test("a new chat message is flushed before anyone hears it was saved, and its file can be replaced at once", async () => {
  const d = disk(20);
  try {
    store.pushChat({ id: "now", from: "user", to: "everyone", text: "hi", at: Date.now(), project: "main" });
    await files.landed();
    assert.ok(d.order.some((p) => p.includes("chat-new.jsonl")));
    assert.ok(![...d.names.values()].includes("chat-new.jsonl"));
  } finally {
    d.back();
  }
});

test("a slow disk doesn't hold up the app, and what's not flushed yet has the last flushed one behind it", async () => {
  const file = at("agents/behind/history.json");
  const copy = at("good/agents/behind/history.json");
  const inbox = at("agents/behind/inbox.json");
  files.folder(path.dirname(file));
  files.put(inbox, '["read"]', { sure: true });
  files.put(file, "[0]", { sure: true });
  await files.landed();
  assert.ok(!fs.existsSync(copy));
  const d = disk(150);
  try {
    const from = performance.now();
    files.put(file, "[1]", { sure: true });
    files.drop(inbox);
    assert.ok(performance.now() - from < 100);
    assert.equal(real.readFileSync(file, "utf8"), "[1]");
    assert.equal(real.readFileSync(copy, "utf8"), "[0]");
    // the message is only gone once the chat it went into is safe
    assert.deepEqual([files.text(inbox), fs.existsSync(inbox)], [null, true]);
    await new Promise((r) => setTimeout(r, 40));
    files.put(file, "[2]", { sure: true });
    const had = new Set();
    let ended = false;
    files.landed().then(() => (ended = true));
    await until(() => {
      if (fs.existsSync(copy)) had.add(real.readFileSync(copy, "utf8"));
      return ended;
    });
    assert.ok(had.has("[1]") || process.platform === "win32", [...had].join());
    assert.ok([...had].every((x) => ["[0]", "[1]"].includes(x)), [...had].join());
    assert.deepEqual([fs.existsSync(copy), fs.existsSync(`${copy}.next`), fs.existsSync(inbox)], [false, false, false]);
    files.drop(inbox);
    files.put(inbox, '["new"]', { sure: true });
    await files.landed();
    assert.equal(files.text(inbox), '["new"]');
  } finally {
    d.back();
  }
});

test("a message that comes in while a slow disk has a lot to save goes first", async () => {
  const d = disk(80);
  try {
    for (let i = 0; i < 12; i++) files.put(at(`agents/behind/many${i}.json`), "[1]", { sure: true });
    await new Promise((r) => setTimeout(r, 40));
    files.put(at("agents/behind/inbox.json"), '["hi"]', { sure: true, turn: 0 });
    await files.landed();
    const mine = d.order.findIndex((p) => p.includes("behind/inbox.json"));
    assert.ok(mine >= 0 && mine < 9, d.order.join(" "));
  } finally {
    d.back();
  }
});

test("an old flush that ends late doesn't take the place of a newer safe copy", async () => {
  const file = at("agents/behind/steps.json");
  const copy = at("good/agents/behind/steps.json");
  files.put(file, "[0]", { sure: true });
  await files.landed();
  const d = disk(100);
  try {
    files.put(file, "[1]", { sure: true });
    await new Promise((r) => setTimeout(r, 40));
    files.put(file, "[2]", { sure: "step" });
    assert.ok(!fs.existsSync(copy));
    files.put(file, "[3]", { sure: true });
    const had = new Set();
    let ended = false;
    files.landed().then(() => (ended = true));
    await until(() => {
      if (fs.existsSync(copy)) had.add(real.readFileSync(copy, "utf8"));
      return ended;
    });
    assert.deepEqual([...had], ["[2]"]);
  } finally {
    d.back();
  }
});

test("a file a power cut left empty before its first flush counts as never written", async () => {
  const file = at("agents/behind/first.json");
  files.put(file, "[1]", { sure: true });
  real.writeFileSync(file, "\0\0\0");
  assert.deepEqual(files.read(file, ["none"]), ["none"]);
  assert.deepEqual(saves.view().hurt, []);
  await files.landed();
  assert.ok(!fs.existsSync(file));
});

test("a file you add is flushed too", async () => {
  const d = disk(5);
  try {
    const { id } = store.addUpload({ name: "a.txt", type: "text/plain", data: Buffer.from("hi").toString("base64") });
    await files.landed();
    assert.ok(d.order.some((p) => p.includes(id)));
    assert.equal(fs.readFileSync(store.getUpload(id).file, "utf8"), "hi");
  } finally {
    d.back();
  }
});

test("lines added after a delete that still waits are kept", async () => {
  const file = at("agents/behind/rows.jsonl");
  files.add(file, "old\n");
  files.put(at("agents/behind/a.json"), "[1]", { sure: true });
  files.drop(file);
  files.add(file, "new\n");
  await files.landed();
  assert.equal(real.readFileSync(file, "utf8"), "new\n");
});

test("a disk that fails while flushing is said, and the save goes in later", async () => {
  const file = set("flush");
  const { open } = fs.promises;
  fs.promises.open = async (p, how) => {
    const fd = await open(p, how);
    fd.sync = async () => {
      fs.promises.open = open;
      throw Object.assign(new Error("EIO: fsync"), { code: "EIO" });
    };
    return fd;
  };
  files.put(file, "[7]", { sure: true });
  await until(() => /has an error/.test(saves.view().stuck || ""));
  await until(() => !saves.view().stuck);
  await files.landed();
  assert.equal(fs.readFileSync(file, "utf8"), "[7]");
});

// flushes that take 60 ms each, like a slow disk
function slow() {
  const list = [];
  fs.writeFileSync = (p, data, how) => {
    if (how?.flush) {
      list.push(String(data));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
    }
    return real.writeFileSync(p, data, how);
  };
  return list;
}

test("a slow disk holds up only a few of an agent's saves, and a power cut goes back to the last flushed one", async () => {
  const file = at("agents/slow/history.json");
  files.folder(path.dirname(file));
  // the slow disks of the tests before this one still count
  files.put(at("agents/slow/first.json"), "[1]", { sure: true });
  await files.landed();
  for (let i = 0; i < 100 && !files.paced((flush) => flush); i++) await new Promise((r) => setTimeout(r, 100));
  const flushed = slow();
  for (let i = 0; i < 40; i++) files.put(file, `[${i}]`, { sure: "step" });
  assert.ok(flushed.length && flushed.length < 8, `${flushed.length} flushes`);
  assert.equal(fs.readFileSync(file, "utf8"), "[39]");
  real.writeFileSync(file, "");
  assert.deepEqual(files.read(file, []), JSON.parse(flushed.at(-1)));
  files.heal();
});

test("after the last save of a job no older copy is left", async () => {
  const file = at("agents/done/history.json");
  const copy = at("good/agents/done/history.json");
  files.folder(path.dirname(file));
  slow();
  for (let i = 0; i < 9; i++) files.put(file, `[${i}]`, { sure: "step" });
  assert.ok(fs.existsSync(copy));
  files.firm(file);
  await files.landed();
  assert.equal(fs.existsSync(copy), false);
  for (let i = 0; i < 9; i++) files.put(file, `[${i}]`, { sure: "step" });
  files.put(file, "[]", { sure: true });
  await files.landed();
  assert.equal(fs.existsSync(copy), false);
  assert.equal(fs.readFileSync(file, "utf8"), "[]");
});

test("a chat message on a full disk isn't lost when the journal is folded in", async () => {
  store.pushChat({ id: "a", at: 1, text: "first", project: "main" });
  broken("ENOSPC", (p, how) => how !== "rmSync");
  for (let i = 0; i < 250; i++) store.pushChat({ id: `b${i}`, at: 2 + i, text: "x", project: "main" });
  fixed();
  await until(() => !files.trouble());
  const again = await import("../src/store.js?after");
  assert.equal(again.chatLog().length, 252);
});

test("the chat leaves the journal after a while, so an older mun can read it after a crash", async () => {
  store.pushChat({ id: "old", at: 4999, text: "x", project: "main" });
  store.pushChat({ id: "older", at: 5000, text: "for the old one", project: "main" });
  assert.match(text("chat-new.jsonl"), /for the old one/);
  await until(() => !fs.existsSync(at("chat-new.jsonl")));
  assert.match(text("chat.json"), /for the old one/);
});

test("a folder that disappears is said, and mun doesn't start over in an empty one", async () => {
  const away = `${home}-away`;
  files.put(at("keys.json"), "[1]");
  // windows won't move a folder while a file in it is still being flushed
  await files.landed();
  files.move(home, away);
  fs.mkdirSync(home);
  files.put(at("keys.json"), "[2]");
  assert.match(saves.view().stuck, /is gone\. If it's on a drive, plug that in again/);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.match(files.stuck(Object.assign(new Error("ENOENT"), { code: "ENOENT", path: at("agents") })), /^mun couldn't save, because .+ is gone\.$/);
  fs.rmdirSync(home);
  store.agentDir("a1");
  assert.ok(!fs.existsSync(home));
  files.move(away, home);
  await until(() => !files.trouble());
  assert.equal(text("keys.json"), "[2]");
});

for (const [how, bad] of [["cut in half", (s) => s.slice(0, s.length >> 1)], ["empty", () => ""], ["full of zeros", (s) => "\0".repeat(s.length)], ["not what mun wrote", () => '{"a":1}']]) {
  test(`a file with your keys that's ${how} comes back from mun's copy`, async () => {
    const id = store.addKey({ provider: "openai", secret: `made-up-${how.replaceAll(" ", "-")}` });
    await files.landed();
    fs.writeFileSync(at("keys.json"), bad(text("keys.json")));
    const again = await import(`../src/store.js?${encodeURIComponent(how)}`);
    assert.ok(again.getKey(id));
    assert.deepEqual(saves.view().hurt, ["The file with your API keys was damaged. mun had a copy and put it back."]);
    assert.ok(JSON.parse(text("keys.json")).some((k) => k.id === id));
    saves.calm();
    assert.deepEqual(saves.view().hurt, []);
    store.removeKey(id);
  });
}

test("a damaged file with no copy is said once, and what's left is kept", () => {
  fs.writeFileSync(at("goals.json"), '[{"id":"g1","te');
  assert.deepEqual(files.read(at("goals.json"), []), []);
  const [says] = saves.view().hurt;
  assert.match(says, /^The file with your test loops was damaged, and mun has no copy of it\. What's left is in .+goals\.json\.broken-\d+\.$/);
  const left = fs.readdirSync(home).find((f) => f.startsWith("goals.json.broken-"));
  assert.equal(text(left), '[{"id":"g1","te');
  saves.calm();
});

test("a file mun can do without breaks quietly", () => {
  fs.writeFileSync(at("left.json"), "{");
  assert.deepEqual(files.read(at("left.json"), []), []);
  assert.deepEqual(saves.view().hurt, []);
});

test("once another mun has the folder, nothing here is written anymore", () => {
  files.put(at("mine.json"), "[1]");
  files.lose();
  files.put(at("mine.json"), "[2]");
  assert.equal(text("mine.json"), "[1]");
  assert.match(saves.view().stuck, /^Another mun has .+ open now\. Close this one, or what you do here is lost\.$/);
});
