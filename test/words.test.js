import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-words-"));
const words = await import("../src/words.js");

test.after(() => fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true, maxRetries: 5 }));

const add = (path, more = {}) => ({ path, how: "add", size: 40, ...more });
const edit = (path, more = {}) => ({ path, how: "edit", size: 40, ...more });

const title = (ask, subjects, files = ["src/a.js"]) => words.titleFor({ ask, subjects, files });

test("titles follow the commits that are there already", () => {
  assert.equal(title("Handle empty lists", ["net/http: fix a race", "net: tidy", "cmd/go: say more"]), "a: handle empty lists");
  assert.equal(title("Handle empty lists", ["src: tidy", "src: say more", "cmd: go"]), "src: handle empty lists");
  assert.equal(title("Add a --json flag", ["Fixed the docs.", "Added a test.", "Removed old code."]), "Added a --json flag.");
  assert.equal(title("Add a --json flag", ["fix docs", "add test", "drop old code"]), "add a --json flag");
  assert.equal(title("the total is wrong", ["feat: one"]), "fix: change a.js");
  assert.equal(title("make it work", []), "Change a.js");
});

test("steps are listed only when each says what it was for", () => {
  const files = [edit("a.js", { on: true }), edit("b.js", { on: true })];
  const text = (...asks) => words.plainly({ files, subjects: [], jobs: asks.map((ask, i) => ({ ask, files: [files[i % 2].path] })) }).text;
  assert.equal(text("Add a total", "Fix the date"), "- Add a total\n- Fix the date");
  assert.equal(text("Fix the date", "Fix the date", "Add a total"), "- Fix the date\n- Add a total");
  assert.equal(text("Add a total", "it's still wrong"), "");
});

test("a title without a request says what the files say", () => {
  assert.equal(words.about([add("a.js"), add("b.js")]), "Add a.js and b.js");
  assert.equal(words.about([{ path: "a.js", how: "gone" }]), "Remove a.js");
  assert.equal(words.about([edit("a.js", { text: "@@\n+export function total(x) {\n" }), add("a.test.js")]), "Add total to a.js");
  assert.equal(words.about([edit("a.js"), edit("b.js"), edit("c.js")]), "Change a.js and 2 more files");
});

test("the text of a pull request has no command output in it", () => {
  assert.equal(words.saidOf("The date is fixed.\n\n[host] exit code 0\nok\n\nWant me to add a test?"), "The date is fixed.\n\nok");
  assert.equal(words.saidOf("```\n[host] exit code 0\n1 passed\n```\nDates start with the year. Let me know if that's ok."), "Dates start with the year.");
  assert.equal(words.saidOf("Done!"), "");
});

test("a model only gets what goes in, and nothing that can hold a password", () => {
  const files = [
    edit("src/a.js", { on: true, plus: 1, minus: 0, text: "diff --git\n@@ -1 +1 @@ x\n+good line" }),
    add(".env", { on: true, plus: 1, minus: 0, text: "\n@@\n+NAME=hush" }),
    add("notes.txt", { on: false, plus: 1, minus: 0, text: "\n@@\n+left out" }),
    edit("src/k.js", { on: true, keyed: true, plus: 1, minus: 0, text: "\n@@\n+const k = 'hush'" }),
    edit("package-lock.json", { on: true, plus: 9, minus: 9, text: "\n@@\n+integrity" }),
    edit("big.js", { on: true, plus: 999, minus: 0, text: `\n@@\n${"+line\n".repeat(5000)}` }),
  ];
  const { text } = words.compose({ files, jobs: null, subjects: ["one"] });
  assert.match(text, /good line/);
  for (const no of [/hush/, /left out/, /notes\.txt/, /integrity/]) assert.doesNotMatch(text, no);
  assert.ok(text.length < 4000, `${text.length}`);
  const small = words.compose({ files, jobs: null, subjects: ["one"] }, true);
  assert.doesNotMatch(small.system + small.text, /Text:|"text"/);
  assert.deepEqual(words.schema(0, true).required, ["title"]);
});

test("what a model answers is cleaned before you see it", () => {
  const plain = { titles: ["One", "Two"] };
  const read = (d, n = 0, seen = []) => words.readWords(typeof d === "string" ? d : JSON.stringify(d), n, plain, seen);
  assert.equal(read("I can't do that"), null);
  assert.equal(read({ title: "Update a.js", text: "" }), null);
  assert.equal(read({ title: "x".repeat(140), text: "" }), null);
  assert.equal(read({ title: "Add totals", text: "" }, 0, ["feat: one"]), null);
  assert.equal(read("<think>{\"title\":\"no\"}</think>```json\n{\"title\":\"Add totals\",\"text\":\"\"}\n```").title, "Add totals");
  const got = read({ title: "Fix totals (#12).", text: "Fixes #3 for @sam.\n\nCo-Authored-By: Bot <b@x>\n**Bold**", titles: ["Count prices", ""] }, 2);
  assert.deepEqual(got, { title: "Fix totals", text: "Fixes it for sam.\n\nBold", titles: ["Count prices", "Two"] });
  assert.equal(read({ title: "Add totals", text: "add totals." }).text, "");
  assert.equal(read({ title: "chore: Add totals", text: "" }, 0, ["Add one", "Drop two", "Fix three"]).title, "Add totals");
});
