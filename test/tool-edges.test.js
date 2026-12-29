import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-edges-")));
process.env.MUN_HOME = path.join(top, ".mun");
process.env.EDGE_SECRET = "from-your-shell";
process.env.MUN_WALLS = "off";
const { asks, endLeft, pack, results, runTool, sweep, tree } = await import("../src/tools.js");
process.env.MUN_WALLS = "off";
const folder = path.join(top, "work");
fs.mkdirSync(path.join(folder, "sub"), { recursive: true });
fs.mkdirSync(path.join(top, "out"));
const agent = { id: "e1", name: "Ed", folder };
const asked = [];
const go = (name, input, { who = agent, answer = "allow", ...more } = {}) => runTool(who, name, { reason: "t", ...input }, { signal: new AbortController().signal, ask: async (r) => (asked.push(r), answer), ...more });
const put = (p, text) => fs.writeFileSync(path.join(folder, p), text);
const unix = { skip: process.platform === "win32" };

const site = http.createServer((req, res) => {
  if (req.url === "/late") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html>${" ".repeat(900)}<meta charset="windows-1252"><p>caf\xe9`, "latin1");
  if (req.url === "/big") return res.writeHead(200, { "content-type": "text/plain" }).end("x".repeat(70000));
  if (req.url === "/bare") return res.end("plain");
  if (req.url === "/moved") return res.writeHead(302, { location: "/there" }).end();
  res.writeHead(404, { "content-type": "text/plain" }).end("no such page");
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${site.address().port}`;

test.beforeEach(() => (asked.length = 0));
test.after(() => {
  site.close();
  fs.rmSync(top, { recursive: true, force: true });
});

test("a command only sees your shell's secrets when the agent has full access", async () => {
  const command = `${JSON.stringify(process.execPath)} -p "process.env.EDGE_SECRET + ' ' + process.env.HOME"`;
  assert.equal((await go("run_command", { command })).output, `[host]\nexit code 0\nundefined ${folder}\n`);
  assert.match((await go("run_command", { command }, { who: { ...agent, full: true } })).output, /from-your-shell/);
});

const gone = async (pid) => {
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
      if (process.platform === "linux" && /^Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1])) return true;
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
};
const saved = () => JSON.parse(fs.readFileSync(path.join(process.env.MUN_HOME, "commands.json"), "utf8"));
const pidIn = (text) => Number(/pid (\d+)/.exec(text)[1]);

test("a server an agent started ends when mun quits", unix, async () => {
  const code = `const { runTool } = await import(${JSON.stringify(new URL("../src/tools.js", import.meta.url).href)}); const r = await runTool({ id: "q", folder: ${JSON.stringify(folder)} }, "run_command", { command: "sleep 60 & echo pid $!", reason: "t" }, { signal: new AbortController().signal, ask: async () => "allow" }); console.log(r.output); process.exit(0);`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, MUN_HOME: path.join(top, "quit") } });
  assert.ok(await gone(pidIn(stdout)));
});

test("stopping one agent leaves another agent's server running", unix, async () => {
  const [one, two] = (await Promise.all(["s1", "s2"].map((id) => go("run_command", { command: "sleep 60 & echo pid $!" }, { who: { ...agent, id } })))).map((r) => pidIn(r.output));
  assert.deepEqual(saved().map((j) => j.id).sort(), ["s1", "s2"]);
  endLeft("s1");
  assert.ok(await gone(one));
  assert.equal(process.kill(two, 0), true);
  assert.deepEqual(saved().map((j) => j.id), ["s2"]);
  endLeft("s2");
  assert.ok(await gone(two));
  await go("run_command", { command: "true" });
  assert.deepEqual(saved(), []);
});

