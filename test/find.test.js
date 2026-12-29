import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-find-")));
process.env.MUN_HOME = path.join(top, "repo", ".mun");
const { runTool } = await import("../src/tools.js");
const { plain } = await import("../src/output.js");

const folder = path.join(top, "repo");
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  fs.writeFileSync(path.join(folder, file), text);
};
const asks = [];
const ctx = { signal: new AbortController().signal, ask: async (req) => (asks.push(req), "allow") };
const run = async (name, input) => (await runTool({ id: "f1", name: "Fin", folder }, name, input, ctx)).output;

test("search_files gives the file, line number and line", async () => {
  put("src/cart.js", "let a = 1;\n  const Total = price * 2;\n");
  put("src/tax.js", "export const total = 3;\n");
  assert.equal(await run("search_files", { query: "total" }), "src/cart.js\n2: const Total = price * 2;\nsrc/tax.js\n1: export const total = 3;");
  assert.equal(await run("search_files", { query: "total", path: "src/tax.js" }), "src/tax.js\n1: export const total = 3;");
  assert.match(await run("search_files", { query: "nothing here" }), /^No line has that/);
  await assert.rejects(run("search_files", { query: " " }), /needs some text/);
});

test("search_files takes either text, gaps and what a model escapes", async () => {
  put("src/math.js", "round(opt.age);\nx || y;\n");
  assert.equal(await run("search_files", { query: "round\\(opt\\.age", path: "src/math.js" }), "src/math.js\n1: round(opt.age);");
  assert.equal(await run("search_files", { query: "round.*age|zzz", path: "src/math.js" }), "src/math.js\n1: round(opt.age);");
  assert.equal(await run("search_files", { query: "x || y", path: "src/math.js" }), "src/math.js\n2: x || y;");
  assert.match(await run("search_files", { query: "age.*round", path: "src/math.js" }), /^No line/);
});

test("search_files leaves out links, installed files, pictures and mun's own folder", async () => {
  fs.writeFileSync(path.join(top, "secret.txt"), "needle outside\n");
  if (process.platform !== "win32") fs.symlinkSync(path.join(top, "secret.txt"), path.join(folder, "link.txt"));
  put("node_modules/x/index.js", "needle\n");
  put("dist/app.js", "needle\n");
  put("logo.png", "\0\0needle\n");
  put(".mun/keys.json", "needle\n");
  put("own.js", "needle\n");
  assert.equal(await run("search_files", { query: "needle" }), "own.js\n1: needle");
  assert.equal(await run("search_files", { query: "needle", path: "dist" }), "dist/app.js\n1: needle");
});

test("search_files stays in the agent's folder and never asks", async () => {
  await assert.rejects(run("search_files", { query: "needle", path: ".." }), /only looks in your own folder/);
  await assert.rejects(run("search_files", { query: "needle", path: ".mun" }), /only looks in your own folder/);
  assert.equal(asks.length, 0);
});

test("search_files looks in the subfolders of a folder mun keeps", async () => {
  const kept = path.join(process.env.MUN_HOME, "worktrees", "f2");
  fs.mkdirSync(path.join(kept, "src"), { recursive: true });
  fs.writeFileSync(path.join(kept, "src", "a.js"), "needle\n");
  const { output } = await runTool({ id: "f2", name: "Fay", folder: kept }, "search_files", { query: "needle" }, ctx);
  assert.equal(output, "src/a.js\n1: needle");
});

