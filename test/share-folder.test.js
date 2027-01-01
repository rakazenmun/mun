import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-share-")));
process.env.MUN_HOME = path.join(top, "home");
const { fromShare } = await import("../src/procs.js");
const { run } = await import("../src/tools.js");

const drive = `\\\\127.0.0.1\\${top[0]}$${top.slice(2)}`;
const real = process.platform === "win32" && fs.existsSync(drive);

test("only a folder on the network takes the way around", () => {
  for (const dir of ["C:\\Users\\me", "C:/Users/me", "\\\\?\\C:\\Users\\me", "\\\\.\\pipe\\x"]) assert.equal(fromShare("dir", dir, "win32"), null, dir);
  for (const dir of ["\\\\server\\share\\repo", "//server/share/repo", "\\\\wsl$\\Ubuntu\\home\\me", "\\\\wsl.localhost\\Ubuntu\\home\\me", "\\\\?\\UNC\\server\\share"]) assert.ok(fromShare("dir", dir, "win32"), dir);
  assert.equal(fromShare("ls", "//server/share", "linux"), null);
});

test("a command in a network folder runs there, with its own exit code", { skip: !real && "needs a shared drive on Windows" }, async () => {
  const at = path.join(drive, "my app & é (1)");
  fs.mkdirSync(at);
  const go = (command) => run(command, at, new AbortController().signal, "user");
  const out = async (command) => (await go(command)).replace(/^exit code (\d+)\n/, "$1 ").trim();
  assert.match(await out("cd"), /^0 [A-Z]:\\.*my app & é \(1\)$/);
  assert.match(await out('echo "%CD%"'), /^0 "[A-Z]:\\.*my app & é \(1\)"$/);
  assert.equal(await out("echo one> a.txt"), "0");
  assert.equal(fs.readFileSync(path.join(at, "a.txt"), "utf8").trim(), "one");
  assert.equal(await out("echo a&& echo b| findstr b"), "0 a\nb");
  assert.equal(await out("if 1==1 (echo yes) else (echo no)"), "0 yes");
  assert.equal(await out('echo "a & b" ^& c 100%'), '0 "a & b" & c 100%');
  for (const [command, code] of [["exit 4", "4"], ['node -e "process.exit(7)"', "7"], ["dir nope", "1"], ["nosuchprogram", "1"]]) assert.match(await go(command), new RegExp(`^exit code ${code}\n`), command);
});

test("a network folder that's gone is an error, and nothing runs", { skip: !real && "needs a shared drive on Windows" }, async () => {
  const mark = path.join(top, "ran.txt");
  assert.match(await run(`echo x > "${mark}" & echo y`, path.join(drive, "gone"), new AbortController().signal, "user"), /^exit code 1\n/);
  assert.equal(fs.existsSync(mark), false);
});
