import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";

const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-small-test-")));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });
const { start } = await import("../src/server.js");
const { overlap, tip, unfold } = await import("../src/small.js");
const { mend } = await import("../src/providers/mend.js");
const { tools } = await import("../src/tools.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const local = await api("POST", "/api/keys", { provider: "ollama", label: "local", url: mock.url });
const paid = await api("POST", "/api/keys", { provider: "anthropic", label: "paid", secret: "sk-ant-example-key" });
let n = 0;

async function job(ask, items, steps, { key = local, choice = "once", model = "qwen3:8b", think, command } = {}) {
  const name = `Ada${++n}`;
  const folder = path.join(top, name);
  fs.mkdirSync(folder);
  for (const [f, text] of Object.entries(items)) fs.writeFileSync(path.join(folder, f), text);
  const a = await api("POST", "/api/agents", { keyId: key.id, name, model: key === local ? model : "claude-test", folder, think, ...(command && { full: true }) });
  if (key === local) mock.queue.ollama = steps;
  else mock.queue.anthropic = steps;
  const from = mock.seen.length;
  if (command) await api("POST", `/api/agents/${a.id}/goal`, { text: ask, command });
  else await api("POST", "/api/chat", { to: name, text: ask });
  const end = Date.now() + 20000;
  for (let calm = 0; calm < 3; ) {
    if (Date.now() > end) throw new Error("timed out");
    const s = await api("GET", "/api/state");
    for (const q of s.requests) await api("POST", `/api/requests/${q.id}`, { choice });
    calm = s.agents.find((x) => x.id === a.id).status === "idle" ? calm + 1 : 0;
    await new Promise((r) => setTimeout(r, 25));
  }
  const said = (await api("GET", "/api/state")).chat.filter((m) => m.from === name).map((m) => m.text);
  await api("DELETE", `/api/agents/${a.id}`);
  const sent = mock.seen.slice(from).filter((s) => s.body?.messages && s.body.stream).map((s) => s.body);
  return { said, sent, left: steps.length, file: (f) => fs.readFileSync(path.join(folder, f), "utf8"), last: () => JSON.stringify(sent.at(-1).messages.at(-1)) };
}

const use = (tool, input) => [{ tool, input }];
const say = (text) => [{ text }];

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("a file written as one long line gets its line breaks back", async () => {
  assert.equal(unfold("| a |\\n|---|\\n| b |\\n"), "| a |\n|---|\n| b |\n");
  assert.equal(unfold('print("a\\nb\\nc")'), 'print("a\\nb\\nc")');
  assert.equal(unfold('x = "a\\n"\ny = 1\n'), 'x = "a\\n"\ny = 1\n');
  assert.equal(unfold("it's one\\nit's two\\nit's three\\nthat's all"), "it's one\nit's two\nit's three\nthat's all");
  const { file } = await job("Make a table in team.md", {}, [use("write_file", { path: "team.md", content: "| a |\\n|---|\\n| b |" }), say("Done.")]);
  assert.equal(file("team.md"), "| a |\n|---|\n| b |");
});

test("a line with a text that has breaks of its own stays one line", async () => {
  for (const x of ['const help = "Usage:\\n  add\\n  list\\n  done\\n";', "print(f'a\\nb\\nc\\nd')", '{"text":"it\'s a\\nb\\nc\\nd"}', "printf 'a\\nb\\nc\\n'"]) assert.equal(unfold(x, "a.js"), x);
  const { file } = await job("Add done to the help in a.js", { "a.js": 'const help = "Usage:\\n  add\\n  list\\n";\nconsole.log(help);\n' }, [use("edit_file", { path: "a.js", old: 'const help = "Usage:\\n  add\\n  list\\n";', new: 'const help = "Usage:\\n  add\\n  list\\n  done\\n";' }), say("Done."), say("Done.")]);
  assert.equal(file("a.js"), 'const help = "Usage:\\n  add\\n  list\\n  done\\n";\nconsole.log(help);\n');
});

test("an edit whose new text runs on into the next lines doesn't write them twice", async () => {
  const text = "function a() {\n  return 1;\n}\n\nmodule.exports = { a };\n";
  const fix = (old, now) => {
    const got = overlap(text, old, now);
    return text.replace(got.old, () => got.now);
  };
  const right = text.replace("1", "2");
  assert.equal(fix("  return 1;", "  return 2;\n}\n\nmodule.exports = { a }"), right);
  assert.equal(fix("return 1;", right), right);
  assert.equal(fix("  return 1;", "  return 2;"), right);
  assert.equal(fix("  return 1;", "  if (x) {\n    return 2;\n  }"), text.replace("  return 1;", "  if (x) {\n    return 2;\n  }"));
  const { file, last } = await job("Return 2 in a.js", { "a.js": text }, [use("edit_file", { path: "a.js", old: "  return 1;", new: "  return 2;\n}\n\nmodule.exports = { a };" }), say("Done, is that fine?"), say("Done.")]);
  assert.equal(file("a.js"), text.replace("1", "2"));
  assert.match(last(), /haven't run it.*node a\.js/);
});

test("a local model sees a file before it writes over it", async () => {
  const { file, sent } = await job("Print hi in a.js", { "a.js": "keep();\n" }, [use("write_file", { path: "a.js", content: "hi();\n" }), use("write_file", { path: "a.js", content: "keep();\nhi();\n" }), use("run_command", { command: "node a.js", reason: "try" }), say("It can't run here?")]);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /haven't read it.*keep\(\);/);
  assert.equal(file("a.js"), "keep();\nhi();\n");
});

test("a fix that only stands in the answer sends the agent back to the file", async () => {
  const { file, said } = await job("Fix a.js", { "a.js": "throw 1;\n" }, [use("run_command", { command: "node a.js", reason: "try" }), say("Change it to:\n```js\nlet a = 1;\n```"), use("read_file", { path: "a.js" }), use("edit_file", { path: "a.js", old: "throw 1;", new: "let a = 1;" }), use("run_command", { command: "node a.js", reason: "try" }), say("Fixed.")]);
  assert.equal(file("a.js"), "let a = 1;\n");
  assert.deepEqual(said, ["Fixed."]);
});

test("a message isn't sent while its job still fails, and goes out on the next try", async () => {
  const bad = use("send_message", { to: "user", text: "All good." });
  const { said, sent } = await job("Run a.js", { "a.js": "throw 1;\n" }, [use("run_command", { command: "node a.js", reason: "try" }), bad, bad]);
  assert.match(JSON.stringify(sent.at(-1).messages.at(-1)), /Not sent yet. The last command failed/);
  assert.deepEqual(said, ["All good."]);
});

test("the ask said back doesn't count as an answer", async () => {
  const { said, last } = await job("Which day is the van booked for?", {}, [say("[chat] user to you: Which day is the van booked for?"), say("Thursday.")]);
  assert.deepEqual(said, ["Thursday."]);
  assert.match(last(), /no reply/);
});

test("saying no to a command isn't met with another ask to run it", async () => {
  const { said, left } = await job("Print hi in a.js", {}, [use("write_file", { path: "a.js", content: "hi();\n" }), use("run_command", { command: "node a.js", reason: "try" }), say("Made it.")], { choice: "deny" });
  assert.deepEqual(said, ["Made it."]);
  assert.equal(left, 0);
});

test("a paid model gets none of this", async () => {
  const { said, sent } = await job("Print hi in a.js", { "a.js": "keep();\n" }, [use("write_file", { path: "a.js", content: "hi();\n" }), use("edit_file", { path: "a.js", old: "hi", new: "ho" }), say("Made it.")], { key: paid });
  assert.deepEqual(said, ["Made it."]);
  const text = JSON.stringify(sent.at(-1).messages);
  assert.match(text, /Replaced a\.js \(1 line\)\."/);
  assert.match(text, /Changed 1 place in a\.js, line 1\."/);
});

test("a local model can move files, undo puts them back and a paid model never sees the tool", async () => {
  const { sent, file } = await job("Move a.txt into notes", { "a.txt": "hi\n", "b.txt": "yo\n" }, [use("move_file", { path: "a.txt", to: "notes/" }), use("move_file", { path: "b.txt", to: "notes/a.txt" }), use("move_file", { path: "b.txt", to: "../out.txt" }), say("Moved.")]);
  assert.equal(file("notes/a.txt"), "hi\n");
  assert.equal(file("b.txt"), "yo\n");
  const got = sent.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.deepEqual(got, [`Moved a.txt to ${path.join("notes", "a.txt")}. Your top folder still has: b.txt.`, `There already is a ${path.join("notes", "a.txt")}, so nothing was moved.`, "move_file only moves files in your own folder. Use run_command for anything else."]);
  const cloud = await job("hi", {}, [say("hi")], { key: paid });
  assert.ok(!cloud.sent[0].tools.some((t) => t.name === "move_file"));
  const folder = path.join(top, "undone");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.sh"), "x", { mode: 0o755 });
  const { runTool } = await import("../src/tools.js");
  const undo = await import("../src/undo.js");
  await runTool({ id: "mover", folder }, "move_file", { path: "a.sh", to: "bin/b.sh" }, { ask: async () => "deny" });
  assert.deepEqual(fs.readdirSync(folder), ["bin"]);
  undo.undo("mover", undo.list("mover").at(-1).id);
  assert.equal(fs.readFileSync(path.join(folder, "a.sh"), "utf8"), "x");
  assert.ok(!fs.existsSync(path.join(folder, "bin", "b.sh")));
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(folder, "a.sh")).mode & 0o777, 0o755);
});

test("an edit with the wrong quotes or spaces still lands", async () => {
  const { file } = await job("Rename it", { "a.txt": "  say(\"hi\");\n  stop();\n" }, [use("edit_file", { path: "a.txt", old: "say('hi')\nstop()", new: "say('ho');\nstop();" }), say("Done.")]);
  assert.equal(file("a.txt"), "  say('ho');\n  stop();\n");
});

test("a second miss in the same file shows the whole file", async () => {
  const miss = use("edit_file", { path: "a.txt", old: "nothing like it", new: "b" });
  const { sent } = await job("Change it", { "a.txt": "one\ntwo\n" }, [miss, miss, say("I can't?")]);
  assert.match(JSON.stringify(sent[2].messages.at(-1)), /all of a\.txt right now.*one.*whole new text of a\.txt/);
});

test("a file the user named and nobody made is brought up once", async () => {
  const { said, last } = await job("Make menu.txt with the prices in prices.txt", {}, [use("write_file", { path: "menu.txt", content: "tea 1\n" }), say("Done."), say("Done now.")]);
  assert.match(last(), /names prices\.txt, and that file isn't in your folder/);
  assert.deepEqual(said, ["Done now."]);
});

test("a picture written as text is turned down", async () => {
  const { sent } = await job("Move dog.jpg into photos", { "dog.jpg": "x" }, [use("write_file", { path: "photos/dog.jpg", content: "dog.jpg" }), use("write_file", { path: "notes/ideas.txt", content: "ideas.txt" }), say("I can't?")]);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /can't make dog\.jpg.*move_file/);
  assert.match(JSON.stringify(sent[2].messages.at(-1)), /only the words ideas\.txt/);
});

test("a call qwen writes in tags still runs when a tag closes wrong", async () => {
  const code = 'if (a < b) {\n  html = "<b>x</b>";\n}\n';
  const tag = (k, v) => `<parameter=${k}>\n${v}\n</parameter>\n`;
  const raw = `<tool_call>\n<function=write_file>\n${tag("path", "a.js")}${tag("content", code)}</parameter>\n</function>\n</tool_call>`;
  const read = (text) => mend(text, tools).map((c) => [c.name, c.input]);
  assert.deepEqual(read(raw), [["write_file", { path: "a.js", content: code }]]);
  assert.deepEqual(read(`<function=edit_file>\n${tag("path", "a.js")}<parameter=old>\n  one\n<parameter=new>\n  two\n</parameter>\n${tag("all", "True")}`), [["edit_file", { path: "a.js", old: "  one\n", new: "  two", all: true }]]);
  assert.deepEqual(read(`<function=no_such>\n${tag("path", "a")}</function>`), []);
  assert.deepEqual(read(`<function=write_file>\n${tag("path", "a")}</function>`), []);
  const half = "<tool_call>\n<function=write_file>\n<parameter=path>\na.js\n</parameter>\n</parameter>";
  const { file, said, sent } = await job("Write a.js", {}, [[{ text: "Now I write it." }, { raw: half }], [{ raw: half }], [{ raw }], use("run_command", { command: "node --check a.js", reason: "try" }), say("Done.")]);
  assert.equal(file("a.js"), code);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /tool call was broken.*close each tag/);
  assert.deepEqual(said, ["Done."]);
});

test("a small model that talks and talks in a job with a test is told to try a change", async () => {
  const long = Array.from({ length: 400 }, (_, i) => `Wait, line ${i} may be it.`).join(" ");
  const items = { "a.js": "exports.n = 1;\n", "check.js": 'process.exit(require("./a.js").n === 2 ? 0 : 1);\n' };
  const { file, said, sent } = await job("Make it 2", items, [[{ text: long }], use("edit_file", { path: "a.js", old: "1", new: "2" }), say("Done.")], { command: "node check.js" });
  assert.equal(file("a.js"), "exports.n = 2;\n");
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /wrote a lot and did nothing yet/);
  assert.deepEqual(said, ["Done."]);
  const chat = await job("Tell me all of it", {}, [[{ text: long }]]);
  assert.equal(chat.said[0], long);
});

test("a small model that only reads in a job with a test is told to try something", async () => {
  const items = { "a.js": "exports.n = 1;\n", "check.js": 'process.exit(require("./a.js").n === 2 ? 0 : 1);\n', ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}.js`, `// ${i}\n`])) };
  const { file, sent } = await job("Make it 2", items, [...Array.from({ length: 8 }, (_, i) => use("read_file", { path: `f${i}.js` })), use("edit_file", { path: "a.js", old: "1", new: "2" }), say("Done.")], { command: "node check.js" });
  assert.equal(file("a.js"), "exports.n = 2;\n");
  assert.deepEqual(sent.map((s) => /changed nothing yet/.test(JSON.stringify(s.messages.at(-1)))), [false, false, false, false, false, false, false, true, false, false]);
});

test("a slash means the agent's own folder when nothing else is there", async () => {
  const { sent } = await job("Look in notes", { "a.txt": "hi\n" }, [use("list_files", { path: "/" }), use("read_file", { path: "/a.txt" }), use("list_files", { path: os.homedir() }), say("Can't I?")], { choice: "deny" });
  const got = sent.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.deepEqual(got.slice(0, 2), ["a.txt", "hi\n"]);
  assert.match(got[2], /denied/);
});

test("a tool call ollama dropped for its broken json still runs", async () => {
  const text = '# Backup\n\nIt keeps "five" copies.\n```sh\nbackup {"zip": true}\n```\n';
  const raw = `<tool_call>\n{"name": "write_file", "arguments": {"path": "README.md", "content": "${text}", "reason": "flags"}}\n</tool_call>`;
  assert.deepEqual(mend(raw, tools).map((c) => [c.name, c.input]), [["write_file", { path: "README.md", content: text, reason: "flags" }]]);
  assert.deepEqual(mend('<tool_call>{"name": "edit_file", "arguments": {"path": "a.py", "all": false, "old": "say("a")", "new": "say(\\"b\\")\\n"}}', tools).map((c) => c.input), [{ path: "a.py", all: false, old: 'say("a")', new: 'say("b")\n' }]);
  assert.deepEqual(mend('<tool_call>{"name": "write_file", "arguments": {"path": "a.py"', tools), []);
  assert.deepEqual(mend('<tool_call>{"name": "no_such", "arguments": {"path": "a.py"}}', tools), []);
  const { file, said, sent } = await job("Write the readme", {}, [[{ raw }], [{ raw: '<tool_call>{"name": "write_file", "arg' }], say("Done.")]);
  assert.equal(file("README.md"), text);
  assert.match(JSON.stringify(sent.at(-1).messages.at(-1)), /tool call was broken/);
  assert.deepEqual(said, ["Done."]);
});

test("a rename tells what still has the old name, and asks once more at the end", async () => {
  const items = { "a.js": "getUser();\n", "b.js": "getUser();\n" };
  const swap = (path) => use("edit_file", { path, old: "getUser();", new: "findUser();" });
  const { sent, said, file } = await job("Rename getUser to findUser in every file", items, [swap("a.js"), say("All done."), swap("b.js"), use("run_command", { command: "node --check a.js b.js", reason: "check" }), say("Renamed.")]);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /getUser is still in this line:.*b\.js.*1: getUser/);
  assert.match(JSON.stringify(sent[2].messages.at(-1)), /asked to change them all/);
  assert.ok(!JSON.stringify(sent[3].messages.at(-1)).includes("still in"));
  assert.deepEqual(said, ["Renamed."]);
  assert.equal(file("b.js"), "findUser();\n");
});

