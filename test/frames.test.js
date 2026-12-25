import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-frames-home-"));
const { pointed } = await import("../src/frames.js");

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-frames-")));
const folder = path.join(top, "work");
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  fs.writeFileSync(path.join(folder, file), text);
};
put("test/a.test.js", "one\ntwo\nthree\nfour\nfive\n");
put("src/a.js", "alpha\nbeta\ngamma\n");
put("node_modules/x/i.js", "x\ny\n");
put("t.py", "def f():\n    return 1\n\nassert f() == 2\n");
fs.writeFileSync(path.join(top, "out.js"), "secret\n");
const abs = (f) => path.join(folder, f);

test("a node failure shows the lines of its stack", () => {
  const text = `not ok 1 - adds\n  location: '${abs("test/a.test.js")}:1:1'\n  stack: |-\n    file://${abs("test/a.test.js")}:3:10\n    add (${abs("src/a.js")}:2:5)\n    ${abs("node_modules/x/i.js")}:1:1\n    Test.run (node:internal/test:1047:25)`;
  assert.equal(pointed(folder, text), "test/a.test.js\n1: one\n2: two\n3: three\n4: four\nsrc/a.js\n1: alpha\n2: beta\n3: gamma");
});

test("python and plain names work too", () => {
  assert.equal(pointed(folder, 'File "t.py", line 4, in <module>'), "t.py\n2:     return 1\n3: \n4: assert f() == 2\n5: ");
  assert.equal(pointed(folder, "src/a.js(1): error"), "src/a.js\n1: alpha\n2: beta");
});

test("it shows three at most, the first two and the last", () => {
  const text = [1, 2, 3, 4, 5].map((n) => `test/a.test.js:${n}`).join("\n");
  assert.deepEqual(pointed(folder, text).split("\n").filter((l) => l === "test/a.test.js").length, 3);
  assert.match(pointed(folder, text), /5: five/);
});

test("it leaves out other folders, links, missing lines and files a rule covers", () => {
  if (process.platform !== "win32") fs.symlinkSync(path.join(top, "out.js"), abs("link.js"));
  assert.equal(pointed(folder, `${path.join(top, "out.js")}:1\n../out.js:1\nlink.js:1\nsrc/a.js:99\nsrc/none.js:1\nhttp://localhost:4000`), "");
  assert.equal(pointed(folder, "src/a.js:1", (f) => f === "src/a.js"), "");
});

test("a pipe in the folder doesn't hang mun", { skip: process.platform === "win32" }, () => {
  spawnSync("mkfifo", [abs("pipe.js")]);
  const code = `import { pointed } from ${JSON.stringify(new URL("../src/frames.js", import.meta.url).href)}; process.stdout.write("[" + pointed(${JSON.stringify(folder)}, "at pipe.js:1") + "]");`;
  assert.equal(String(spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 10000 }).stdout), "[]");
});

test("a folder that holds mun's own files never shows lines from them", () => {
  const near = fs.realpathSync(process.env.MUN_HOME);
  fs.writeFileSync(path.join(near, "chat.json"), "private\n");
  fs.mkdirSync(path.join(near, "worktrees", "a"), { recursive: true });
  fs.writeFileSync(path.join(near, "worktrees", "a", "b.js"), "mine\n");
  assert.equal(pointed(path.dirname(near), `${path.join(near, "chat.json")}:1`), "");
  assert.equal(pointed(path.join(near, "worktrees", "a"), "b.js:1"), "b.js\n1: mine\n2: ");
});
