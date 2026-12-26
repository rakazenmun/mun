import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-editor-"));
process.env.MUN_HOME = path.join(home, ".mun");
process.env.MUN_TEST_MODEL = "1";
const bin = path.join(home, "bin");
const said = path.join(home, "said.txt");
fs.mkdirSync(bin);

// a Mac with VS Code on it would open the real one
const unix = process.platform !== "win32" && !fs.existsSync("/Applications/Visual Studio Code.app");
const was = process.env.PATH;
process.env.PATH = [bin, was].join(path.delimiter);
const fake = (dir, name, more = "") => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${more}\nfor a in "$@"; do printf '%s\\0' "$a"; done > "${said}"\n`, { mode: 0o755 });
};

const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const agents = await import("../src/agent.js");
const undo = await import("../src/undo.js");
const editor = await import("../src/editor.js");
const server = await start({ port: 0, quiet: true });
const call = async (method, url, data) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return { status: res.status, ...(await res.json()) };
};

const work = path.join(home, "work");
const ada = agents.create({ keyId: "test", name: "Ada", model: "mun-test", folder: work });
const { folder } = store.getAgentData(ada.id);
const put = (name, text = "one\ntwo\n") => {
  const full = path.join(folder, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
};
const open = (file, line) => call("POST", `/api/agents/${ada.id}/open`, { path: file, line });
const got = async () => {
  for (let i = 0; i < 100 && !fs.existsSync(said); i++) await new Promise((r) => setTimeout(r, 20));
  const out = fs.readFileSync(said, "utf8").split("\0").slice(0, -1);
  fs.rmSync(said);
  return out;
};

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  server.close();
  server.closeAllConnections();
  process.env.PATH = was;
  await clear(home);
});

test("a system always has something to open a text file with", { skip: process.platform === "linux" }, () => {
  assert.ok(editor.list().some((e) => ["textedit", "notepad"].includes(e.id)));
});

test("a file from the agent's second folder opens too, and a link out of it doesn't", async () => {
  const more = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-more-")));
  fs.writeFileSync(path.join(more, "b.js"), "b\n");
  const eve = agents.create({ keyId: "test", name: "Eve", model: "mun-test", folder: path.join(home, "eve") });
  await agents.addFolder(eve.id, more);
  const { name } = store.getAgentData(eve.id).more[0];
  assert.equal(editor.target(eve.id, `${name}:b.js`), path.join(more, "b.js"));
  assert.throws(() => editor.target(eve.id, `${name}:../eve.js`), /isn't one of this agent's files/);
  if (process.platform !== "win32") {
    fs.symlinkSync("/etc/hosts", path.join(more, "out"));
    assert.throws(() => editor.target(eve.id, `${name}:out`), /link to somewhere outside/);
  }
  fs.rmSync(more, { recursive: true, force: true });
});

test("a file opens in the picked editor at the line", { skip: !unix }, async () => {
  fake(bin, "code");
  fake(bin, "subl");
  put("a.js");
  assert.ok((await call("GET", "/api/state")).editors.some((e) => e.id === "vscode"));
  await call("PATCH", "/api/settings", { editor: "vscode" });
  assert.deepEqual(await open("a.js", 2), { status: 200, name: "VS Code" });
  const [flag, at] = await got();
  assert.equal(flag, "-g");
  assert.equal(at, `${path.join(folder, "a.js")}:2`);
  await open("a.js");
  assert.deepEqual(await got(), [path.join(folder, "a.js")]);
  await call("PATCH", "/api/settings", { editor: "sublime" });
  await open("a.js", 7);
  assert.deepEqual(await got(), [`${path.join(folder, "a.js")}:7`]);
  await call("PATCH", "/api/settings", { editor: "vscode" });
});

test("a file name an agent made up is only ever a file name", { skip: !unix }, async () => {
  const flag = path.join(home, "ran");
  const nasty = ["$(touch ran).txt", "`touch ran`.txt", "a; touch ran", "a && touch ran #", "a | touch ran", "-g", "--install-extension=x.vsix", "--wait", "a\ntouch ran", "'\"", "%PATH%.txt", "a b.txt", "a:5", "a:5:1.js", "vscode:x", "~", "$HOME", "\u202etxt.exe"];
  for (const name of nasty) {
    const full = put(name);
    assert.equal((await open(name, 3)).status, 200, name);
    const args = await got();
    assert.deepEqual(args, name.includes(":") ? [full] : ["-g", `${full}:3`], name);
  }
  assert.ok(!fs.existsSync(flag) && !fs.existsSync(path.join(folder, "ran")) && !fs.existsSync(path.join(os.homedir(), "ran")));
});

test("a line that isn't a number is left out", { skip: !unix }, async () => {
  for (const line of ["5 --wait", "1;id", -3, 1.5, 1e9, null, {}, [2]]) {
    await open("a.js", line);
    assert.deepEqual(await got(), [path.join(folder, "a.js")], String(line));
  }
});

test("a script or program opens as text or not at all", { skip: !unix }, async () => {
  const flag = path.join(home, "ran");
  for (const name of ["run.sh", "run.command", "run.desktop", "run.bat", "run.app", "run"]) {
    fs.chmodSync(put(name, `#!/bin/sh\ntouch "${flag}"\n`), 0o755);
    await open(name);
    assert.deepEqual(await got(), [path.join(folder, name)]);
  }
  put("run.exe", Buffer.from("MZ\0\0\x03"));
  assert.match((await open("run.exe")).error, /isn't a text file/);
  assert.ok(!fs.existsSync(flag));
});

