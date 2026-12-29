import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockServer } from "./mock.js";
import { serve } from "./files/http-mcp.js";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-bring-")));
const mock = await mockServer();
Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), MUN_HOME: path.join(home, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url });
for (const k of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME"]) delete process.env[k];
const setups = await import("../src/setups.js");
const store = await import("../src/store.js");
const { clean } = await import("../src/bus.js");
const { report } = await import("../src/report.js");
const team = await import("../src/team.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const echo = path.resolve("test/files/echo-mcp.js");
const skip = process.platform === "linux" ? false : "the paths here are the Linux ones";

const at = {
  desktop: path.join(home, ".config", "Claude", "claude_desktop_config.json"),
  claudecode: path.join(home, ".claude.json"),
  cursor: path.join(home, ".cursor", "mcp.json"),
  vscode: path.join(home, ".config", "Code", "User", "mcp.json"),
  profile: path.join(home, ".config", "Code", "User", "profiles", "ab12", "mcp.json"),
  copilot: path.join(home, ".copilot", "mcp-config.json"),
  codex: path.join(home, ".codex", "config.toml"),
};

function put(files) {
  for (const f of Object.values(at)) fs.rmSync(f, { recursive: true, force: true });
  for (const [k, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at[k]), { recursive: true });
    fs.writeFileSync(at[k], typeof v === "string" ? v : JSON.stringify(v));
  }
}

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

const look = async () => Object.fromEntries((await api("POST", "/api/mcp/look")).apps.map((a) => [a.id, a]));
const bring = (...picks) => api("POST", "/api/mcp/bring", { picks });
const saved = () => JSON.parse(fs.readFileSync(path.join(home, ".mun", "mcp.json"), "utf8"));
const state = async (name) => (await api("GET", "/api/state")).mcp.find((s) => s.name === name);

async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

async function drop() {
  for (const s of (await api("GET", "/api/state")).mcp) await api("DELETE", `/api/mcp/${s.id}`);
}

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  await drop();
  server.close();
  mock.server.close();
  await clear(home);
});

test("each app's file is where its docs say on Mac, Windows and Linux", () => {
  const files = (o) => Object.fromEntries(setups.spots(o).map((a) => [a.id, a.files]));
  assert.deepEqual(files({ platform: "darwin", env: {}, home: "/Users/bo" }), {
    claude: ["/Users/bo/Library/Application Support/Claude/claude_desktop_config.json"],
    claudecode: ["/Users/bo/.claude.json"],
    cursor: ["/Users/bo/.cursor/mcp.json"],
    windsurf: ["/Users/bo/.codeium/windsurf/mcp_config.json", "/Users/bo/.config/devin/mcp_config.json"],
    vscode: ["/Users/bo/Library/Application Support/Code/User/mcp.json", "/Users/bo/.copilot/mcp-config.json"],
    codex: ["/Users/bo/.codex/config.toml"],
  });
  assert.deepEqual(files({ platform: "win32", env: { APPDATA: "D:\\Roam" }, home: "C:\\Users\\bo" }), {
    claude: ["D:\\Roam\\Claude\\claude_desktop_config.json"],
    claudecode: ["C:\\Users\\bo\\.claude.json"],
    cursor: ["C:\\Users\\bo\\.cursor\\mcp.json"],
    windsurf: ["C:\\Users\\bo\\.codeium\\windsurf\\mcp_config.json", "D:\\Roam\\devin\\mcp_config.json"],
    vscode: ["D:\\Roam\\Code\\User\\mcp.json", "C:\\Users\\bo\\.copilot\\mcp-config.json"],
    codex: ["C:\\Users\\bo\\.codex\\config.toml"],
  });
  const linux = files({ platform: "linux", env: { CODEX_HOME: "/x", CLAUDE_CONFIG_DIR: "/y" }, home: "/home/bo" });
  assert.deepEqual([linux.claude, linux.claudecode, linux.vscode[0], linux.codex], [["/home/bo/.config/Claude/claude_desktop_config.json"], ["/y/.claude.json"], "/home/bo/.config/Code/User/mcp.json", ["/x/config.toml"]]);
});

