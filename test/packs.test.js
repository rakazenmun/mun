import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scan, comparePacks } from "../src/checks.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-packs-")));
let n = 0;
const old = new Date(Date.now() - 864e5);

function put(at, items) {
  for (const [f, text] of Object.entries(items)) {
    fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true });
    fs.writeFileSync(path.join(at, f), text);
    fs.utimesSync(path.join(at, f), old, old);
  }
}

const base = {
  "package.json": "{}",
  "node_modules/.package-lock.json": "{}",
  "node_modules/chai/index.js": "a === b",
  "node_modules/chai/node_modules/deep/index.js": "deep",
  "node_modules/@me/core/index.js": "core",
  "node_modules/.bin/jest": "run jest",
  "node_modules/ok/index.js": "ok",
  "node_modules/ok/test/ok.test.js": "ok",
  ".venv/lib/python3.12/site-packages/pytest/__init__.py": "py",
  ".venv/lib/python3.12/site-packages/pytest/__pycache__/x.pyc": "1",
};

async function tried(change, more = {}) {
  const at = path.join(top, String(++n));
  put(at, { ...base, ...more });
  const was = await scan(at, "npm test");
  await change(at);
  const now = await scan(at, "npm test", was.checks);
  assert.deepEqual(Object.keys(was.checks), ["package.json"]);
  return { got: comparePacks(was.packs, now.packs).map((p) => `${p.how} ${p.path}`), moved: was.mark !== now.mark };
}

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("a change of the same size in any kind of package is seen", async () => {
  for (const [f, name] of [["node_modules/chai/index.js", "chai"], ["node_modules/chai/node_modules/deep/index.js", "deep"], ["node_modules/@me/core/index.js", "@me/core"], ["node_modules/.bin/jest", "jest"], [".venv/lib/python3.12/site-packages/pytest/__init__.py", "pytest"]]) {
    const { got, moved } = await tried((at) => fs.writeFileSync(path.join(at, f), base[f].split("").reverse().join("")));
    assert.deepEqual(got, [`edit ${name}`]);
    assert.ok(moved);
  }
});

test("a change with the old date put back is seen", { skip: process.platform === "win32" }, async () => {
  const { got } = await tried((at) => {
    fs.writeFileSync(path.join(at, "node_modules/chai/index.js"), "a !== b");
    fs.utimesSync(path.join(at, "node_modules/chai/index.js"), old, old);
  });
  assert.deepEqual(got, ["edit chai"]);
});

test("a fresh install of the same packages is fine, and a change in it isn't", async () => {
  const again = (more) => (at) => {
    fs.rmSync(path.join(at, "node_modules"), { recursive: true });
    fs.rmSync(path.join(at, ".venv"), { recursive: true });
    for (const [f, text] of Object.entries({ ...base, ...more })) {
      fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true });
      fs.writeFileSync(path.join(at, f), text);
    }
  };
  assert.deepEqual((await tried(again())).got, []);
  assert.deepEqual((await tried(again({ "node_modules/chai/index.js": "true || a", "node_modules/new/index.js": "x" }))).got, ["edit chai", "add new"]);
});

test("removed and added ones, folders the tools write in and python's own files", async () => {
  assert.deepEqual((await tried((at) => fs.rmSync(path.join(at, "node_modules/ok"), { recursive: true }))).got, ["gone ok"]);
  assert.deepEqual((await tried((at) => put(at, { "node_modules/fake/index.js": "", "node_modules/.bin/fake": "" }))).got, ["add fake"]);
  assert.deepEqual((await tried((at) => put(at, { "node_modules/.cache/x": "1", "node_modules/.package-lock.json": "{1}", ".venv/lib/python3.12/site-packages/pytest/__pycache__/x.pyc": "2" }))).got, []);
});

test("a package that turns into a link is seen", { skip: process.platform === "win32" }, async () => {
  const { got } = await tried((at) => {
    fs.rmSync(path.join(at, "node_modules/ok"), { recursive: true });
    fs.symlinkSync("../src", path.join(at, "node_modules/ok"));
  });
  assert.deepEqual(got, ["edit ok"]);
});

test("what Rust builds isn't a test file, a folder that only has the name is", async () => {
  const at = path.join(top, "rust");
  put(at, { "Cargo.toml": "[package]", "tests/a.rs": "1", "target/CACHEDIR.TAG": "Signature: 8a477f597d28d172789f06886806bc55", "target/debug/build/x/out/tests-d1a": "bin", "web/target/a.test.js": "1" });
  assert.deepEqual(Object.keys((await scan(at, "cargo test")).checks).map((p) => p.replaceAll("\\", "/")).sort(), ["tests/a.rs", "web/target/a.test.js"]);
});