test("a file that opens a whole project stays closed", async () => {
  for (const name of ["x.code-workspace", "X.CODE-WORKSPACE", "x.sublime-project", "x.sublime-workspace"]) {
    put(name, "{}");
    assert.match((await open(name)).error, /opens a whole project/, name);
  }
  if (!unix) return;
  put("y.sublime-project:5", "{}");
  assert.match((await open("y.sublime-project:5")).error, /opens a whole project/);
  fs.symlinkSync("x.code-workspace", path.join(folder, "notes.txt"));
  assert.match((await open("notes.txt")).error, /opens a whole project/);
});

test("links and paths that lead out of the folder stay closed", async () => {
  fs.writeFileSync(path.join(home, "secret.txt"), "mine");
  for (const p of ["../secret.txt", path.join(home, "secret.txt"), "sub/../../secret.txt"]) assert.match((await open(p)).error, /isn't one of this agent's files/, p);
  assert.match((await open("nope.txt")).error, /gone/);
  assert.match((await open("")).error, /isn't a file/);
  assert.match((await open("sub")).error, /gone/);
  if (!unix) return;
  fs.symlinkSync(path.join(home, "secret.txt"), path.join(folder, "link.txt"));
  fs.symlinkSync(home, path.join(folder, "up"));
  fs.symlinkSync("missing", path.join(folder, "dead"));
  for (const p of ["link.txt", "up/secret.txt"]) assert.match((await open(p)).error, /link to somewhere outside/, p);
  assert.match((await open("dead")).error, /gone/);
  execFileSync("mkfifo", [path.join(folder, "pipe")]);
  assert.match((await open("pipe")).error, /isn't a file/);
});

test("a file it changed outside its folder opens, unless it's a link now", { skip: !unix }, async () => {
  const out = path.join(fs.realpathSync(home), "out.txt");
  const done = undo.track(store.getAgentData(ada.id), "write_file", "out.txt", out, "out.txt");
  fs.writeFileSync(out, "hi\n");
  done();
  await open(out, 1);
  assert.deepEqual(await got(), ["-g", `${out}:1`]);
  fs.rmSync(out);
  fs.symlinkSync(path.join(home, "secret.txt"), out);
  assert.match((await open(out)).error, /link to somewhere outside/);
});

test("a fake editor in the agent's folder is never used", { skip: !unix }, async () => {
  const own = path.join(folder, "node_modules/.bin");
  fake(own, "zed", `touch "${home}/ran"`);
  const seen = editor.found({ PATH: [own, "node_modules/.bin", ".", bin].join(path.delimiter) });
  assert.ok(seen.every((e) => e.id !== "zed"));
  assert.equal(seen.find((e) => e.id === "vscode").bin.startsWith(bin), true);
});

test("an editor id that isn't on the list runs nothing of its own", { skip: !unix }, async () => {
  await call("PATCH", "/api/settings", { editor: "/bin/sh" });
  await open("a.js");
  assert.deepEqual(await got(), [path.join(folder, "a.js")]);
});

test("an editor that fails says so", { skip: !unix }, async () => {
  await call("PATCH", "/api/settings", { editor: "zed" });
  fake(bin, "zed", "exit 3");
  assert.equal((await open("a.js")).error, "Zed didn't open.");
});

test("each editor gets the line the way it wants it", () => {
  const args = (id, line) => {
    const list = editor.known.find((e) => e.id === id);
    return list.args("/w/pom.xml", line);
  };
  assert.deepEqual(args("idea", 0), ["--line", "1", "/w/pom.xml"]);
  assert.deepEqual(args("idea", 9), ["--line", "9", "/w/pom.xml"]);
  assert.deepEqual(args("notepadpp", 9), ["-n9", "/w/pom.xml"]);
  assert.deepEqual(args("gedit", 9), ["+9", "/w/pom.xml"]);
  assert.deepEqual(args("kate", 9), ["-l", "9", "/w/pom.xml"]);
  assert.deepEqual(args("textedit", 9), ["-e", "/w/pom.xml"]);
});

test("Windows starts the program itself, never a .cmd", { skip: process.platform !== "win32" }, () => {
  const at = (...p) => path.join(home, "win", ...p);
  for (const f of [at("Programs", "Microsoft VS Code", "bin", "code.cmd"), at("Programs", "cursor", "Cursor.exe"), at("Programs", "WebStorm", "bin", "webstorm64.exe"), at("own", "bin", "code.cmd"), at("own", "Code.exe")]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "");
  }
  const seen = editor.found({ LOCALAPPDATA: at(), PATH: [at("own", "bin"), at("Programs", "Microsoft VS Code", "bin")].join(";") });
  const bins = Object.fromEntries(seen.map((e) => [e.id, e.bin]));
  assert.equal(bins.vscode, at("own", "Code.exe"));
  assert.equal(bins.cursor, at("Programs", "cursor", "Cursor.exe"));
  assert.equal(bins.webstorm, at("Programs", "WebStorm", "bin", "webstorm64.exe"));
  assert.ok(seen.every((e) => e.bin.endsWith(".exe")));
  const cmd = editor.command(seen.find((e) => e.id === "vscode"), "C:\\w\\a & calc.js", 4);
  assert.deepEqual(cmd, [at("own", "Code.exe"), ["-g", "C:\\w\\a & calc.js:4"]]);
});

test("a Mac opens JetBrains apps with the line", { skip: process.platform !== "darwin" }, () => {
  const idea = editor.known.find((e) => e.id === "idea");
  assert.deepEqual(editor.command({ ...idea, bin: "/Applications/IntelliJ IDEA CE.app/Contents/MacOS/idea" }, "/w/a.js", 4), ["/usr/bin/open", ["-na", "/Applications/IntelliJ IDEA CE.app", "--args", "--line", "4", "/w/a.js"]]);
});
