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

test("a new chat message is on the disk right away, and its file can be replaced at once", () => {
  const { openSync, fsyncSync, closeSync } = fs;
  const open = new Map();
  const synced = [];
  fs.openSync = (p, ...rest) => {
    const fd = openSync(p, ...rest);
    open.set(fd, path.basename(String(p)));
    return fd;
  };
  fs.fsyncSync = (fd) => (synced.push(open.get(fd)), fsyncSync(fd));
  fs.closeSync = (fd) => (open.delete(fd), closeSync(fd));
  try {
    store.pushChat({ id: "now", from: "user", to: "everyone", text: "hi", at: Date.now(), project: "main" });
    assert.ok(synced.includes("chat-new.jsonl"));
    assert.ok(![...open.values()].includes("chat-new.jsonl"));
  } finally {
    Object.assign(fs, { openSync, fsyncSync, closeSync });
  }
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

test("a slow disk holds up only a few of an agent's saves, and a power cut goes back to the last flushed one", () => {
  const file = at("agents/slow/history.json");
  files.folder(path.dirname(file));
  const flushed = slow();
  for (let i = 0; i < 40; i++) files.put(file, `[${i}]`, { sure: "step" });
  assert.ok(flushed.length > 1 && flushed.length < 8, `${flushed.length} flushes`);
  assert.equal(fs.readFileSync(file, "utf8"), "[39]");
  real.writeFileSync(file, "");
  assert.deepEqual(files.read(file, []), JSON.parse(flushed.at(-1)));
  files.heal();
});

test("after the last save of a job no older copy is left", () => {
  const file = at("agents/done/history.json");
  const copy = at("good/agents/done/history.json");
  files.folder(path.dirname(file));
  slow();
  for (let i = 0; i < 9; i++) files.put(file, `[${i}]`, { sure: "step" });
  assert.ok(fs.existsSync(copy));
  files.firm(file);
  assert.equal(fs.existsSync(copy), false);
  for (let i = 0; i < 9; i++) files.put(file, `[${i}]`, { sure: "step" });
  files.put(file, "[]", { sure: "end" });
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
  fs.renameSync(home, away);
  fs.mkdirSync(home);
  files.put(at("keys.json"), "[2]");
  assert.match(saves.view().stuck, /is gone\. If it's on a drive, plug that in again/);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.match(files.stuck(Object.assign(new Error("ENOENT"), { code: "ENOENT", path: at("agents") })), /^mun couldn't save, because .+ is gone\.$/);
  fs.rmdirSync(home);
  store.agentDir("a1");
  assert.ok(!fs.existsSync(home));
  fs.renameSync(away, home);
  await until(() => !files.trouble());
  assert.equal(text("keys.json"), "[2]");
});

for (const [how, bad] of [["cut in half", (s) => s.slice(0, s.length >> 1)], ["empty", () => ""], ["full of zeros", (s) => "\0".repeat(s.length)], ["not what mun wrote", () => '{"a":1}']]) {
  test(`a file with your keys that's ${how} comes back from mun's copy`, async () => {
    const id = store.addKey({ provider: "openai", secret: `made-up-${how.replaceAll(" ", "-")}` });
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