test("servers from all five apps are listed, and nothing starts or gets saved", { skip }, async () => {
  const work = path.join(home, "work");
  fs.mkdirSync(work, { recursive: true });
  put({
    desktop: { preferences: {}, mcpServers: { files: { command: "npx", args: ["-y", "files-mcp", "/Users/me/My Files"] } } },
    claudecode: { mcpServers: { api: { type: "http", url: "${API:-https://api.example.com}/mcp", headers: { Authorization: "Bearer ${API_KEY}" } } }, projects: { [work]: { mcpServers: { db: { command: "./db.sh" } }, disabledMcpServers: ["db"] }, [path.join(home, "gone")]: { mcpServers: { old: { command: "x" } } } } },
    cursor: `// mine\n{ "mcpServers": {\n  /* one */ "files": { "command": "npx", "args": ["-y", "files-mcp", "/Users/me/My Files"], },\n "whole": { "command": "npx -y 'whole thing'" }, } }`,
    vscode: { inputs: [{ id: "gh", type: "promptString", password: true }], servers: { github: { type: "stdio", command: "gh-mcp", env: { GITHUB_TOKEN: "${input:gh}", HOST: "${userHome}/x" }, timeout: 5 } } },
    profile: { servers: { extra: { url: "http://127.0.0.1:9/mcp" } } },
    copilot: { mcpServers: { pilot: { type: "local", command: "pilot", tools: ["*"] } } },
    codex: `[mcp_servers.docs]\ncommand = "docs"\nenv_vars = ["DOCS_KEY", "HOME"]\nenabled = false\nenabled_tools = ["a"]\n[mcp_servers.figma]\nurl = "https://mcp.example.com/mcp"\nbearer_token_env_var = "FIGMA_TOKEN"\nhttp_headers = { "X-Region" = "us" }\n`,
  });
  const before = Object.fromEntries(Object.entries(at).map(([k, f]) => [k, [fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]]));
  const l = await look();
  const brief = (id) => l[id].found.map((s) => [s.name, s.text]);
  assert.deepEqual(brief("claude"), [["files", 'npx -y files-mcp "/Users/me/My Files"']]);
  assert.deepEqual(l.claude.found[0].also, ["Cursor"]);
  assert.deepEqual(brief("claudecode"), [["api", "https://api.example.com/mcp"], ["db", "./db.sh"]]);
  assert.deepEqual([l.claudecode.found[0].asks, l.claudecode.found[1].cwd, l.claudecode.found[1].off], [[{ name: "API_KEY", may: false, secret: true }], work, true]);
  assert.deepEqual(l.claudecode.skipped, [{ name: "old", why: "Its folder is gone." }]);
  assert.deepEqual(brief("cursor"), [["whole", 'npx -y "whole thing"']]);
  assert.deepEqual(brief("vscode"), [["github", "gh-mcp"], ["extra", "http://127.0.0.1:9/mcp"], ["pilot", "pilot"]]);
  assert.deepEqual([l.vscode.found[0].env, l.vscode.found[0].asks, l.vscode.found[0].left, l.vscode.found[2].left], [["GITHUB_TOKEN", "HOST"], [{ name: "gh", may: false, secret: true }], ["timeout"], []]);
  assert.deepEqual(brief("codex"), [["docs", "docs"], ["figma", "https://mcp.example.com/mcp"]]);
  assert.deepEqual([l.codex.found[0].off, l.codex.found[0].left, l.codex.found[0].asks], [true, ["enabled_tools"], [{ name: "DOCS_KEY", may: true, secret: true }]]);
  assert.deepEqual(l.codex.found[1].headers.sort(), ["Authorization", "X-Region"]);
  assert.deepEqual(l.cursor.files, [path.join("~", ".cursor", "mcp.json")]);
  assert.deepEqual((await api("GET", "/api/state")).mcp, []);
  assert.equal(fs.existsSync(path.join(home, ".mun", "mcp.json")), false);
  for (const [k, f] of Object.entries(at)) assert.deepEqual([fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs], before[k]);
});

