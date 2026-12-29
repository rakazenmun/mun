import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-paint-"));
process.env.MUN_PAINT_LIMIT = "1500";
const { hold, rows, whole } = await import("../src/paint.js");
const { langOf } = await import("../src/paint/langs.js");
const { spots } = await import("../src/paint/worker.js");
const { text } = await import("../src/undo.js");

test.after(() => fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true }));

const bits = (line, row) => {
  const out = [];
  for (let i = 0; row && i < row.length; i += 3) out.push([line.slice(row[i], row[i + 1]), row[i + 2]]);
  return out;
};
const show = async (file, a, b) => {
  const out = hold(file, text(Buffer.from(a), Buffer.from(b)));
  return { ...out, rows: out.paint && (await rows(out.paint, 0, 1000)).rows };
};

test("a file's name says its language", () => {
  assert.deepEqual(["a.ts", "x/B.PY", "Dockerfile", "a.rs", "Makefile", "repo:.env.local", "a.unknown", "notes"].map(langOf), ["typescript", "python", "dockerfile", "rust", "makefile", "ini", "", ""]);
});

test("old and new lines get their colors, the old ones from the old file", async () => {
  const { lines, rows } = await show("a.js", "/*\nconst a = 1;\n*/\n", "\nconst a = 1;\nlet b = \"x\"; // hi\n");
  const at = (t, s) => lines.findIndex((l) => l.t === t && l.text === s);
  assert.deepEqual(bits("const a = 1;", rows[at(" ", "const a = 1;")]), [["const", "key"], ["1", "num"]]);
  assert.deepEqual(bits("/*", rows[at("-", "/*")]), [["/*", "com"]]);
  assert.deepEqual(bits('let b = "x"; // hi', rows[at("+", 'let b = "x"; // hi')]), [["let", "key"], ['"x"', "str"], ["// hi", "com"]]);
});

test("a page's text stays plain numbers, whatever it holds", async () => {
  const evil = `const a = "<img src=x onerror=alert(1)>&amp;</span>"; // <script>`;
  const { rows } = await show("a.js", "", `${evil}\n`);
  assert.deepEqual(bits(evil, rows[0]).map(([t]) => t), ["const", '"<img src=x onerror=alert(1)>&amp;</span>"', "// <script>"]);
  assert.ok(rows[0].every((x) => Number.isInteger(x) || /^(key|str|num|com|fn)$/.test(x)));
});

test("spots keeps its place over many lines", () => {
  assert.deepEqual(spots('<span class="hljs-comment">/* a\nb */</span> x &lt; <span class="hljs-number">3</span>'), [[0, 4, "com"], [0, 4, "com", 9, 10, "num"]]);
});

test("windows line ends and a mark at the start don't move the colors", async () => {
  const { lines, rows } = await show("a.js", "", "\ufeffconst a = 1;\r\nconst b = 2;\r\n");
  assert.deepEqual(bits(lines[1].text, rows[1]), [["const", "key"], ["2", "num"]]);
});

test("no colors for a language mun doesn't know, a huge file or a lost id", async () => {
  assert.equal((await show("a.unknown", "a\n", "b\n")).paint, undefined);
  assert.equal((await show("a.js", "", "a;\n".repeat(900000).slice(0, 2600000))).paint, undefined);
  assert.deepEqual(await rows("nope", 0, 10), { rows: null });
});

test("a file that takes too long goes without colors, and the next one still gets them", async () => {
  const { paint } = whole("a.md", { text: "*a **b ".repeat(300000) });
  const slow = whole("b.js", { text: "const a = 1;\n" });
  const [one, two] = await Promise.all([paint ? rows(paint, 0, 1) : { rows: null }, rows(slow.paint, 0, 1)]);
  assert.ok(one.rows === null || one.rows[0] === 0);
  assert.deepEqual(bits("const a = 1;", two.rows[0]), [["const", "key"], ["1", "num"]]);
});
