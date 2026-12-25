const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLogger, readLog } = require("./log.js");

const now = () => new Date("2026-01-02T03:04:05Z");

function made(options) {
  const lines = [];
  return { lines, log: createLogger({ now, write: (l) => lines.push(l), ...options }) };
}

test("writes a line", () => {
  const { lines, log } = made();
  log.debug("no");
  log.info("a", { b: 1 });
  assert.deepEqual(lines, ['03:04:05 INFO a {"b":1}']);
});

test("objects that hold themselves don't break it", () => {
  const { lines, log } = made();
  const a = { name: "loop" };
  a.me = a;
  log.warn(a);
  assert.deepEqual(lines, ["03:04:05 WARN [Object loop]".replace("loop", "that holds itself")]);
});

test("child adds its name", () => {
  const { lines, log } = made();
  log.child("db").child("pool").error("full");
  assert.deepEqual(lines, ["03:04:05 ERROR [db:pool] full"]);
});

test("the level can change later, for children too", () => {
  const { lines, log } = made({ level: "error" });
  const child = log.child("db");
  child.info("a");
  log.setLevel("debug");
  child.debug("b");
  assert.throws(() => log.setLevel("loud"), /loud isn't a level/);
  assert.deepEqual(lines, ["03:04:05 DEBUG [db] b"]);
});

test("a file gets every line and can be read back", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "log-")), "logs", "a.log");
  const { log } = made({ file });
  log.info("one two");
  log.child("db").error("three");
  assert.equal(fs.readFileSync(file, "utf8"), "03:04:05 INFO one two\n03:04:05 ERROR [db] three\n");
  assert.deepEqual(readLog(file), [
    { time: "03:04:05", level: "info", name: "", text: "one two" },
    { time: "03:04:05", level: "error", name: "db", text: "three" },
  ]);
});