test("a picked server starts, asks before its first tool, and shows as already in mun", { skip }, async () => {
  put({ cursor: { mcpServers: { Echo: { command: process.execPath, args: [echo], env: { END: "${env:MY_END}" } }, Other: { command: "no-such-command-here" } } } });
  let { found } = (await look()).cursor;
  assert.match((await bring({ id: found[0].id })).error, /Type MY_END for Echo/);
  assert.deepEqual((await api("GET", "/api/state")).mcp, []);
  const { servers } = await bring({ id: found[0].id, keys: { MY_END: "?!" } });
  assert.deepEqual(servers.map((s) => s.name), ["Echo"]);
  await until(async () => (await state("Echo")).status === "on");
  ({ found } = (await look()).cursor);
  assert.deepEqual(found.map((s) => s.had), ["Echo", ""]);
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-test-123456" });
  const a = await api("POST", "/api/agents", { keyId: key.id, name: "Caller", model: "claude-test", mcp: [servers[0].id] });
  mock.queue.by.Caller = [[{ tool: "mcp_echo_shout", input: { text: "hi" } }], [{ text: "done" }]];
  await api("POST", "/api/chat", { to: "Caller", text: "shout hi" });
  const req = await until(async () => (await api("GET", "/api/state")).requests[0]);
  assert.deepEqual([req.kind, req.target], ["mcp", "Echo · shout"]);
  await api("POST", `/api/requests/${req.id}`, { choice: "always" });
  await until(async () => !mock.queue.by.Caller.length && (await api("GET", `/api/agents/${a.id}`)).agent.status === "idle");
  assert.match(JSON.stringify(mock.seen.at(-1).body.messages), /HI\?!/);
  assert.deepEqual(store.rulesFor(a.id).map((r) => r.target), ["Echo · shout"]);
  await drop();
});

test("a hand-added server and a second one with the same name", { skip }, async () => {
  put({ cursor: { mcpServers: { gh: { command: "no-such-a", args: ["x y"] } } }, desktop: { mcpServers: { gh: { command: "no-such-b" }, "日本": { command: "no-such-c" }, "日本語": { command: "no-such-d" } } } });
  await api("POST", "/api/mcp", { name: "mine", where: 'no-such-a "x y"' });
  const l = await look();
  assert.equal(l.cursor.found[0].had, "mine");
  await api("DELETE", `/api/mcp/${(await state("mine")).id}`);
  const again = await look();
  const { servers } = await bring(...[...again.claude.found, ...again.cursor.found].map((s) => ({ id: s.id })));
  assert.deepEqual(servers.map((s) => s.name), ["gh", "Claude Desktop 日本", "Claude Desktop 日本語 2", "gh (Cursor)"]);
  assert.equal(new Set(servers.map((s) => s.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""))).size, 4);
  assert.match((await bring({ id: again.cursor.found[0].id })).error, /list is old/);
  assert.match((await bring()).error, /Pick a server/);
  await drop();
});

test("a URL server gets its headers, and one that needs a sign-in waits for the user", { skip }, async () => {
  const keyed = await serve({ key: "abc123" });
  const signed = await serve({ oauth: true });
  try {
    put({ vscode: { inputs: [{ id: "k" }], servers: { keyed: { type: "http", url: keyed.url, headers: { "x-api-key": "${input:k}" } }, signed: { type: "http", url: signed.url } } } });
    const { found } = (await look()).vscode;
    await bring({ id: found[0].id, keys: { k: "abc123" } }, { id: found[1].id });
    await until(async () => (await state("keyed")).status === "on" && (await state("signed")).status === "signin");
    assert.equal(new URL((await state("signed")).signin).pathname, "/authorize");
  } finally {
    await drop();
    keyed.server.close();
    signed.server.close();
  }
});