test("a search with many matches says how many it left out", async () => {
  for (let i = 0; i < 9; i++) put(`many/f${i}.txt`, "row\n".repeat(20));
  const out = await run("search_files", { query: "row", path: "many" });
  assert.match(out, /^\[180 lines match and this shows 60\./);
  assert.match(out, /\(5 more in this file\)/);
  put("many/wide.txt", `${"a".repeat(5000)}needle2${"b".repeat(5000)}`);
  const wide = await run("search_files", { query: "needle2" });
  assert.ok(wide.includes("needle2") && wide.length < 300);
});

test("read_file gives the lines asked for and only the start of a long file", async () => {
  const lines = Array.from({ length: 4000 }, (_, i) => `line number ${i + 1}`);
  put("long.txt", lines.join("\n"));
  const start = await run("read_file", { path: "long.txt" });
  assert.match(start, /^\[lines 1 to \d+ of 4000\. Find the rest with search_files, or read more with from and to\]\nline number 1\n/);
  assert.ok(start.length < 10200);
  assert.equal(await run("read_file", { path: "long.txt", from: 2000, to: 2001 }), "[lines 2000 to 2001 of 4000]\nline number 2000\nline number 2001");
  assert.equal(await run("read_file", { path: "long.txt", from: "3999" }), "[lines 3999 to 4000 of 4000]\nline number 3999\nline number 4000");
  await assert.rejects(run("read_file", { path: "long.txt", from: 5000 }), /The file has 4000 lines/);
  put("short.txt", "a\nb\n");
  assert.equal(await run("read_file", { path: "short.txt" }), "a\nb\n");
  put("one.txt", "x".repeat(30000));
  assert.match(await run("read_file", { path: "one.txt" }), /^x{10000}\n\[cut, 20000 more characters in this line\]$/);
});

test("edit_file shows the real text when only the spaces differ", async () => {
  put("sp.js", "if (a) {\n    go( 1 );\n}\n");
  await assert.rejects(run("edit_file", { path: "sp.js", old: "if (a) {\n  go( 1 );", new: "x" }), /at line 1, so copy it from here:\nif \(a\) \{\n    go\( 1 \);$/);
  await assert.rejects(run("edit_file", { path: "sp.js", old: "nope", new: "x" }), /Read those lines again/);
});

test("edit_file shows the closest lines when some of the text is wrong", async () => {
  const body = ["function one(a) {", "  const b = a + 1;", "  save(b);", "  return b;", "}"];
  put("close.js", [...Array.from({ length: 50 }, (_, i) => `const row${i} = ${i};`), ...body, "", "export { one };", ""].join("\n"));
  await assert.rejects(run("edit_file", { path: "close.js", old: "function one(x) {\n  const b = a + 1;\n  save(b);\n  return b;", new: "x" }), (err) => {
    assert.match(err.message, /The file is closest at line 51\. Copy old from here:\n/);
    assert.ok(err.message.includes(body.join("\n")) && !err.message.includes("row40"));
    return true;
  });
  await assert.rejects(run("edit_file", { path: "close.js", old: "  save(b);\n  one more\n  two more\n  three more", new: "x" }), /Read those lines again/);
  await assert.rejects(run("edit_file", { path: "close.js", old: "}\n)\n;", new: "x" }), /Read those lines again/);
});

test("list_files folds built folders and opens them by path", async () => {
  const out = await run("list_files", {});
  assert.ok(out.split("\n").includes("dist/ (folded)"));
  assert.ok(!out.includes("dist/app.js"));
  assert.equal(await run("list_files", { path: "dist" }), "app.js");
});

test("command output drops colors, progress bars and the details of tests that passed", () => {
  assert.equal(plain("\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\nend"), "ok\n100%\nend");
  const tap = "# Subtest: adds\nok 1 - adds\n  ---\n  duration_ms: 2.6\n  type: 'test'\n  ...\n# Subtest: takes\nnot ok 2 - takes\n  ---\n  duration_ms: 1\n  error: 'boom'\n  ...\n";
  assert.equal(plain(tap), "ok 1 - adds (3 ms)\nnot ok 2 - takes\n  ---\n  duration_ms: 1\n  error: 'boom'\n  ...\n");
});

test("a model on the user's own computer keeps the tools and whole files it had", async () => {
  const { tools, fit } = await import("../src/tools.js");
  const [paid, local] = [fit(tools, false), fit(tools, true)];
  assert.ok(paid.some((t) => t.name === "search_files") && !local.some((t) => t.name === "search_files"));
  assert.deepEqual(Object.keys(local.find((t) => t.name === "read_file").params.properties), ["path", "reason"]);
  assert.ok(JSON.stringify(paid.filter((t) => t.name !== "search_files" && t.name !== "read_file" && t.name !== "list_files")).length < JSON.stringify(local.filter((t) => t.name !== "read_file" && t.name !== "list_files")).length);
  const mine = { ...ctx, local: true };
  assert.equal((await runTool({ id: "f1", name: "Fin", folder }, "read_file", { path: "one.txt" }, mine)).output.length, 30000);
  assert.ok((await runTool({ id: "f1", name: "Fin", folder }, "list_files", {}, mine)).output.includes("dist/app.js"));
});

test("a search in one file shows more of it, and a common word comes first where it stands on its own", async () => {
  put("one.js", "let row;\n".repeat(50));
  assert.equal((await run("search_files", { query: "row", path: "one.js" })).split("\n").length, 51);
  put("word/a.js", "output(1);\n".repeat(70));
  put("word/z.js", "function put(a) {}\nconst Put = 1;\n");
  assert.equal(await run("search_files", { query: "put", path: "word" }), "[72 lines match and this shows 1, where it stands on its own. Search for something longer or give a path.]\nword/z.js\n1: function put(a) {}");
});

test("a read from the middle of a function says where it is", async () => {
  const read = async (path, from) => (await run("read_file", { path, from, to: from })).split("\n")[0].replace(/\. Find the rest.*\]$/, "]");
  put("deep.js", "export async function wake(r) {\n  while (r.on) {\n    if (r.due) {\n      go();\n    }\n  }\n}\nconst last = 1;\n");
  assert.equal(await read("deep.js", 4), "[lines 4 to 4 of 9, inside 1: export async function wake(r) {]");
  assert.equal(await read("deep.js", 8), "[lines 8 to 8 of 9]");
  put("deep.py", "import x\n\nclass A(B):\n    y = 1\n\n    def f(self,\n          b):\n        if b:\n\n            return 1\n");
  assert.equal(await read("deep.py", 9), "[lines 9 to 9 of 11, inside 3: class A(B):, 6: def f(self,]");
  put("shop.ts", "class Shop {\n  total = 0;\n\n  async pay(x) {\n    if (x) {\n      run();\n    }\n  }\n}\n");
  assert.equal(await read("shop.ts", 6), "[lines 6 to 6 of 10, inside 1: class Shop {, 4: async pay(x) {]");
});

test("a long file of code comes back as where its parts start", async () => {
  const body = "  const a = 1;\n".repeat(200);
  const parts = Array.from({ length: 10 }, (_, i) => `export function f${i}(x) {\n${body}  if (x) {\n  }\n}\n`);
  put("big.js", `import x from "x";\n${parts.join("")}class Shop {\n  pay(x) {\n${body}  }\n}\nconst go = async (a) => {\n};\n`);
  const out = (await run("read_file", { path: "big.js" })).split("\n");
  assert.equal(out[0], "[2248 lines, too long to show whole. This is where its parts start, so read the lines you need with from and to.]");
  assert.deepEqual(out.slice(1, 3), ["2: export function f0(x) {", "206: export function f1(x) {"]);
  assert.deepEqual(out.slice(-3).map((l) => l.replace(/^\d+/, "n")), ["n: class Shop {", "n:   pay(x) {", "n: const go = async (a) => {"]);
  assert.match(await run("read_file", { path: "big.js", from: 2 }), /^\[lines 2 to /);
  put("win.js", Array.from({ length: 10 }, (_, i) => `const f${i} = (x) => {\n${body}};\n`).join("").replaceAll("\n", "\r\n"));
  assert.match(await run("read_file", { path: "win.js" }), /starts?, so read[^\n]*\n1: const f0 = \(x\) => \{\n203: const f1/);
  put("big.txt", "just words\n".repeat(4000));
  assert.match(await run("read_file", { path: "big.txt" }), /^\[lines 1 to \d+ of 4001\. Find the rest/);
});

test("an edit that misses in a huge file answers quickly", async () => {
  put("huge.txt", "ab\n".repeat(300000));
  const at = Date.now();
  await assert.rejects(run("edit_file", { path: "huge.txt", old: `${"ab \n".repeat(3000)}cd`, new: "x" }), /The file is closest at line 1\./);
  await assert.rejects(run("edit_file", { path: "huge.txt", old: `ab\ncd${"\nzz".repeat(3000)}`, new: "x" }), /Read those lines again/);
  assert.ok(Date.now() - at < 5000, `${Date.now() - at} ms`);
});

test("a search that finds nothing says where its words are", async () => {
  fs.mkdirSync(path.join(folder, "apart"), { recursive: true });
  put("apart/a.js", "const zebra = 1;\n\nzulu();\n");
  put("apart/b.js", "zebra();\n");
  fs.writeFileSync(path.join(folder, "apart", "c.js"), "export async function giraffe(a, b) {\n");
  assert.match(await run("search_files", { query: "export function giraffe", path: "apart" }), /1: export async function giraffe/);
  assert.match(await run("search_files", { query: "function giraffe export", path: "apart" }), /^No line has that/);
  fs.rmSync(path.join(folder, "apart", "c.js"));
  assert.equal(await run("search_files", { query: "zebra zulu", path: "apart" }), "No line has that. On their own: zebra is in 2 files, zulu is in 1 file. All of them are in apart/a.js.");
  assert.equal(await run("search_files", { query: "zebra.*zoo", path: "apart" }), "No line has that. On their own: zebra is in 2 files (apart/a.js, apart/b.js), zoo is in no files.");
  assert.match(await run("search_files", { query: "zoo zap", path: "apart" }), /try a shorter piece/);
  assert.equal(await run("search_files", { query: "zulu", path: "apart/b.js" }), "Nothing in apart/b.js has that, but these do:\napart/a.js\n3: zulu();");
});
