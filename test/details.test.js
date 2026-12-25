import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

process.env.MUN_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-details-")));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { runTool } = await import("../src/tools.js");
const undo = await import("../src/undo.js");
const docs = await import("../src/docs.js");
const { explain } = await import("../src/errors.js");
const { start } = await import("../src/server.js");
const win = process.platform === "win32";

let n = 0;
function setup(files = {}) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-details-f-")));
  const agent = { id: `d${++n}`, name: "Dot", folder };
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asked.push(req), "allow") };
  const at = (p) => path.join(folder, p);
  for (const [p, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(p)), { recursive: true });
    fs.writeFileSync(at(p), data);
  }
  return { agent, asked, at, read: (p) => fs.readFileSync(at(p), "utf8"), run: async (name, input) => (await runTool(agent, name, input, ctx)).output };
}

test("edit_file keeps Windows line breaks", async () => {
  const s = setup({ "a.txt": "one\r\ntwo\r\nthree\r\n", "b.txt": "one\r\ntwo\nthree\r\n" });
  await s.run("edit_file", { path: "a.txt", old: "one\ntwo", new: "1\n1.5\n2" });
  assert.equal(s.read("a.txt"), "1\r\n1.5\r\n2\r\nthree\r\n");
  await s.run("edit_file", { path: "a.txt", old: "2\r\nthree", new: "2\r\n3" });
  assert.equal(s.read("a.txt"), "1\r\n1.5\r\n2\r\n3\r\n");
  await s.run("edit_file", { path: "b.txt", old: "two\nthree", new: "2\n3" });
  assert.equal(s.read("b.txt"), "one\r\n2\n3\r\n");
});