test("mun ends what a crash left running, and never a program that got its number later", unix, async () => {
  const boot = Math.round(Date.now() / 1000 - os.uptime());
  const start = () => spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  const [cut, server, other, older] = [start(), start(), start(), start()];
  const at = Date.now();
  fs.writeFileSync(path.join(process.env.MUN_HOME, "commands.json"), JSON.stringify([{ pid: cut.pid, at }, { pid: server.pid, at: 1, left: true, boot }, { pid: other.pid, at: at - 6e5 }, { pid: older.pid, at: 1, left: true, boot: boot - 1000 }]));
  sweep();
  assert.ok(await gone(cut.pid));
  assert.ok(await gone(server.pid));
  for (const x of [other, older]) {
    assert.equal(process.kill(x.pid, 0), true);
    x.kill();
  }
  assert.deepEqual(saved(), []);
});

test("a file an agent writes opens in your other apps", unix, async () => {
  const mask = process.umask(0o022);
  try {
    await go("write_file", { path: "new/page.html", content: "hi" });
  } finally {
    process.umask(mask);
  }
  assert.equal(fs.statSync(path.join(folder, "new/page.html")).mode & 0o777, 0o644);
});

test("each way out of the folder asks, and a no leaves everything as it was", async () => {
  const out = path.join(top, "out", "yours.txt");
  fs.writeFileSync(out, "yours");
  for (const [name, input, act] of [
    ["list_files", { path: path.dirname(out) }, "list"],
    ["read_file", { path: out }, "read"],
    ["write_file", { path: out, content: "x" }, "write"],
    ["edit_file", { path: out, old: "yours", new: "x" }, "write"],
    ["delete_file", { path: out }, "delete"],
  ]) {
    await assert.rejects(go(name, input, { answer: "deny" }), /The user denied access to/, name);
    assert.deepEqual(asked.pop(), { kind: "path", target: act === "list" ? path.dirname(out) : out, act, reason: "t", detail: { list: "list this folder", read: "read this file", delete: "delete this" }[act] || (name === "edit_file" ? "edit this file" : "write this file"), ...(name === "write_file" && { whole: true }) });
    assert.equal(fs.readFileSync(out, "utf8"), "yours", name);
  }
  assert.deepEqual(asked, []);
});

test("mun knows which steps will ask before they run", async () => {
  put("in.txt", "a b");
  fs.mkdirSync(path.join(folder, ".git"));
  put(".git/config", "x");
  const out = path.join(top, "out", "o.txt");
  fs.writeFileSync(out, "a b");
  const edit = (p) => ["edit_file", { path: p, old: "a", new: "a" }];
  for (const [name, input] of [["write_file", { path: "in.txt", content: "a b" }], ["write_file", { path: out, content: "a b" }], ["write_file", { path: ".git/hooks", content: "" }], edit("in.txt"), edit(out), ["delete_file", { path: "sub/none" }], ["delete_file", { path: out }], ["delete_file", { path: ".git/config" }], ["list_files", {}], ["search_files", { query: "a" }], ["run_command", { command: "echo" }], ["fetch_url", { url }], ["web_search", { query: "x" }], ["open_url", { urls: ["https://a.com"] }]]) {
    asked.length = 0;
    await go(name, input, { answer: "deny" }).catch(() => {});
    assert.equal(asks(agent, name, input), asked.length > 0, `${name} ${JSON.stringify(input)}`);
  }
  assert.equal(asks(agent, "mcp_docs_open", {}), true);
  assert.equal(asks(agent, "send_message", {}), false);
});

test("git's own files ask even for a delete through a link", unix, async () => {
  fs.symlinkSync("config", path.join(folder, ".git", "link"));
  await assert.rejects(go("delete_file", { path: ".git/link" }, { answer: "deny" }), /denied/);
  assert.equal(asked[0].git, true);
  assert.ok(fs.lstatSync(path.join(folder, ".git", "link")).isSymbolicLink());
});

