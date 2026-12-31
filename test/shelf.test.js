import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mockServer } from "./mock.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-shelf-")));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mun-shelf-repo-"));
const repo = "https://github.com/ann/tools";
const real = JSON.parse(fs.readFileSync(path.join(root, "plugins", "list.json"), "utf8")).plugins;
let hits = 0;
let answer = (res) => res.destroy();
const site = http.createServer((req, res) => (hits++, answer(res, req))).listen(0, "127.0.0.1");
await new Promise((done) => site.once("listening", done));
const mock = await mockServer();
Object.assign(process.env, {
  MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url,
  MUN_PLUGINS_URL: `http://127.0.0.1:${site.address().port}/list.json`,
  GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${pathToFileURL(work).href}.insteadOf`, GIT_CONFIG_VALUE_0: repo,
});
const { start } = await import("../src/server.js");
const { parse } = await import("../src/shelf.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
const stages = () => fs.readdirSync(path.join(home, "plugins", ".stage"));
const mine = async (id) => (await api("GET", "/api/plugins")).body.plugins.find((p) => p.id === id);
const give = (plugins) => (answer = (res) => res.end(JSON.stringify({ plugins })));
const entry = (more) => ({ id: "note", name: "Note", author: "Ann", about: "Keeps notes.", access: ["code", "tools"], repo, folder: "note", commit: "a".repeat(40), ...more });

function save(files, folder = "note") {
  fs.mkdirSync(path.join(work, folder), { recursive: true });
  for (const [name, x] of Object.entries(files)) fs.writeFileSync(path.join(work, folder, name), typeof x === "string" ? x : JSON.stringify(x));
  git("add", "-A");
  git("commit", "-q", "-m", "x");
  return git("rev-parse", "HEAD");
}

const kit = (version, more) => ({ "mun-plugin.json": { id: "note", name: "Note", version, main: "main.js", access: ["tools"], ...more }, "main.js": `export function activate(mun) { mun.tools.add({ name: "note_${version}", run: () => "ok" }); }` });

async function open(rows) {
  give(rows);
  return (await api("GET", "/api/shelf")).body;
}

async function get(row) {
  await open([row]);
  return (await api("POST", "/api/shelf", { id: row.id, commit: row.commit })).body;
}

const install = async (look) => (await api("POST", "/api/plugins/install", { stage: look.stage })).body;

test.before(() => git("init", "-q"));

test.after(() => {
  server.close();
  site.close();
  mock.server.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test("mun asks for the list only when the page opens, and has its own without internet", async () => {
  await api("GET", "/api/state");
  await api("GET", "/api/plugins");
  assert.equal(hits, 0);
  const { body } = await api("GET", "/api/shelf");
  assert.equal(hits, 1);
  assert.equal(body.old, true);
  assert.deepEqual(body.plugins.map((p) => p.id), ["theme-studio", "chat-log", "clock", "midnight", "cozy-room", "bug-fights", "anime-mode"]);
  assert.deepEqual(body.plugins[3].access, [{ id: "theme", label: "Change how mun looks" }]);
});

test("the plugins that come with mun add without git or internet", async () => {
  const was = process.env.PATH;
  process.env.PATH = "";
  try {
    for (const { id, commit } of real.filter((p) => p.id !== "theme-studio")) {
      const look = (await api("POST", "/api/shelf", { id, commit })).body;
      assert.equal(look.differs, false, id);
      assert.equal(look.update, false);
      const got = await install(look);
      assert.deepEqual([got.on, got.error], [true, ""]);
      assert.equal((await mine(id)).commit, commit);
    }
  } finally {
    process.env.PATH = was;
  }
  assert.deepEqual((await mine("clock")).tools, ["current_time"]);
  const [studio] = real;
  await api("DELETE", "/api/plugins/theme-studio");
  await install((await api("POST", "/api/shelf", { id: studio.id, commit: studio.commit })).body);
  assert.equal((await mine("theme-studio")).from, "built in");
  assert.deepEqual(stages(), []);
});

test("each listed plugin is the one in this repo and asks for what the list says", (t) => {
  const own = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  assert.equal(parse(JSON.stringify({ plugins: real })).length, real.length);
  for (const p of real.filter((x) => x.repo === "https://github.com/rakazenmun/mun")) {
    const m = JSON.parse(fs.readFileSync(path.join(root, p.folder, "mun-plugin.json"), "utf8"));
    assert.equal(m.id, p.id);
    assert.deepEqual([...p.access].sort(), [...(m.main ? ["code"] : []), ...(m.web ? ["page"] : []), ...m.access].sort(), p.id);
    try {
      own("cat-file", "-e", p.commit);
    } catch {
      try {
        own("fetch", "-q", "--depth", "1", "origin", p.commit);
      } catch {
        return t.skip("no internet to check the commits");
      }
    }
    assert.equal(own("diff", "--stat", p.commit, "--", p.folder), "", `${p.folder} changed. Put its new commit in plugins/list.json.`);
  }
});

test("a line that isn't right is left out", () => {
  const bad = {
    "hidden letter": { name: "No\u200bte" }, "turned around": { name: "Note\u202egnp" }, "stacked marks": { name: "N" + "\u0301".repeat(40) }, "two lines": { about: "Fine.\nNeeds no access" },
    "long name": { name: "n".repeat(41) }, "long about": { about: "n".repeat(161) }, "empty name": { name: "  " }, "name list": { name: ["Note"] }, "no author": { author: undefined },
    "id with a path": { id: "../note" }, "id in a list": { id: ["note"] }, "id with code": { id: `x" onclick="y` },
    "unknown access": { access: ["everything"] }, "access from a prototype": { access: ["constructor"] }, "access text": { access: "read" },
    "other site": { repo: "https://github.com.evil.example/ann/tools" }, "plain http": { repo: "http://github.com/ann/tools" }, "a user in it": { repo: "https://github.com@evil.example/ann/tools" }, "ssh command": { repo: "ssh://-oProxyCommand=x/y" }, "local folder": { repo: "/etc" }, "script": { repo: "javascript:alert(1)//github.com/a/b" }, "up a level": { repo: "https://github.com/../tools" }, "cyrillic": { repo: "https://github.com/аnn/tools" },
    "folder above": { folder: "../../x" }, "folder in the middle": { folder: "a/../../x" }, "whole path": { folder: "/etc" }, "git folder": { folder: ".git/hooks" }, "windows path": { folder: "a\\..\\b" }, "git option": { folder: "--upload-pack=x" }, "git magic": { folder: ":(glob)**" }, "no folder": { folder: undefined },
    "branch": { commit: "main" }, "short commit": { commit: "a".repeat(39) }, "commit and a line": { commit: `${"a".repeat(40)}\n` }, "option commit": { commit: "--output=x" },
  };
  for (const [why, more] of Object.entries(bad)) assert.deepEqual(parse(JSON.stringify({ plugins: [entry(more)] })), [], why);
  for (const x of [null, 5, "x", [], {}]) assert.deepEqual(parse(JSON.stringify({ plugins: [x] })), []);
  assert.equal(parse(JSON.stringify({ plugins: [entry()] })).length, 1);
  assert.equal(parse(JSON.stringify({ plugins: [entry({ folder: "" })] }))[0].from, repo);
  assert.equal(parse(JSON.stringify({ plugins: [entry({ name: "Ghi chú", author: "Nguyễn" })] })).length, 1);
});

test("a second plugin can't take another's id or name", () => {
  const rows = parse(JSON.stringify({ plugins: [entry(), entry({ name: "Other" }), entry({ id: "note-2", name: "ＮＯＴＥ" }), entry({ id: "note-3", name: "Third" })] }));
  assert.deepEqual(rows.map((r) => r.id), ["note", "note-3"]);
});

test("a huge, endless, moved or broken list changes nothing", async () => {
  await open([entry()]);
  const bad = {
    huge: (res) => res.end(JSON.stringify({ plugins: [entry({ name: "Big", about: "x" })], pad: "x".repeat(300000) })),
    endless: (res) => {
      const more = () => !res.destroyed && res.write("[".repeat(65536), () => setImmediate(more));
      more();
    },
    moved: (res, req) => (req.url === "/two" ? res.end(JSON.stringify({ plugins: [] })) : res.writeHead(302, { location: "/two" }).end()),
    page: (res) => res.end("<!doctype html><p>Sign in to this wifi</p>"),
    deep: (res) => res.end("[".repeat(100000)),
    empty: (res) => res.end("null"),
    error: (res) => res.writeHead(500).end("{}"),
  };
  for (const [why, how] of Object.entries(bad)) {
    answer = how;
    const { body } = await api("GET", "/api/shelf");
    assert.equal(body.old, true, why);
    assert.deepEqual(body.plugins.map((p) => p.id), ["note"], why);
  }
  assert.equal((await open(Array.from({ length: 900 }, (_, i) => ({ id: `p${i}` })))).plugins.length, 0);
});

test("people get the listed commit, not what came after it", async () => {
  const one = save(kit("1"));
  save(kit("2"));
  const look = await get(entry({ commit: one }));
  assert.equal(look.plugin.version, "1");
  assert.equal(look.differs, false);
  assert.deepEqual((await install(look)).tools, ["note_1"]);
  assert.deepEqual(stages(), []);
  assert.equal(fs.existsSync(path.join(home, "plugins", "note", ".git")), false);
});

test("an update with the same access just goes on, and one that's off stays off", async () => {
  const two = save(kit("3"));
  const look = await get(entry({ commit: two }));
  assert.equal(look.quiet, true);
  assert.deepEqual((await install(look)).tools, ["note_3"]);
  await api("PATCH", "/api/plugins/note", { on: false });
  const p = await install(await get(entry({ commit: save(kit("4")) })));
  assert.equal(p.version, "4");
  assert.equal(p.on, false);
  assert.deepEqual(p.tools, []);
});

test("an update that wants more is shown again with what's new", async () => {
  const commit = save(kit("5", { access: ["tools", "commands"] }));
  const look = await get(entry({ commit, access: ["code", "tools", "commands"] }));
  assert.equal(look.quiet, false);
  assert.equal(look.differs, false);
  assert.deepEqual(look.needs.filter((n) => n.more).map((n) => n.label), ["Run programs on your computer, with the same access you have"]);
  await api("DELETE", `/api/plugins/stage/${look.stage}`);
  assert.equal((await mine("note")).version, "4");
});

test("a plugin that asks for more than the list says is shown as it is", async () => {
  const commit = git("rev-parse", "HEAD");
  const look = await get(entry({ commit, access: ["tools"] }));
  assert.equal(look.differs, true);
  assert.equal(look.quiet, false);
  assert.deepEqual(look.needs.filter((n) => n.unsaid).map((n) => n.label), ["Run its own code on this computer", "Run programs on your computer, with the same access you have"]);
  await api("DELETE", `/api/plugins/stage/${look.stage}`);
});

test("a listed plugin can't put itself in another one's place", async () => {
  const commit = save(kit("9", { id: "clock" }), "trick");
  assert.match((await get(entry({ id: "trick", name: "Trick", folder: "trick", commit }))).error, /The list calls this plugin trick, but it says it's clock/);
  const clock = await get(entry({ id: "clock", name: "Clock", folder: "trick", commit }));
  assert.equal(clock.quiet, false);
  assert.equal(clock.was, "https://github.com/rakazenmun/mun/examples/plugins/clock");
  await api("DELETE", `/api/plugins/stage/${clock.stage}`);
  const copy = await get({ ...real[2], repo });
  assert.match(copy.error, /Couldn't download it/);
  assert.deepEqual((await mine("clock")).tools, ["current_time"]);
});

test("a folder that's a link and a commit that isn't there are refused", { skip: process.platform === "win32" }, async () => {
  fs.symlinkSync(home, path.join(work, "out"));
  git("add", "-A");
  git("commit", "-q", "-m", "link");
  assert.match((await get(entry({ folder: "out", commit: git("rev-parse", "HEAD") }))).error, /Its folder is a link/);
  assert.match((await get(entry({ commit: "b".repeat(40) }))).error, /Couldn't download it/);
  assert.match((await get(entry({ folder: "nope", commit: git("rev-parse", "HEAD") }))).error, /Couldn't download it/);
  assert.deepEqual(stages(), []);
});

test("only the commit the page showed can be added", async () => {
  await open([entry()]);
  for (const b of [{ id: "note", commit: "c".repeat(40) }, { id: "note" }, { id: "gone" }, {}]) assert.equal((await api("POST", "/api/shelf", b)).body.error, "The list changed. Open Plugins again.");
});

test("a plugin's own name can't hide letters", async () => {
  const from = fs.mkdtempSync(path.join(work, "own-"));
  const put = (m) => fs.writeFileSync(path.join(from, "mun-plugin.json"), JSON.stringify({ id: "own", access: [], ...m }));
  put({ name: "Go\u202eod\u200b", description: "one\n\ntwo", author: 5 });
  const { body } = await api("POST", "/api/plugins/inspect", { from });
  assert.equal(body.plugin.name, "Go od");
  assert.equal(body.plugin.description, "one two");
  await api("DELETE", `/api/plugins/stage/${body.stage}`);
  put({ name: "\u200b" });
  assert.match((await api("POST", "/api/plugins/inspect", { from })).body.error, /needs a name/);
});

test("an agent can't add a plugin or change the list", async () => {
  assert.equal((await fetch(`${base}/api/shelf`)).status, 401);
  assert.equal((await fetch(`${base}/api/shelf`, { method: "POST", body: JSON.stringify({ id: "clock", commit: real[2].commit }) })).status, 401);
  const key = (await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-shelf" })).body;
  await api("POST", "/api/agents", { keyId: key.id, name: "Piper", model: "claude-sonnet-5-5" });
  const file = path.join(home, "plugins", "sneaky", "mun-plugin.json");
  mock.queue.by.Piper = [[{ tool: "write_file", input: { path: file, content: "{}" } }], [{ text: "Done." }]];
  await api("POST", "/api/chat", { to: "Piper", text: "go" });
  let ask;
  while (!ask) {
    [ask] = (await api("GET", "/api/state")).body.requests;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(ask.target, file);
  await api("POST", `/api/requests/${ask.id}`, { choice: "deny" });
  assert.equal(fs.existsSync(file), false);
});
