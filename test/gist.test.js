import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gist, alike } from "../src/output.js";
import { scan, compare } from "../src/checks.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-gist-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("node's own test report keeps the failure and drops what passed", () => {
  const file = path.join(dir, "x.test.js");
  const good = Array.from({ length: 60 }, (_, i) => `test("good ${i}", () => {});`).join("\n");
  fs.writeFileSync(file, `const test = require("node:test");\nconst assert = require("node:assert/strict");\n${good}\ntest("adds up", () => assert.equal(1 + 1, 3));\n`);
  for (const how of ["tap", "spec"]) {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = () => String(spawnSync(process.execPath, ["--test", `--test-reporter=${how}`, file], { env }).stdout);
    const [a, b] = [run(), run()];
    const text = gist(a);
    assert.match(text, /adds up/);
    assert.match(text, /2 !== 3/);
    assert.ok(!text.includes("good 7"), text);
    assert.ok(text.length < a.length / 2, `${text.length} of ${a.length}`);
    assert.equal(alike(a), alike(b));
  }
});

test("a long report keeps the first failure and the end", () => {
  const text = gist(`${"warming up\n".repeat(900)}FAIL src/a.test.js\n${"detail\n".repeat(2000)}Tests: 1 failed, 40 passed`);
  assert.match(text, /^FAIL src\/a\.test\.js$/m);
  assert.ok(text.endsWith("Tests: 1 failed, 40 passed"));
  assert.ok(text.length < 3200);
});

test("times, line numbers and temp folders don't make a failure new, but other results do", () => {
  const one = "AssertionError: 3 !== 4\n  at a.js:10:5\n  ran in 1.24 s at 2026-12-24T10:00:00Z in /tmp/abc-1/x";
  const two = "AssertionError: 3 !== 4\n  at a.js:14:5\n  ran in 0.9 s at 2026-12-24T10:03:10Z in /tmp/abc-2/x";
  assert.equal(alike(one), alike(two));
  assert.notEqual(alike(one), alike(one.replace("3 !== 4", "2 !== 4")));
});

test("test files are found by name, folder, config and the command itself", async () => {
  const files = ["src/a.js", "src/latest.js", "src/a.test.ts", "tests/util.py", "app/test_views.py", "pkg/x_test.go", "src/FooTest.java", "jest.config.js", "scripts/check.sh", "node_modules/x/test/a.js", "tests/__pycache__/a.pyc", "Makefile"];
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, "p", f)), { recursive: true });
    fs.writeFileSync(path.join(dir, "p", f), "1");
  }
  const at = path.join(dir, "p");
  const { checks, mark } = await scan(at, "sh scripts/check.sh");
  assert.deepEqual(Object.keys(checks).map((p) => p.split(path.sep).join("/")).sort(), ["Makefile", "app/test_views.py", "jest.config.js", "pkg/x_test.go", "scripts/check.sh", "src/FooTest.java", "src/a.test.ts", "tests/util.py"]);
  assert.equal((await scan(at, "sh scripts/check.sh", checks)).mark, mark);
  fs.writeFileSync(path.join(at, "src", "a.js"), "22");
  const next = await scan(at, "sh scripts/check.sh", checks);
  assert.notEqual(next.mark, mark);
  assert.deepEqual(compare(checks, next.checks), []);
});

test("node's own report of a failed check comes once and without its small print", () => {
  const out = `TAP version 13
ok 1 - fine
not ok 2 - adds
  ---
  duration_ms: 1.5
  type: 'test'
  location: '/tmp/x/a.test.js:3:1'
  failureType: 'testCodeFailure'
  error: |-
    Expected values to be strictly equal:
    + actual - expected
    
    + 3
    - 4
    
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: 4
  actual: 3
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file:///tmp/x/a.test.js:4:10)
  ...
1..2
# tests 2
# suites 0
# pass 1
# fail 1
# cancelled 0
`;
  assert.equal(gist(out), ["not ok 2 - adds", "  ---", "  error: |-", "    Expected values to be strictly equal:", "    + actual - expected", "    + 3", "    - 4", "  stack: |-", "    TestContext.<anonymous> (file:///tmp/x/a.test.js:4:10)", "  ...", "# tests 2", "# pass 1", "# fail 1"].join("\n"));
  assert.match(gist(out.replace(/ {4}\+ actual[\s\S]*?- 4\n/, "").replace("'AssertionError'", "'TypeError'")), /name: 'TypeError'\n {2}expected: 4\n {2}actual: 3/);
});