test("a delete can't take the agent's own folder or a full one", async () => {
  put("sub/a.txt", "a");
  await assert.rejects(go("delete_file", { path: "." }), /can't delete your own folder/);
  await assert.rejects(go("delete_file", { path: "sub" }), /ENOTEMPTY|not empty/);
  assert.equal(fs.readFileSync(path.join(folder, "sub/a.txt"), "utf8"), "a");
});

test("an edit with nothing to look for changes nothing", async () => {
  put("e.txt", "abc");
  await assert.rejects(go("edit_file", { path: "e.txt", old: "", new: "x" }), /old is empty/);
  assert.equal(fs.readFileSync(path.join(folder, "e.txt"), "utf8"), "abc");
});

test("a tool call with something missing says what", async () => {
  await assert.rejects(go("run_command", { reason: "t" }), /run_command needs 'command' as text/);
  await assert.rejects(runTool(agent, "read_file", '{"path"', {}), /not valid JSON/);
  await assert.rejects(go("make_coffee", {}), /There is no tool called make_coffee/);
});

test("up to ten files go with a message, and pictures arrive as pictures", () => {
  put("PHOTO.PNG", "x");
  for (let i = 0; i < 11; i++) put(`f${i}.txt`, "x");
  const names = Array.from({ length: 11 }, (_, i) => `f${i}.txt`);
  assert.equal(pack(agent, names.slice(1)).length, 10);
  assert.throws(() => pack(agent, names), /up to 10 files/);
  assert.equal(pack(agent, "PHOTO.PNG")[0].image, true);
  assert.throws(() => pack(agent, [path.join(top, "out", "yours.txt")]), /outside your folder/);
  assert.throws(() => pack(agent, ["none.txt"]), /There is no none\.txt/);
});

test("Stop ends a search", async () => {
  put("s.txt", "needle");
  const { output } = await go("search_files", { query: "needle" }, { signal: AbortSignal.abort() });
  assert.match(output, /^\[The search stopped early/);
});

test("the file list goes a few folders deep and leaves out installed files", () => {
  fs.mkdirSync(path.join(folder, "a/b/c/d/e/f"), { recursive: true });
  fs.mkdirSync(path.join(folder, "node_modules/x"), { recursive: true });
  const list = tree(folder);
  assert.ok(list.includes("a/b/c/d/e/") && !list.includes("a/b/c/d/e/f/"));
  assert.ok(list.includes("in.txt") && !list.some((f) => /node_modules|\.git/.test(f)));
});

test("a folder with thousands of files lists the first thousand and counts the rest", async () => {
  const wide = path.join(folder, "wide");
  fs.mkdirSync(wide);
  for (let i = 0; i < 1203; i++) fs.writeFileSync(path.join(wide, `n${String(i).padStart(4, "0")}`), "");
  const list = (await go("list_files", { path: "wide" })).output.split(/, |\n/);
  assert.equal(list.length, 1001);
  assert.deepEqual(list.slice(-2), ["n0999", "(203 more)"]);
});

test("a fetched page keeps its letters, its limit and where it moved", async () => {
  assert.equal((await go("fetch_url", { url: `${url}/late` })).output, "HTTP 200\ncafé");
  assert.match((await go("fetch_url", { url: `${url}/big` })).output, /^HTTP 200\nx{60000}\n\[cut, 10000 more characters\]$/);
  assert.equal((await go("fetch_url", { url: `${url}/moved` })).output, `Redirected (302) to ${url}/there. Fetch that URL if you still need it.`);
  assert.equal((await go("fetch_url", { url: `${url}/none` })).output, "HTTP 404\nno such page");
  assert.equal((await go("fetch_url", { url: `${url}/bare` })).output, "HTTP 200\nplain");
  await assert.rejects(go("fetch_url", { url: "ftp://a.com" }), /Only http and https/);
  await assert.rejects(go("fetch_url", { url: "nope" }), /not a valid URL/);
});

test("search results skip ads, stop at eight and point at the real page", () => {
  const hit = (n, link, more = "") => `<div class="result ${more}"><a rel="nofollow" class="result__a" href="${link}">Page <b>${n}</b> &amp; co</a><a class="result__snippet" href="#">About\n <b>${n}</b></a></div>`;
  const html = `<div class="serp"><a class="result__a" href="https://no.example">No</a></div>${hit(0, "https://ad.example", "result--ad")}${hit(1, "//duckduckgo.com/l/?uddg=https%3A%2F%2Fone.example%2F%3Fa%3D1%26b&amp;rut=x")}${hit(2, "//two.example/x")}${[3, 4, 5, 6, 7, 8, 9].map((n) => hit(n, `https://n${n}.example`)).join("")}`;
  const list = results(html);
  assert.deepEqual(list.slice(0, 2), [{ title: "Page 1 & co", link: "https://one.example/?a=1&b", text: "About 1" }, { title: "Page 2 & co", link: "https://two.example/x", text: "About 2" }]);
  assert.deepEqual(list.map((r) => r.link).slice(2), [3, 4, 5, 6, 7, 8].map((n) => `https://n${n}.example`));
});

test("a full disk in the middle of a write leaves your file as it was, and no half of a new one", async () => {
  put("full.txt", "yours\n");
  await go("read_file", { path: "full.txt" });
  const { openSync, writeSync } = fs;
  let left = 3;
  let yours;
  fs.openSync = (p, ...rest) => {
    const fd = openSync(p, ...rest);
    if (["full.txt", "fresh.txt"].includes(path.basename(String(p)))) yours = fd;
    else if (fd === yours) yours = null;
    return fd;
  };
  fs.writeSync = (fd, data, at, size, pos) => {
    if (fd !== yours) return writeSync(fd, data, at, size, pos);
    if (left < 1) {
      left = Infinity;
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    }
    const n = Math.min(left, size);
    left -= n;
    return writeSync(fd, data, at, n, pos);
  };
  try {
    for (const p of ["full.txt", "fresh.txt"]) {
      left = 3;
      await assert.rejects(go("write_file", { path: p, content: "a much longer text\n" }), /ENOSPC|disk is full/);
    }
  } finally {
    Object.assign(fs, { openSync, writeSync });
  }
  assert.equal(fs.readFileSync(path.join(folder, "full.txt"), "utf8"), "yours\n");
  assert.ok(!fs.existsSync(path.join(folder, "fresh.txt")));
});

const loner = `"${process.execPath}" -e "const c = require('child_process').spawn('sleep', ['60'], { detached: true, stdio: 'ignore' }); console.log('pid ' + c.pid); setInterval(() => {}, 1000)"`;

test("stop ends a program that moved out of its command's group", unix, async () => {
  const stop = new AbortController();
  const out = path.join(folder, "loner.txt");
  const job = go("run_command", { command: `${loner} > loner.txt` }, { signal: stop.signal });
  while (!/pid \d+/.test(fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "")) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await job.catch(() => {});
  assert.ok(await gone(pidIn(fs.readFileSync(out, "utf8"))));
});

test("a command that's still running ends when mun quits", unix, async () => {
  const code = `const { runTool } = await import(${JSON.stringify(new URL("../src/tools.js", import.meta.url).href)}); runTool({ id: "q", folder: ${JSON.stringify(folder)} }, "run_command", { command: "echo pid $$ > quit.txt; sleep 60", reason: "t" }, { signal: new AbortController().signal, ask: async () => "allow" }); const fs = await import("node:fs"); setInterval(() => fs.existsSync("quit.txt") && fs.readFileSync("quit.txt", "utf8").includes("pid ") && process.exit(0), 20);`;
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { cwd: folder, env: { ...process.env, MUN_HOME: path.join(top, "quit2") } });
  assert.ok(await gone(pidIn(fs.readFileSync(path.join(folder, "quit.txt"), "utf8"))));
});