test("a failed command comes back with what usually fixes it", async () => {
  const run = (command) => use("run_command", { command, reason: "try" });
  const { sent } = await job("Try it", { "slug.js": "module.exports = { slug: (s) => s };\n", "a.js": 'const slug = require("./slug");\nslug("a");\n', "bare.js": "function tag() {}\n", "b.js": 'const { tag } = require("./bare.js");\ntag();\n', "bare.mjs": "function tag() {}\n", "c.mjs": 'import { tag } from "./bare.mjs";\ntag();\n' }, [run("node a.js"), run("node -e \"expect(1)\""), run("node b.js"), run("node c.mjs"), say("Stuck?")]);
  const got = sent.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(got[0], /slug\.js exports slug by name, so write const \{ slug \} = require\("\.\/slug"\)/);
  assert.match(got[1], /require\("node:assert"\)/);
  assert.match(got[2], /bare\.js doesn't export anything.*module\.exports = \{ tag \};/);
  assert.match(got[3], /bare\.mjs doesn't export anything.*export \{ tag \};/);
});

test("the hint finds the file however node writes its address", () => {
  for (const [said, file] of [["/w/c.mjs", "/w/c.mjs"], ["file:///w/c.mjs", "/w/c.mjs"], ["C:\\w\\c.mjs", "C:\\w\\c.mjs"], ["file:///C:/w/c.mjs", "C:/w/c.mjs"]]) {
    const seen = [];
    tip({ name: "run_command", input: { command: "node c.mjs" } }, { output: `[host]\nexit code 1\n${said}:1\nSyntaxError: The requested module './a.mjs' does not provide an export named 'tag'` }, (f) => (seen.push(f), ""));
    assert.deepEqual(seen, [file]);
  }
});

test("one call moves every file that fits, and a never rule still holds for each", async () => {
  const items = { "a.jpg": "1", "b.JPG": "2", "c.txt": "3" };
  const { sent, file } = await job("Tidy up", items, [use("move_file", { path: "*.jpg", to: "photos" }), use("move_file", { path: "a.jpg", to: "photos/" }), use("move_file", { path: "*.png", to: "photos" }), say("Tidy?")]);
  assert.equal(file("photos/a.jpg") + file("photos/b.JPG") + file("c.txt"), "123");
  const got = sent.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.deepEqual(got, ["Moved a.jpg, b.JPG to photos. Your top folder still has: c.txt. Leave those there unless the user asked for them too.", `There is no a.jpg, because it's already at ${path.join("photos", "a.jpg")}. Go on with the next one. Your top folder still has: c.txt.`, "No file fits *.png. Your top folder still has: c.txt."]);
  await api("POST", "/api/rules", { how: "never", text: "Touch b.txt", kind: "path", target: "b.txt" });
  const held = await job("Tidy up", { "a.txt": "1", "b.txt": "2" }, [use("move_file", { path: "*.txt", to: "notes" }), say("Stopped?")]);
  assert.equal(held.file("b.txt"), "2");
  assert.match(held.last(), /rule stops this/);
});

test("saying what comes next isn't doing it", async () => {
  const { said, sent, file } = await job("Which port is in app.ini?", { "app.ini": "port = 9\n" }, [say("Sure! Let me look at `app.ini` first."), use("read_file", { path: "app.ini" }), say("Port 9. Let me know if you need more.")]);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /didn't do it/);
  assert.deepEqual(said, ["Port 9. Let me know if you need more."]);
  const made = await job("Sort a.txt", { "a.txt": "b\na\n" }, [say("I sorted it with `sort`."), use("read_file", { path: "a.txt" }), use("write_file", { path: "a.txt", content: "a\nb\n" }), say("Sorted.")]);
  assert.equal(made.file("a.txt"), "a\nb\n");
  assert.deepEqual(made.said, ["Sorted."]);
});

test("a link tool given a page from the folder names the tool that opens it", async (t) => {
  const { runTool } = await import("../src/tools.js");
  const folder = path.join(top, "site");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "index.html"), "<h1>hi</h1>");
  fs.writeFileSync(path.join(folder, "a.txt"), "hi");
  const go = (name, input) => runTool({ id: "x", folder }, name, { reason: "look", ...input }, { ask: async () => "allow" });
  const page = /index\.html is a page in your folder, so open it with view_page and page set to index\.html/;
  const eyes = await import("../src/page/view.js");
  eyes.use(() => {});
  t.after(() => eyes.use(null));
  await assert.rejects(go("fetch_url", { url: "index.html" }), page);
  await assert.rejects(go("fetch_url", { url: `file://${path.join(folder, "index.html")}` }), page);
  await assert.rejects(go("fetch_url", { url: "file:///index.html" }), page);
  await assert.rejects(go("open_url", { urls: ["index.html"], reason: "look" }), page);
  await assert.rejects(go("fetch_url", { url: "a.txt" }), /read it with read_file/);
  await assert.rejects(go("fetch_url", { url: "nope.html" }), (e) => e.message === "That is not a valid URL.");
  await assert.rejects(go("fetch_url", { url: "file:///etc/passwd" }), (e) => e.message === "Only http and https URLs work.");
});

