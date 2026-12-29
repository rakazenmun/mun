import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copied } from "../src/copied.js";

const top = fs.mkdtempSync(path.join(os.tmpdir(), "mun-copied-"));
fs.writeFileSync(path.join(top, "a.test.js"), 'assert.match(say(20), /limit reached: 20 a day\\./);\nassert.equal(name(), "The input was not valid.");\n');
test.after(() => fs.rmSync(top, { recursive: true, force: true }));
const see = (was, now, show = "a.js") => copied(top, [{ show, was, now }], ["a.test.js"]);

test("a value from the test that was written into the code is found", () => {
  assert.equal(see("const x = 1;\n", "const x = 1;\nreturn `${who} limit reached: 20 a day.`;\n"), "limit reached: 20 a day");
});

test("a value the code works out, plain words and what was there before are fine", () => {
  assert.equal(see("", "return `limit reached: ${n} a day.`;\n"), "");
  assert.equal(see("", 'throw new Error("The input was not valid.");\n'), "");
  assert.equal(see('say("limit reached: 20 a day");\n', 'log("limit reached: 20 a day");\n'), "");
  assert.equal(see("", 'say("limit reached: 20 a day");\n', "a.test.js"), "");
});
