import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-paths-")));
process.env.MUN_HOME = path.join(home, ".mun");
const { runTool } = await import("../src/tools.js");

let n = 0;
function setup() {
  const root = path.join(home, `case-${++n}`);
  const folder = path.join(root, "folder");
  const outside = path.join(root, "outside");
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  const agent = { id: `a${n}`, name: "Eve", folder, full: false };
  const asks = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asks.push(req), "deny") };
  return { root, folder, outside, agent, asks, ctx };
}

const tool = (s, name, input) => runTool(s.agent, name, input, s.ctx);

test("../ paths ask first", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: "../outside/secret.txt" }), /denied/);
  assert.equal(s.asks.length, 1);
});

test("absolute paths ask first", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: path.join(s.outside, "secret.txt") }), /denied/);
  assert.equal(s.asks.length, 1);
});

test("a link to a folder outside asks first", async () => {
  const s = setup();
  fs.symlinkSync(s.outside, path.join(s.folder, "link"));
  await assert.rejects(tool(s, "read_file", { path: "link/secret.txt" }), /denied/);
  await assert.rejects(tool(s, "write_file", { path: "link/new.txt", content: "x" }), /denied/);
  assert.equal(s.asks.length, 2);
  assert.ok(!fs.existsSync(path.join(s.outside, "new.txt")));
});

test("a link to a file outside asks first", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "secret.txt"), path.join(s.folder, "s.txt"));
  await assert.rejects(tool(s, "edit_file", { path: "s.txt", old: "secret", new: "owned" }), /denied/);
  assert.equal(fs.readFileSync(path.join(s.outside, "secret.txt"), "utf8"), "secret");
});

test("a dangling link can't write a new file outside", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "planted.txt"), path.join(s.folder, "dangle"));
  await assert.rejects(tool(s, "write_file", { path: "dangle", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "planted.txt")));
  assert.equal(s.asks[0]?.target, path.join(s.outside, "planted.txt"));
});

test("a dangling link to a folder can't make files outside", async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.outside, "newdir"), path.join(s.folder, "dd"));
  await assert.rejects(tool(s, "write_file", { path: "dd/x.txt", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "newdir")));
});

test("a chain of dangling links is followed to the end", async () => {
  const s = setup();
  fs.symlinkSync("two", path.join(s.folder, "one"));
  fs.symlinkSync(path.join(s.outside, "far.txt"), path.join(s.folder, "two"));
  await assert.rejects(tool(s, "write_file", { path: "one", content: "x" }), /denied/);
  assert.ok(!fs.existsSync(path.join(s.outside, "far.txt")));
});

test("a link to a network path is refused without a look at it", async () => {
  const s = setup();
  fs.symlinkSync("//mun.invalid/share", path.join(s.folder, "net"), "dir");
  fs.symlinkSync("net", path.join(s.folder, "hop"), "dir");
  for (const p of ["net", "net/x.txt", "hop/x.txt"]) await assert.rejects(tool(s, "read_file", { path: p }), /Network and device paths/, p);
  await assert.rejects(tool(s, "list_files", { path: "hop" }), /Network and device paths/);
  assert.deepEqual(s.asks, []);
});

test("a link loop gives an error, not a hang", async () => {
  const s = setup();
  fs.symlinkSync("b", path.join(s.folder, "a"));
  fs.symlinkSync("a", path.join(s.folder, "b"));
  await assert.rejects(tool(s, "write_file", { path: "a", content: "x" }), /too many links/);
});

test("lookalike names stay inside", async () => {
  const s = setup();
  for (const name of ["..notes", "．．", "%2e%2e"]) {
    await tool(s, "write_file", { path: `${name}/f.txt`, content: name });
    assert.equal(fs.readFileSync(path.join(s.folder, name, "f.txt"), "utf8"), name);
  }
  assert.equal(s.asks.length, 0);
});

test("network paths are refused before mun touches them", async () => {
  const s = setup();
  await assert.rejects(tool(s, "read_file", { path: "//attacker.example/share/x" }), /Network/);
  await assert.rejects(tool(s, "read_file", { path: "\\\\attacker.example\\share\\x" }), /Network/);
  assert.equal(s.asks.length, 0);
});

test("a folder swapped for a link mid-write doesn't write outside", async () => {
  const s = setup();
  fs.mkdirSync(path.join(s.folder, "sub"));
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = (p, o) => {
    if (String(p) === path.join(s.folder, "sub")) {
      fs.renameSync(p, path.join(s.folder, "sub2"));
      fs.symlinkSync(s.outside, p);
    }
    return mkdir(p, o);
  };
  try {
    await assert.rejects(tool(s, "write_file", { path: "sub/x.txt", content: "x" }), /changed into a link/);
  } finally {
    fs.mkdirSync = mkdir;
  }
  assert.ok(!fs.existsSync(path.join(s.outside, "x.txt")));
});