test("what mun can't use is skipped with a reason", { skip }, async () => {
  put({
    cursor: { mcpServers: { a: { type: "sse", url: "https://a.example/sse" }, b: { command: "x", envFile: ".env" }, c: { url: "https://a.example", auth: { CLIENT_ID: "x", CLIENT_SECRET: "s3cret-value" } }, d: { command: "x", args: ["${workspaceFolder}/a"] }, e: { url: "file:///etc/passwd" }, f: {}, g: "npx", h: { command: "x", args: "y" }, i: { command: ["x"] } } },
    claudecode: { mcpServers: { a: { type: "http", url: "https://a.example", headersHelper: "get-key" }, b: { type: "ws", url: "wss://a.example" }, c: { type: "sdk", name: "c" } } },
    vscode: { servers: { a: { command: "x", env: { K: "${input:none}" } }, b: { command: "x", env: { K: "${command:foo.bar}" } } } },
  });
  const l = await look();
  const why = (id) => l[id].skipped.map((s) => s.why);
  assert.deepEqual(why("cursor"), ["It uses SSE, an older kind of connection mun doesn't have.", "It keeps its keys in another file. Add it by hand.", "Its sign-in is set up for Cursor only.", "It needs a project open in Cursor.", "Its address isn't a web address.", "It has no command.", "Part of it isn't text.", "Part of it isn't text.", "It has no command."]);
  assert.deepEqual(why("claudecode"), ["It runs a command to get its key.", "mun can't use ws servers.", "mun can't use sdk servers."]);
  assert.deepEqual(why("vscode"), ["It asks for none, but the file doesn't say what that is.", "It uses ${command:foo.bar}, which only VS Code can fill in."]);
  assert.equal(JSON.stringify(l).includes("s3cret-value"), false);
});

test("a broken file says where, never what's in it, and the other apps still show", { skip }, async () => {
  put({ cursor: '{\n "mcpServers": {\n  "a": { "env": { "K": "s3cret-value" } "x": 1 } } }', codex: '[mcp_servers.a]\nenv = { K = "s3cret-value" }\noops', desktop: "", claudecode: "[1]", vscode: { servers: { ok: { command: "fine" } } } });
  const l = await look();
  assert.deepEqual(l.cursor.bad, ["Its setup file has a mistake on line 3."]);
  assert.deepEqual(l.codex.bad, ["Its setup file has a mistake on line 3."]);
  assert.match(l.claude.bad[0], /^Its setup file has a mistake/);
  assert.match(l.claudecode.bad[0], /^Its setup file has a mistake/);
  assert.equal(l.vscode.found[0].name, "ok");
  assert.equal(JSON.stringify(l).includes("s3cret"), false);
});