test("ollama is asked to send each word of a long tool call, so a slow one doesn't look stuck", async () => {
  const { sent } = await job("hi there", {}, [say("Hello.")]);
  assert.equal(sent[0].logprobs, true);
});

test("after a nudge a model that doesn't think has to answer with a call", async () => {
  mock.queue.tags.push("coder:7b");
  mock.queue.caps["coder:7b"] = ["completion", "tools"];
  const { said, sent, file } = await job("Put hi in a.txt", {}, [say("I'll make a.txt now."), say('{"name": "write_file", "arguments": {"path": "a.txt", "content": "hi"}}'), say("Made a.txt.")], { model: "coder:7b", choice: "deny" });
  assert.equal(sent[0].format, undefined);
  assert.ok(sent[1].format.anyOf.some((s) => s.properties.name.enum[0] === "write_file" && s.properties.arguments.required.includes("content")));
  assert.equal(sent[2].format, undefined);
  assert.equal(file("a.txt"), "hi");
  assert.deepEqual(said, ["Made a.txt."]);
});

test("an edit for every file changes whole words, undoes as one and keeps out of a never rule", async () => {
  const items = { "a.js": "getUser(getUsers);\n", "b.js": "getUser();\n", "c.txt": "nothing\n" };
  const { file, sent } = await job("Rename getUser to findUser everywhere", items, [use("edit_file", { path: "*", old: "getUser", new: "findUser" }), use("edit_file", { path: "*.py", old: "getUser", new: "findUser" }), use("run_command", { command: "node --check a.js b.js", reason: "check" }), say("Renamed.")]);
  assert.equal(file("a.js") + file("b.js") + file("c.txt"), "findUser(getUsers);\nfindUser();\nnothing\n");
  const got = sent.at(-1).messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(got[0], /^Changed a\.js \(1 place\), b\.js \(1 place\)\./);
  assert.match(got[1], /No file that fits \*\.py/);
  await api("POST", "/api/rules", { how: "never", text: "Touch held.js", kind: "path", target: "held.js" });
  const kept = await job("Rename getUser", { "held.js": "getUser();\n", "d.js": "getUser();\n" }, [use("edit_file", { path: "*.js", old: "getUser", new: "findUser" }), say("Stopped?")]);
  assert.equal(kept.file("held.js"), "getUser();\n");
  assert.match(kept.last(), /rule stops this/);
});