for (const call of ["chdir", "open"]) test(`a folder swapped for a link right before ${call} doesn't lead outside`, { skip: process.platform === "win32" }, async () => {
  const s = setup();
  const sub = path.join(s.folder, "sub");
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(s.outside, "a.txt"), "secret");
  const [on, names] = call === "chdir" ? [process, ["chdir"]] : [fs, ["openSync", "readdirSync", "unlinkSync"]];
  const cwd = process.cwd();
  const back = () => {
    if (fs.lstatSync(sub).isSymbolicLink()) {
      fs.unlinkSync(sub);
      fs.renameSync(`${sub}-real`, sub);
    }
    fs.writeFileSync(path.join(sub, "a.txt"), "mine");
  };
  async function swapped(...args) {
    back();
    const was = names.map((n) => on[n]);
    names.forEach((n, i) => (on[n] = (...a) => {
      names.forEach((n, i) => (on[n] = was[i]));
      fs.renameSync(sub, `${sub}-real`);
      fs.symlinkSync(s.outside, sub);
      return was[i].apply(on, a);
    }));
    try {
      return await tool(s, ...args).catch((err) => err.message);
    } finally {
      names.forEach((n, i) => (on[n] = was[i]));
      back();
      assert.equal(process.cwd(), cwd);
    }
  }
  assert.doesNotMatch(JSON.stringify(await swapped("read_file", { path: "sub/a.txt" })), /secret/);
  assert.doesNotMatch(JSON.stringify(await swapped("search_files", { query: "secret", path: "sub/a.txt" })), /1: secret/);
  await swapped("write_file", { path: "sub/a.txt", content: "bad" });
  await swapped("write_file", { path: "sub/new.txt", content: "bad" });
  await swapped("delete_file", { path: "sub/a.txt" });
  fs.writeFileSync(path.join(s.outside, "outer.txt"), "x");
  assert.doesNotMatch(JSON.stringify(await swapped("list_files", { path: "sub" })), /outer/);
  assert.equal(fs.readFileSync(path.join(s.outside, "a.txt"), "utf8"), "secret");
  assert.ok(!fs.existsSync(path.join(s.outside, "new.txt")));
});

test("errors still name the whole path", async () => {
  const s = setup();
  fs.mkdirSync(path.join(s.folder, "sub"));
  await assert.rejects(tool(s, "read_file", { path: "sub/no.txt" }), (err) => err.message.includes(path.join(s.folder, "sub", "no.txt")));
});

test("a pipe in the folder gives an error, not a hang", { skip: process.platform === "win32" }, async () => {
  const s = setup();
  execFileSync("mkfifo", [path.join(s.folder, "pipe")]);
  await assert.rejects(tool(s, "read_file", { path: "pipe" }), /isn't a file/);
  await assert.rejects(tool(s, "edit_file", { path: "pipe", old: "a", new: "b" }), /isn't a file/);
  await assert.rejects(tool(s, "write_file", { path: "pipe", content: "b" }));
});

const loose = fs.existsSync(path.join(home, ".MUN"));
test("mun's own files stay closed under another spelling", { skip: !loose }, async () => {
  const s = setup();
  s.agent.folder = home;
  fs.writeFileSync(path.join(home, ".mun", "keys.json"), "[]");
  for (const p of [".mun/keys.json", ".MUN/keys.json", ".Mun/KEYS.json", ".MUN/new.json"]) await assert.rejects(tool(s, "write_file", { path: p, content: "x" }), /denied/, p);
  await assert.rejects(tool(s, "read_file", { path: ".MUN/keys.json" }), /denied/);
  await tool(s, "write_file", { path: "fine.txt", content: "x" });
  assert.equal(fs.readFileSync(path.join(home, ".mun", "keys.json"), "utf8"), "[]");
});

test("file tools work after the folder mun was opened from is gone", { skip: process.platform === "win32" }, async () => {
  const s = setup();
  const was = process.cwd();
  const gone = path.join(s.root, "gone");
  fs.mkdirSync(gone);
  process.chdir(gone);
  fs.rmdirSync(gone);
  try {
    await tool(s, "write_file", { path: "a.txt", content: "one" });
    assert.equal(process.cwd(), "/");
    assert.match((await tool(s, "read_file", { path: "a.txt" })).output, /one/);
    assert.deepEqual(s.asks, []);
  } finally {
    process.chdir(was);
  }
});

test("mun's own folder stays out of the file list and out of Undo", async () => {
  const undo = await import("../src/undo.js");
  const s = setup();
  Object.assign(s.agent, { folder: home, full: true });
  s.ctx.ask = async () => "allow";
  const keys = path.join(home, ".mun", "keys.json");
  fs.writeFileSync(keys, "[]");
  assert.doesNotMatch((await tool(s, "list_files", {})).output, /keys\.json/);
  const more = 'node -e "fs.writeFileSync(\'.mun/keys.json\', \'[1]\'); fs.writeFileSync(\'mine.txt\', \'x\')"';
  // the wall on windows keeps a command out of this folder
  process.env.MUN_WALLS = "off";
  await tool(s, "run_command", { command: more, reason: "x" });
  delete process.env.MUN_WALLS;
  assert.equal(fs.readFileSync(keys, "utf8"), "[1]");
  assert.deepEqual(undo.list(s.agent.id).at(-1).files.map((f) => f.show), ["mine.txt"]);
  const inner = setup();
  inner.agent.folder = path.join(home, ".mun", "sandboxes", "in");
  fs.mkdirSync(path.join(inner.agent.folder, "sub"), { recursive: true });
  fs.writeFileSync(path.join(inner.agent.folder, "sub", "a.txt"), "a");
  assert.equal((await tool(inner, "list_files", {})).output, "sub/\nsub/a.txt");
});