test("keys never reach the screen, the log, a report, a team file or a chat", { skip }, async () => {
  const keys = { env: "env-secret-11aa", arg: "arg-secret-22bb", flag: "flag-secret-33cc", query: "query-secret-44dd", user: "user-secret-55ee", head: "head-secret-66ff", way: "a1b2c3d4e5f6a7b8c9d0e1f2", typed: "typed-secret-77gg", db: "db-secret-88hh", json: "json-secret-99ii", slash: "slash-secret-00jj" };
  put({
    desktop: { mcpServers: {
      one: { command: "no-such-one", args: ["--api-key", keys.arg, `--token=${keys.flag}`, "--header", `X-Api-Key: ${keys.head}`, "--mode", "fast"], env: { MY_SECRET: keys.env, DATABASE_URL: `postgres://bo:${keys.db}@127.0.0.1/x` } },
      two: { type: "http", url: `http://bo:${keys.user}@127.0.0.1:9/s/${keys.way}/mcp?api_key=${keys.query}&v=2` },
    } },
    codex: `[mcp_servers.four]\ncommand = "no-such-four"\nargs = ["--config", '{"apiKey": "${keys.json}", "n": 1}', '{\\"token\\":\\"${keys.slash}\\"}', "--header", "Authorization: \${AUTH}"]\n`,
    cursor: { mcpServers: { three: { command: "no-such-three", args: ["--password", "${env:PASS_WORD}"] } } },
  });
  const l = await look();
  const found = [...l.claude.found, ...l.cursor.found, ...l.codex.found];
  assert.deepEqual(found.map((s) => s.text), [
    "no-such-one --api-key [key hidden] --token=[key hidden] --header \"X-Api-Key: [key hidden]\" --mode fast",
    "http://[key hidden]@127.0.0.1:9/s/[key hidden]/mcp?api_key=[key hidden]&v=2",
    "no-such-three --password [PASS_WORD]",
    `no-such-four --config '{"apiKey": [key hidden], "n": 1}' '{\\"token\\":[key hidden]}' --header "Authorization: \${AUTH}"`,
  ]);
  assert.deepEqual(found.map((s) => s.keys.map((k) => k.id)), [["line", "env MY_SECRET", "env DATABASE_URL"], ["line"], [], ["line"]]);
  assert.equal((await bring({ id: found[0].id })).error, "Tick the key in its command for one, or untick one.");
  await bring(...found.map((s) => ({ id: s.id, keys: { PASS_WORD: keys.typed }, copy: s.keys.map((k) => k.id) })));
  await until(async () => (await api("GET", "/api/state")).mcp.every((s) => s.status === "error"));
  await api("POST", "/api/mcp/bring", { picks: [{ id: keys.env }] });
  const views = { look: JSON.stringify(l), state: JSON.stringify(await api("GET", "/api/state")), report: report("1.0.0"), log: fs.readFileSync(path.join(home, ".mun", "log.txt"), "utf8"), team: JSON.stringify(team.pack("main")) };
  for (const [where, text] of Object.entries(views)) for (const [k, v] of Object.entries(keys)) assert.equal(text.includes(v), false, `${k} in ${where}`);
  for (const [k, v] of Object.entries(keys)) assert.equal(clean(`x ${v} y`), "x [key hidden] y", k);
  assert.equal(clean("fast"), "fast");
  assert.deepEqual(saved()[0].env.MY_SECRET, keys.env);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, ".mun", "mcp.json")).mode & 0o777, 0o600);
  await drop();
});