test("a json file a program can't read is sent back", async () => {
  const { said, last } = await job("Save the total in out.json", {}, [use("write_file", { path: "out.json", content: "food 3\n" }), say("Saved."), say("Saved it.")]);
  assert.match(last(), /out\.json still has an error/);
  assert.deepEqual(said, ["Saved it."]);
  const run = await job("Save the total in out.json", {}, [use("run_command", { command: "echo food 3 > out.json", reason: "save" }), say("Saved."), say("Saved it.")]);
  assert.match(run.last(), /out\.json isn't valid JSON/);
});

test("an edit with nothing in old rewrites the file or adds to a text file, and is turned down when it could be either", async () => {
  const edit = (path, text) => use("edit_file", { path, old: "", new: text });
  const { file, sent } = await job("Fix a.js and README.md", { "a.js": "let total = 1;\nshow(total);\n", "README.md": "# Hi\n\nWelcome.\n" }, [edit("a.js", "let total = 2;\nshow(total);\n"), edit("README.md", "\n## Flags\n\n--zip"), edit("a.js", "if (x) stop();"), use("run_command", { command: "node --check a.js", reason: "check" }), say("Fixed.")]);
  assert.equal(file("a.js"), "let total = 2;\nshow(total);\n");
  assert.equal(file("README.md"), "# Hi\n\nWelcome.\n\n## Flags\n\n--zip");
  assert.match(JSON.stringify(sent[3].messages.at(-1)), /old is empty.*all of a\.js right now/);
});

test("moving and editing by pattern work in an agent's second folder", async () => {
  const { runTool } = await import("../src/tools.js");
  const { kit } = await import("../src/small.js");
  const [one, two] = ["web", "server"].map((n) => path.join(top, "pair", n));
  for (const f of [one, two]) fs.mkdirSync(f, { recursive: true });
  fs.writeFileSync(path.join(two, "a.jpg"), "1");
  fs.writeFileSync(path.join(two, "b.js"), "getUser();\n");
  fs.writeFileSync(path.join(one, "c.js"), "getUser();\n");
  const a = { id: "pair", folder: one, more: [{ name: "server", folder: two }] };
  const ctx = { ask: async () => "deny", help: kit() };
  await runTool(a, "move_file", { path: "server:*.jpg", to: "server:photos" }, ctx);
  assert.ok(fs.existsSync(path.join(two, "photos", "a.jpg")));
  await runTool(a, "edit_file", { path: "server:*.js", old: "getUser", new: "findUser" }, ctx);
  assert.equal(fs.readFileSync(path.join(two, "b.js"), "utf8") + fs.readFileSync(path.join(one, "c.js"), "utf8"), "findUser();\ngetUser();\n");
});

test("a file asked for without its folder names the one it could be", async () => {
  const { sent } = await job("Answer from notes", { "x.txt": "hi" }, [use("run_command", { command: "mkdir notes && echo bus > notes/transport.md", reason: "set up" }), use("read_file", { path: "transport.md" }), say("The bus.")]);
  assert.match(JSON.stringify(sent.at(-1).messages.at(-1)), /no transport\.md.*Did you mean notes\/transport\.md\?/);
  assert.equal(sent.length, 3);
});

test("a model that needs a push for every file still gets through all of them", async () => {
  const names = ["a", "b", "c", "d", "e", "f"].map((x) => `${x}.js`);
  const steps = names.flatMap((f) => [use("edit_file", { path: f, old: "one", new: "two" }), say("Next, I will edit the other file.")]);
  const { file, sent } = await job("Change one to two in every file", Object.fromEntries(names.map((f) => [f, `let v = "one";\n`])), [...steps, say("All six are changed."), say("All six are changed.")]);
  for (const f of names) assert.equal(file(f), `let v = "two";\n`);
  assert.equal(sent.length, 14);
});

test("an agent that never opened the file it was asked about is sent to read it", async () => {
  const { said, sent } = await job("README.md is missing the flags that backup.py takes. Add them.", { "README.md": "# Backup\n", "backup.py": "# --zip\n" }, [use("read_file", { path: "README.md" }), use("edit_file", { path: "README.md", old: "# Backup", new: "# Backup\n\nbackup.py takes --force" }), say("Added."), use("edit_file", { path: "README.md", old: "--force", new: "--zip" }), say("Fixed.")]);
  assert.match(sent[3].messages.at(-1).content, /names backup\.py and you never opened it\. This is all of it:\n# --zip\n\nCheck every line of README\.md/);
  assert.deepEqual(said, ["Fixed."]);
  const open = await job("README.md is missing the flags that backup.py takes. Add them.", { "README.md": "# Backup\n", "backup.py": "# --zip\n" }, [use("run_command", { command: "cat backup.py", reason: "look" }), use("edit_file", { path: "README.md", old: "# Backup", new: "# Backup\n\n--zip" }), say("Added.")]);
  assert.equal(open.sent.length, 3);
  const made = await job("Count the lines in log.txt", { "log.txt": "a\n" }, [use("write_file", { path: "count.js", content: 'console.log(require("fs").readFileSync("log.txt", "utf8").length);\n' }), use("run_command", { command: "node count.js", reason: "count" }), say("There is 1 line.")]);
  assert.equal(made.sent.length, 3);
});

test("a hidden key stays hidden from a local model and survives its rewrites", async () => {
  const env = await import("../src/env.js");
  const key = "abc1".repeat(7);
  const text = `API_KEY=${key}\nPORT=1\n`;
  env.watch([path.join(top, `Ada${n + 1}`, ".env")]);
  const veiled = "API_KEY=[key hidden]\nPORT=2\n";
  const edit = (path, old, now) => use("edit_file", { path, old, new: now });
  const { file, sent } = await job("Set PORT to 2 in .env", { ".env": text }, [use("write_file", { path: ".env", content: veiled }), use("write_file", { path: ".env", content: veiled }), edit(".env", "", veiled), edit("*", "API_KEY=", "KEY=[key hidden]"), edit(".env", "PORT=9", "PORT=2"), edit(".env", "PORT=8", "PORT=2"), edit(".env", "PORT=1", "PORT=2"), say("PORT is 2 in .env now.")]);
  assert.equal(file(".env"), text.replace("PORT=1", "PORT=2"));
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(key));
});

test("a list sorted by hand is turned down once, and a script's file goes in", async () => {
  const csv = "name,price\nlamp,24\nmug,7\ndesk,180\npen,1\nrug,110\n";
  const script = 'const [head, ...rows] = require("fs").readFileSync("products.csv", "utf8").trim().split("\\n");\nconsole.log([head, ...rows.sort((a, b) => a.split(",")[1] - b.split(",")[1])].join("\\n"));\n';
  const { file, sent } = await job("Sort products.csv by price and save it as sorted.csv", { "products.csv": csv, "byprice.js": script }, [use("read_file", { path: "products.csv" }), use("write_file", { path: "sorted.csv", content: csv }), use("run_command", { command: "node byprice.js > sorted.csv", reason: "sort" }), say("Sorted by price in sorted.csv.")]);
  assert.match(JSON.stringify(sent[2].messages.at(-1)), /nothing was written. Make sorted\.csv with run_command/);
  assert.match(file("sorted.csv"), /pen,1\nmug,7\nlamp,24\nrug,110\ndesk,180/);
});

test("a rename that leaves the old name in more places names the one call that changes them all", async () => {
  const { file, sent } = await job("Rename getUser to findUser everywhere", { "a.js": "function getUser() {}\nmodule.exports = { getUser };\n", "b.js": 'const { getUser } = require("./a.js");\ngetUser();\n' }, [use("edit_file", { path: "a.js", old: "function getUser()", new: "function findUser()" }), use("edit_file", { path: "*", old: "getUser", new: "findUser" }), use("run_command", { command: "node b.js", reason: "check" }), say("Renamed.")]);
  assert.ok(sent[1].messages.at(-1).content.includes('use edit_file with {"path":"*","old":"getUser","new":"findUser"}'));
  assert.doesNotMatch(file("a.js") + file("b.js"), /getUser/);
});

test("a file moved to a folder that isn't there yet makes the folder", async () => {
  const { file } = await job("Put the pictures in photos", { "a.jpg": "1", "b.jpg": "2" }, [use("move_file", { path: "a.jpg", to: "photos" }), use("move_file", { path: "b.jpg", to: "photos" }), say("Both are in photos.")]);
  assert.equal(file("photos/a.jpg") + file("photos/b.jpg"), "12");
});

test("a rewrite that loses lines says which ones", async () => {
  const was = "const orders = load();\nfor (const o of orders) {\n  print(o.id);\n  print(o.total);\n}\n";
  const { sent } = await job("Say No orders when the list is empty in report.js", { "report.js": was }, [use("read_file", { path: "report.js" }), use("write_file", { path: "report.js", content: 'const orders = load();\nif (!orders.length) print("No orders");\n' }), use("write_file", { path: "report.js", content: `${was}if (!orders.length) print("No orders");\n` }), use("run_command", { command: "node --check report.js", reason: "check" }), say("It says No orders now.")]);
  assert.match(sent[2].messages.at(-1).content, /gone now:\nfor \(const o of orders\) \{\n  print\(o\.id\);\n  print\(o\.total\);\nIf the user/);
  assert.doesNotMatch(sent[3].messages.at(-1).content, /gone now/);
});

test("a rename that never happened is brought up with the call that does it", async () => {
  const { file, sent, said } = await job("Rename the function getUser to findUser everywhere in this project.", { "a.js": "function getUser() {}\n", "b.js": "getUser();\n" }, [use("read_file", { path: "a.js" }), say("getUser is now findUser in every file."), use("edit_file", { path: "*", old: "getUser", new: "findUser" }), use("run_command", { command: "node --check b.js", reason: "check" }), say("It's findUser now.")]);
  assert.ok(sent[2].messages.at(-1).content.includes('still in a.js, b.js. If the user wants it changed everywhere, do it in one call: edit_file with {"path":"*","old":"getUser","new":"findUser"}'));
  assert.doesNotMatch(file("a.js") + file("b.js"), /getUser/);
  assert.deepEqual(said, ["It's findUser now."]);
  const other = await job("Rename notes.txt to ideas.txt", { "notes.txt": "notes" }, [use("move_file", { path: "notes.txt", to: "ideas.txt" }), say("It's ideas.txt now.")]);
  assert.equal(other.sent.length, 2);
});

test("a page that doesn't load the style file the user asked for gets the line to add", async () => {
  const { sent } = await job("Make menu.html with the heading Menu and put the styles in style.css", {}, [use("write_file", { path: "menu.html", content: "<h1>Menu</h1>\n" }), use("write_file", { path: "style.css", content: "h1 { color: red; }\n" }), say("The page is ready."), use("edit_file", { path: "menu.html", old: "<h1>", new: '<link rel="stylesheet" href="style.css">\n<h1>' }), say("The page uses style.css now.")]);
  assert.match(sent[3].messages.at(-1).content, /menu\.html doesn't load style\.css\. If it should, add <link rel="stylesheet" href="style\.css">/);
  assert.equal(sent.length, 5);
});

test("a file the user named that a command never made is brought up", async () => {
  const { file, sent } = await job("Add up costs.csv and save the total in total.json", { "costs.csv": "a,1\nb,2\n" }, [use("read_file", { path: "costs.csv" }), use("run_command", { command: "echo 3", reason: "add" }), say("The total is 3, saved in total.json."), use("run_command", { command: "echo 3 > total.json", reason: "save" }), say("It's in total.json.")]);
  assert.match(sent[3].messages.at(-1).content, /names total\.json, and that file isn't in your folder/);
  assert.equal(file("total.json").trim(), "3");
});

test("a test written for another runner gets every line it needs at once", async () => {
  const body = 'test("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n';
  const { sent } = await job("Write a.test.js", {}, [use("write_file", { path: "a.test.js", content: body }), use("run_command", { command: "node a.test.js", reason: "try" }), use("write_file", { path: "a.test.js", content: `const { test } = require("node:test");\nconst assert = require("node:assert");\n${body.replace("expect(1 + 1).toBe(2)", "assert.equal(1 + 1, 2)")}` }), use("run_command", { command: "node a.test.js", reason: "try" }), say("The test passes.")]);
  assert.match(sent[2].messages.at(-1).content, /require\("node:test"\);\nconst assert = require\("node:assert"\);\nNode has no expect/);
  assert.equal(sent.length, 5);
});

test("a readme written over with only the new part says what was lost", async () => {
  const was = "# backup\n\nCopies a folder to another place.\n\n## Install\n\nYou need Python 3.\n";
  const { sent } = await job("Add a usage part to README.md", { "README.md": was }, [use("read_file", { path: "README.md" }), use("write_file", { path: "README.md", content: "## Usage\n\nRun it.\n\nIt takes a folder.\n\nIt keeps five copies.\n\nOlder ones go.\n" }), use("write_file", { path: "README.md", content: `${was}\n## Usage\n\nRun it.\n` }), say("Added.")]);
  assert.match(sent[2].messages.at(-1).content, /gone now:\n# backup\nCopies a folder to another place\.\n## Install/);
  assert.doesNotMatch(sent[3].messages.at(-1).content, /gone now/);
});

test("a small model that says it remembered something without saving it is asked to", async () => {
  const { said, last, left } = await job("remember that my dog is called Pho", {}, [say("I'll remember that!"), use("remember", { note: "The user's dog is called Pho" }), say("Saved. Pho it is.")]);
  assert.deepEqual([said, left], [["Saved. Pho it is."], 0]);
  assert.match(last(), /Saved as note 1/);
  assert.deepEqual((await job("do you remember my dog?", {}, [say("No, tell me.")])).said, ["No, tell me."]);
});

test("a small model that lists / gets its own folder, unless you asked about the whole disk", async () => {
  const look = use("list_files", { path: "/" });
  const mine = await job("which files do I have here?", { "a.txt": "x" }, [look, say("There's a.txt.")]);
  assert.match(mine.last(), /a\.txt/);
  const disk = await job("what is in the root of my disk?", { "a.txt": "x" }, [look, say("I can't see it.")], { choice: "deny" });
  assert.match(disk.last(), /denied access/);
});

test("an offer after an answered question isn't a job it left", async () => {
  const look = use("list_files", { path: "." });
  const which = await job("which files are in this folder?", {}, [look, say("There's a.txt and b.txt. Let me know if you'd like me to read any of them.")]);
  assert.equal(which.sent.length, 2);
  const fix = await job("fix a.txt", {}, [look, say("Let me know if you'd like me to fix it."), use("write_file", { path: "a.txt", content: "hi" }), say("Fixed a.txt.")]);
  assert.equal(fix.sent.length, 4);
});

test("a hello is only a hello, and mun's own tags stay out of the answer", async () => {
  const hi = await job("hi", {}, [say("Hello! Would you like me to make a file for you? [mun]")]);
  assert.deepEqual([hi.said, hi.sent.length], [["Hello! Would you like me to make a file for you?"], 1]);
  const more = await job("make a.txt with hi in it", {}, [use("write_file", { path: "a.txt", content: "hi" }), say("Made a.txt. Is there anything else you'd like me to do?")]);
  assert.equal(more.sent.length, 2);
  const go = await job("ok go ahead", {}, [say("I'll make the file."), use("write_file", { path: "a.txt", content: "hi" }), say("Made it.")]);
  assert.deepEqual(go.said, ["Made it."]);
});

test("a local model gets the tools for helpers and tasks only when you speak of them", async () => {
  const names = (x) => x.sent[0].tools.map((t) => t.function?.name || t.name);
  const plain = names(await job("hi", {}, [say("Hello!")]));
  for (const t of ["make_agent", "add_task", "forget"]) assert.ok(!plain.includes(t), t);
  assert.ok(names(await job("make a helper agent for the tests", {}, [say("Who should it be?")])).includes("make_agent"));
  assert.ok(names(await job("add a task to buy milk", {}, [say("For whom?")])).includes("add_task"));
  assert.ok(names(await job("hi", {}, [[{ text: "Hello!" }]], { key: paid })).includes("make_agent"));
});

test("showing what a file says isn't taken for code that belongs in one", async () => {
  const r = await job("what's in shop.txt?", { "shop.txt": "milk\nrice\n" }, [use("read_file", { path: "shop.txt" }), say("It says:\n```\n* milk\n* rice\n```")]);
  assert.deepEqual([r.sent.length, r.said.length], [2, 1]);
});

test("a message written as a send_message call in words goes out as the message", async () => {
  assert.deepEqual((await job("hi", {}, [say("Send_message with to set to 'user' and text 'Hi! I'm here to help.'")])).said, ["Hi! I'm here to help."]);
  assert.deepEqual((await job("how do I talk to you?", {}, [say("I answer with send_message.")])).said, ["I answer with send_message."]);
});

test("a small model that writes the same file over and over is told it's saved", async () => {
  const put = (content) => use("write_file", { path: "cat.txt", content });
  const { sent, last } = await job("write a story in cat.txt", {}, [put("A cat sat.\n"), put("A cat ran.\n"), say("The story is in cat.txt.")]);
  assert.doesNotMatch(JSON.stringify(sent[1].messages), /once more/);
  assert.match(last(), /It is saved, so don't write it once more/);
});

test("a python that isn't there on the screen gets the same tip as in a command", () => {
  const on = (output) => tip({ name: "computer", input: { action: "type" } }, { output });
  assert.match(on("The terminal shows:\nroot@box:~# python --version\nbash: python: command not found\nroot@box:~#"), /called python3 here/);
  assert.equal(on("bash: python: command not found\nroot@box:~# python3 --version\nPython 3.13\nroot@box:~#"), "");
});

test("a small model that keeps running into the same wall tells you so", async () => {
  await api("POST", "/api/rules", { how: "never", text: "Touch wall.txt", kind: "path", target: "wall.txt" });
  const drop = use("delete_file", { path: "wall.txt" });
  const { said, sent, left } = await job("delete wall.txt", { "wall.txt": "1" }, [drop, use("list_files", {}), drop, drop, use("send_message", { to: "user", text: "I couldn't delete it, a rule stops me." })]);
  assert.deepEqual([said, left], [["I couldn't delete it, a rule stops me."], 0]);
  assert.deepEqual(sent.at(-1).tools.map((t) => t.function.name), ["send_message"]);
  assert.match(sent.at(-1).messages.at(-1).content, /^\[mun\] That won't work, so stop trying\./);
  const calm = await job("delete wall.txt", { "wall.txt": "1" }, [drop, say("One of your rules stops me. Let me know if you'd like to proceed.")]);
  assert.deepEqual([calm.said.length, calm.sent.length], [1, 2]);
  const again = await job("what is in gone.png?", {}, [...Array(3).fill(use("read_file", { path: "gone.png" })), say("I can't open gone.png.")]);
  assert.deepEqual([again.said, again.left], [["I can't open gone.png."], 0]);
});

test("a thinking model that only talks about its tools has to use one the second time", async () => {
  const talk = say('Done.\n```bash\necho "milk" > shop.txt\necho "eggs" >> shop.txt\n```');
  const { said, sent, file } = await job("make shop.txt with milk and eggs", {}, [talk, say('```bash\nwrite_file shop.txt "milk"\nls\n```'), say('{"name": "write_file", "arguments": {"path": "shop.txt", "content": "milk\\neggs\\n"}}'), say("Made shop.txt.")], { think: "medium" });
  assert.deepEqual(sent.map((b) => [b.think, !!b.format]), [[true, false], [true, false], [false, true], [true, false]]);
  assert.deepEqual([said, file("shop.txt")], [["Made shop.txt."], "milk\neggs\n"]);
});

test("being asked to read a file and tell about it isn't an order to change one", async () => {
  const { said, sent } = await job("read bread.txt and tell me its main point in one short line", { "bread.txt": "Sourdough needs time.\n" }, [use("read_file", { path: "bread.txt" }), say("Sourdough needs time.")]);
  assert.deepEqual([said, sent.length], [["Sourdough needs time."], 2]);
  const word = await job("my code word is PINEAPPLE. just say ok", {}, [use("remember", { note: "PINEAPPLE" }), say("ok")]);
  assert.deepEqual([word.said, word.sent.length], [["ok"], 2]);
  const list = await job("Find every TODO in this folder and list them in todos.md", { "a.js": "// TODO: paint\n" }, [use("read_file", { path: "a.js" }), say("a.js has a TODO about paint."), use("write_file", { path: "todos.md", content: "a.js: paint\n" }), say("Listed.")]);
  assert.equal(list.file("todos.md"), "a.js: paint\n");
  const sort = await job("read a.txt and sort it", { "a.txt": "b\na\n" }, [use("read_file", { path: "a.txt" }), say("It is sorted."), use("write_file", { path: "a.txt", content: "a\nb\n" }), say("Sorted.")]);
  assert.equal(sort.file("a.txt"), "a\nb\n");
});
