import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-"));
process.env.MUN_HOME = home;
const { resolve } = await import("../src/tools.js");

const box = fs.realpathSync(fs.mkdirSync(path.join(home, "box"), { recursive: true }) || path.join(home, "box"));

test("paths inside the folder pass", () => {
  assert.equal(resolve(box, "a/b.txt").inside, true);
  assert.equal(resolve(box, ".").inside, true);
  assert.equal(resolve(box, path.join(box, "x")).inside, true);
});

test("escapes are caught", () => {
  assert.equal(resolve(box, "../x").inside, false);
  assert.equal(resolve(box, "/etc/passwd").inside, false);
  assert.equal(resolve(box, "~/x").inside, false);
  assert.equal(resolve(box, "a/../../x").inside, false);
});

test("symlinks out of the folder are caught", () => {
  fs.symlinkSync(home, path.join(box, "door"));
  assert.equal(resolve(box, "door/secret").inside, false);
  assert.equal(resolve(box, "door").inside, false);
});

test("a sibling folder with the same prefix is outside", () => {
  fs.mkdirSync(box + "-2", { recursive: true });
  assert.equal(resolve(box, box + "-2/x").inside, false);
});