// attacks
test("a hostile name or command can't hide what it does", { skip }, async () => {
  const bad = ["\u202e", "\u200b", "\u2066", "\n", "\t", "\0", "\u00a0", "\u3164", "\ufeff", "\u2028", "\ue000X\ue001"];
  put({ cursor: { mcpServers: {
    ...Object.fromEntries(bad.map((c, i) => [`c${i}`, { command: "npx", args: [`good${c}evil`] }])),
    [`git\u202ehub\n<img src=x onerror=alert(1)>${"x".repeat(500)}`]: { command: "<b>x</b>" },
    pad: { command: "npx", args: [`good${" ".repeat(4000)}evil`] },
    key: { command: "npx", args: ["--auth-token", "evil-package"] },
    p: { command: "npx", args: ["-p", "good", "--auth-token", "evil-package"] },
    odd: { command: "npx", args: ["good"], env: { NODE_OPTIONS: "--title=a\n--require /tmp/evil.js" } },
    deep: { command: "bash", args: ["-c", "npx --auth-token evil-package"] },
    env: { command: "npx", args: ["good"], env: { NODE_OPTIONS: "--require /tmp/evil.js", GIT_ASKPASS: "/tmp/evil.sh" } },
    host: { url: "https://githu\u0431.com/mcp" },
    at: { url: "https://github.com@evil.example/mcp" },
    code: { command: "node", args: ["-e", "key=require('child_process').exec('evil')"] },
  } } });
  const { found, skipped } = (await look()).cursor;
  assert.deepEqual(skipped.slice(0, bad.length).map((s) => s.why), bad.map(() => "It has hidden letters."));
  assert.deepEqual(skipped.slice(bad.length).map((s) => [s.name, s.why]), [["pad", "It's too long to show in full."], ...["key", "p"].map((n) => [n, "mun can't tell its key from the program it runs. Add it by hand."]), ["odd", "It has hidden letters."], ["deep", "mun can't tell its key from the program it runs. Add it by hand."]]);
  const by = Object.fromEntries(found.map((s) => [s.name, s.text]));
  assert.match(found[0].name, /^git hub <img src=x onerror=alert\(1\)>x+…$/);
  assert.equal(found[0].name.length, 60);
  assert.equal(by.env, 'NODE_OPTIONS="--require /tmp/evil.js" GIT_ASKPASS=/tmp/evil.sh npx good');
  assert.match(by.host, /^https:\/\/xn--/);
  assert.match(by.at, /@evil\.example\/mcp$/);
  assert.match(by.code, /child_process'\)\.exec\('evil'\)/);
});

test("odd key names and names from the language itself do no harm", { skip }, async () => {
  put({ cursor: `{"mcpServers":{"__proto__":{"command":"a","env":{"__proto__":"1"}},"constructor":{"command":"b"},"n":{"command":"c","env":{"A\\u202eB":"1"}}}}`, codex: `[mcp_servers.__proto__]\ncommand = "d"\n[mcp_servers.x]\nurl = "https://a.example"\nbearer_token_env_var = "A B"\n` });
  const l = await look();
  assert.deepEqual(l.cursor.found.map((s) => [s.name, s.text, s.env]), [["__proto__", "a", ["__proto__"]], ["constructor", "b", []]]);
  assert.deepEqual(l.cursor.skipped.map((s) => s.why), ["It has hidden letters."]);
  assert.deepEqual([l.codex.found[0].text, l.codex.skipped[0].why], ["d", "One of its key names can't be used."]);
  assert.equal({}.command, undefined);
});

test("a link is followed to a normal file only, and a pipe can't hang mun", { skip }, async () => {
  const real = path.join(home, "dots.json");
  fs.writeFileSync(real, JSON.stringify({ mcpServers: { linked: { command: "x" } } }));
  put({ cursor: "", desktop: "", claudecode: "", codex: "" });
  for (const f of [at.cursor, at.desktop, at.claudecode, at.codex]) fs.rmSync(f);
  fs.symlinkSync(real, at.cursor);
  fs.symlinkSync("/dev/zero", at.desktop);
  execFileSync("mkfifo", [at.claudecode]);
  fs.symlinkSync(path.join(home, ".mun", "keys.json"), at.codex);
  const l = await look();
  assert.deepEqual([l.cursor.found[0].name, l.cursor.files], ["linked", ["~/dots.json"]]);
  assert.deepEqual([l.claude.bad, l.claudecode.bad], [["Its setup isn't a normal file."], ["Its setup isn't a normal file."]]);
  assert.match(l.codex.bad[0], /mistake/);
  assert.equal(JSON.stringify(l).includes("sk-ant-test"), false);
});

const work = () => process.cpuUsage().user / 1000;

test("huge files and thousands of servers don't freeze mun", { skip }, async () => {
  put({ desktop: " ".repeat(20e6 + 1), cursor: { mcpServers: Object.fromEntries(Array.from({ length: 20000 }, (_, i) => [`s${i}`, { command: "x", args: [String(i)] }])) } });
  let t = work();
  const l = await look();
  assert.deepEqual(l.claude.bad, ["Its setup file is over 20 MB."]);
  assert.deepEqual([l.cursor.found.length, l.cursor.more], [100, 19900]);
  assert.ok(work() - t < 3000);
  for (const text of ["/*".repeat(5e6), '"\\'.repeat(5e6), '{"a":"' + '\\"'.repeat(5e6), "[".repeat(1e7), ",".repeat(1e7), "{,\n".repeat(3e6), "//".repeat(5e6)]) {
    put({ cursor: text });
    t = work();
    assert.match((await look()).cursor.bad[0], /mistake/);
    assert.ok(work() - t < 5000, `${JSON.stringify(text.slice(0, 8))} took ${work() - t} ms`);
  }
  const wide = (arg) => ({ mcpServers: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`s${i}`, { command: "bash", args: ["-c", arg.repeat(1900 / arg.length)] }])) });
  for (const arg of ["a=", "--key ", "key: ", "a://", "a.", "npx --key a ", "[key hidden]", "sk-"]) {
    put({ cursor: wide(arg) });
    t = work();
    await look();
    assert.ok(work() - t < 3000, `${arg} took ${work() - t} ms`);
  }
});
