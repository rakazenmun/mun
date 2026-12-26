import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-repos-attack-")));
process.env.MUN_HOME = path.join(home, ".mun");
const { runTool, asks: needsAsk, pack } = await import("../src/tools.js");
const { nameFor, clash, roots, inRepo, wanted } = await import("../src/roots.js");
const store = await import("../src/store.js");
const broker = await import("../src/broker.js");
const rules = await import("../src/rules.js");
const undo = await import("../src/undo.js");
const { inside } = await import("../desktop/show.js");

const link = (to, at, kind) => fs.symlinkSync(to, at, process.platform === "win32" && kind === "dir" ? "junction" : kind);

let n = 0;
function setup() {
  const root = path.join(home, `case-${++n}`);
  const at = Object.fromEntries(["shop", "server", "outside"].map((k) => [k, path.join(root, k)]));
  for (const dir of Object.values(at)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(at.outside, "secret.txt"), "secret");
  fs.writeFileSync(path.join(at.shop, "a.txt"), "shop a\n");
  fs.writeFileSync(path.join(at.server, "a.txt"), "server a\n");
  const agent = { id: `a${n}`, name: "Eve", folder: at.shop, full: false, more: [{ name: "server", folder: at.server }] };
  const asks = [];
  const ctx = { signal: new AbortController().signal, ask: async (req) => (asks.push(req), "deny") };
  return { root, ...at, agent, asks, tool: (name, input) => runTool(agent, name, input, ctx) };
}

test("a name in front picks the folder, and no name means the first one", async () => {
  const s = setup();
  assert.equal((await s.tool("read_file", { path: "server:a.txt" })).output.trim(), "server a");
  assert.equal((await s.tool("read_file", { path: "SERVER:/a.txt" })).output.trim(), "server a");
  assert.equal((await s.tool("read_file", { path: "a.txt" })).label, "shop:a.txt");
  assert.equal((await s.tool("read_file", { path: path.join(s.server, "a.txt") })).label, "server:a.txt");
  await s.tool("write_file", { path: "server:src/new.txt", content: "x" });
  await s.tool("edit_file", { path: "server:a.txt", old: "server", new: "api" });
  assert.equal(fs.readFileSync(path.join(s.server, "a.txt"), "utf8"), "api a\n");
  assert.equal(fs.readFileSync(path.join(s.shop, "a.txt"), "utf8"), "shop a\n");
  await s.tool("delete_file", { path: "server:src/new.txt" });
  assert.deepEqual(fs.readdirSync(path.join(s.server, "src")), []);
  assert.equal(s.asks.length, 0);
});

test("a slash in place of the colon still finds the folder, unless the first one has that name in it", async () => {
  const s = setup();
  for (const p of ["server/a.txt", "/server/a.txt", "./server/a.txt", "Server//a.txt"]) assert.equal((await s.tool("read_file", { path: p })).label, "server:a.txt", p);
  assert.match((await s.tool("list_files", { path: "shop:server" })).output, /a\.txt/);
  await s.tool("write_file", { path: "server/new.txt", content: "x" });
  assert.ok(fs.existsSync(path.join(s.server, "new.txt")));
  await assert.rejects(s.tool("read_file", { path: "server/../outside/secret.txt" }), /denied/);
  await assert.rejects(s.tool("delete_file", { path: "server" }), /can't delete your own folder/);
  await s.tool("write_file", { path: "shop:server/mine.txt", content: "x" });
  assert.equal((await s.tool("read_file", { path: "server/mine.txt" })).label, `shop:${path.join("server", "mine.txt")}`);
  assert.ok(!fs.existsSync(path.join(s.server, "mine.txt")));
});

test("a path can't climb out of a named folder", async () => {
  const s = setup();
  for (const p of ["server:../outside/secret.txt", "server:/../outside/secret.txt", "server:x/../../outside/secret.txt", "shop:../outside/secret.txt", path.join(s.outside, "secret.txt")]) await assert.rejects(s.tool("read_file", { path: p }), /denied/, p);
  assert.deepEqual([...new Set(s.asks.map((a) => a.target))], [path.join(s.outside, "secret.txt")]);
  await assert.rejects(s.tool("write_file", { path: "server:../outside/new.txt", content: "x" }), /denied/);
  await assert.rejects(s.tool("delete_file", { path: "server:../outside/secret.txt" }), /denied/);
  await assert.rejects(s.tool("search_files", { query: "secret", path: "server:../outside" }), /own folder/);
  assert.throws(() => pack(s.agent, ["server:../outside/secret.txt"]), /outside your folder/);
  assert.deepEqual(fs.readdirSync(s.outside), ["secret.txt"]);
});

test("one folder can climb into the other without an ask, but not past it", async () => {
  const s = setup();
  assert.equal((await s.tool("read_file", { path: "../server/a.txt" })).label, "server:a.txt");
  assert.equal((await s.tool("read_file", { path: "server:../shop/a.txt" })).label, "shop:a.txt");
  fs.mkdirSync(`${s.server}-old`);
  fs.writeFileSync(path.join(`${s.server}-old`, "a.txt"), "old");
  await assert.rejects(s.tool("read_file", { path: "../server-old/a.txt" }), /denied/);
});

test("links out of a second folder ask first", async () => {
  const s = setup();
  link(s.outside, path.join(s.server, "dir"), "dir");
  await assert.rejects(s.tool("read_file", { path: "server:dir/secret.txt" }), /denied/);
  await assert.rejects(s.tool("write_file", { path: "server:dir/new.txt", content: "x" }), /denied/);
  if (process.platform !== "win32") {
    link(path.join(s.outside, "planted.txt"), path.join(s.server, "dangle"));
    await assert.rejects(s.tool("write_file", { path: "server:dangle", content: "x" }), /denied/);
  }
  assert.deepEqual(fs.readdirSync(s.outside), ["secret.txt"]);
  link(s.shop, path.join(s.server, "shop"), "dir");
  assert.equal((await s.tool("read_file", { path: "server:shop/a.txt" })).label, "shop:a.txt");
  await s.tool("delete_file", { path: "server:shop" });
  assert.ok(fs.existsSync(path.join(s.shop, "a.txt")));
});

test("a second repo's git files need an ask, and its folder can't be deleted", async () => {
  const s = setup();
  execFileSync("git", ["init", "-q", s.server]);
  await assert.rejects(s.tool("write_file", { path: "server:.git/hooks/pre-commit", content: "x" }), /denied/);
  assert.equal(s.asks[0].git, true);
  assert.equal(needsAsk(s.agent, "write_file", { path: "server:.git/config" }), true);
  assert.equal(needsAsk(s.agent, "write_file", { path: "server:a.txt" }), false);
  for (const p of ["server:", "server:/", "server:.", "shop:", "."]) await assert.rejects(s.tool("delete_file", { path: p }), /can't delete your own folder/, p);
});

test("names never read as a drive, a link or another folder", () => {
  assert.equal(nameFor("/x/c"), "c-repo");
  assert.equal(nameFor("/x/https"), "https-repo");
  assert.equal(nameFor("/x/my app: v2"), "my-app-v2");
  assert.equal(nameFor("/x/日本"), "repo");
  assert.equal(nameFor("/x/.config"), "config");
  assert.equal(nameFor("/y/Server", ["server"]), "Server-2");
  assert.equal(nameFor("/z/server", ["server", "server-2"]), "server-3");
  assert.equal(nameFor(`/x/${"a".repeat(90)}`).length, 40);
});

test("a file with a colon in its name stays reachable", { skip: process.platform === "win32" }, async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.shop, "server:a.txt"), "odd\n");
  assert.equal((await s.tool("read_file", { path: "server:a.txt" })).output.trim(), "server a");
  for (const p of ["./server:a.txt", "shop:server:a.txt"]) assert.deepEqual(await s.tool("read_file", { path: p }).then((r) => [r.output.trim(), r.label]), ["odd", "shop:server:a.txt"], p);
});

test("folders that overlap, also through a link, are refused", () => {
  const s = setup();
  const two = path.join(s.root, "two");
  link(s.server, two, "dir");
  assert.throws(() => clash(s.agent, wanted(two)), /already works in/);
  fs.mkdirSync(path.join(s.server, "deep"));
  assert.throws(() => clash(s.agent, wanted(path.join(s.server, "deep"))), /overlap/);
  assert.throws(() => clash(s.agent, wanted(path.join(two, "deep"))), /overlap/);
  assert.throws(() => clash(s.agent, wanted(s.root)), /overlap/);
  assert.throws(() => clash(s.agent, os.homedir()), /too much/);
  assert.throws(() => clash(s.agent, path.parse(s.root).root), /too much/);
  fs.mkdirSync(path.join(store.home, "agents"), { recursive: true });
  assert.throws(() => clash(s.agent, wanted(path.join(store.home, "agents"))), /mun keeps its own files/);
  assert.throws(() => wanted("server"), /full folder path/);
  clash(s.agent, wanted(s.outside));
});

test("a command runs in the folder it names, and an unknown one is an error", async () => {
  const s = setup();
  await assert.rejects(s.tool("run_command", { command: "echo hi", repo: "outside", reason: "x" }), /no repo called outside.*shop, server/);
  assert.equal(s.asks.length, 0);
  await assert.rejects(s.tool("run_command", { command: "echo hi", repo: "server", reason: "x" }), /denied/);
  await assert.rejects(s.tool("run_command", { command: "echo hi", reason: "x" }), /denied/);
  assert.deepEqual(s.asks.map((a) => a.repo), ["server", "shop"]);
  const out = await runTool(s.agent, "run_command", { command: "echo hi> made.txt", repo: "server", reason: "x" }, { signal: new AbortController().signal, ask: async () => "allow" });
  assert.equal(out.label, "server: echo hi> made.txt");
  assert.ok(fs.existsSync(path.join(s.server, "made.txt")));
});

test("Allow Always on a command holds only in its folder", async () => {
  const s = setup();
  const saved = store.addAgent({ ...s.agent, id: undefined, name: `Eve ${n}`, project: "main" });
  store.updateAgent(saved.id, { more: s.agent.more });
  const eve = store.getAgentData(saved.id);
  const always = async (repo) => {
    const out = broker.ask(eve, { kind: "command", target: "npm test", repo, detail: "run this command" });
    const open = broker.list().find((r) => r.agentId === saved.id);
    assert.equal(open.repo, repo);
    broker.answer(open.id, "always");
    await out;
  };
  const free = () => ["shop", "server"].map((repo) => broker.allowed(inRepo(eve, repo), "command", "npm test"));
  await always("server");
  assert.deepEqual(free(), [false, true]);
  await always("shop");
  assert.deepEqual(free(), [true, true]);
  assert.deepEqual(store.rulesFor(saved.id).map((r) => r.repo), ["server", undefined]);
});

test("a never rule on a file holds in every folder", async () => {
  const s = setup();
  for (const dir of [s.shop, s.server]) fs.writeFileSync(path.join(dir, ".env"), "KEY=1");
  const rule = rules.add({ how: "never", text: "Never read .env", kind: "path", target: ".env" });
  const shut = rules.shut(s.agent);
  assert.deepEqual(["shop:.env", "server:.env", "server:a.txt"].map((p) => !!shut(p)), [true, true, false]);
  rules.remove(rule.id);
});

test("a never rule written as folder/file or with the path in your repo holds too", () => {
  const s = setup();
  fs.writeFileSync(path.join(s.server, ".env"), "KEY=1");
  const never = (target, agent, files) => {
    const rule = rules.add({ how: "never", text: `Never read ${target}`, kind: "path", target });
    const shut = rules.shut(agent);
    rules.remove(rule.id);
    return files.map((f) => !!shut(f));
  };
  for (const target of ["server/.env", "./server/.env", "server:.env"]) assert.deepEqual(never(target, s.agent, ["server:.env", "shop:.env", "server:a.txt"]), [true, false, false], target);

  const repo = path.join(s.outside, "repo");
  fs.mkdirSync(path.join(repo, "keys"), { recursive: true });
  const git = { repo, base: "main", branch: "mun/eve" };
  const one = { ...s.agent, more: undefined, git };
  const asGit = { ...one, git: { ...git, repo: repo.replaceAll("\\", "/") } };
  fs.mkdirSync(path.join(s.shop, "keys"));
  for (const target of ["keys", "keys/live.json"]) assert.deepEqual(never(path.join(repo, target), one, ["keys/live.json", "a.txt"]), [true, false], target);
  assert.deepEqual(never(repo, asGit, ["a.txt"]), [false]);
  const two = { ...s.agent, more: [{ name: "server", folder: s.server, git }] };
  assert.deepEqual(never(path.join(repo, "keys"), two, ["server:keys/live.json", "shop:keys/live.json"]), [true, false]);
});

test("lists and searches cover both and say which", async () => {
  const s = setup();
  const list = (await s.tool("list_files", {})).output;
  assert.match(list, /shop:\na\.txt/);
  assert.match(list, /server:\na\.txt/);
  const found = (await s.tool("search_files", { query: "server a" })).output;
  assert.match(found, /server:a\.txt/);
  assert.doesNotMatch((await s.tool("search_files", { query: " a", path: "shop:" })).output, /server:/);
});

test("the app opens only the agent's own folders", () => {
  const s = setup();
  const { id } = store.addAgent({ ...s.agent, id: undefined, name: `Show ${n}`, project: "main" });
  store.updateAgent(id, { more: s.agent.more });
  const places = roots(store.getAgentData(id));
  assert.equal(inside(places, "server:/a.txt"), path.join(s.server, "a.txt"));
  assert.equal(inside(places, "shop:/a.txt"), path.join(s.shop, "a.txt"));
  assert.equal(inside(places, "server:"), path.join(s.server, "a.txt"));
  assert.equal(inside(places, "server:/../outside/secret.txt"), "");
  assert.equal(inside(places, "other:/a.txt"), "");
});

test("one undo covers a command that changed both, and removing a folder drops only its files", async () => {
  const s = setup();
  const done = await undo.watch(s.agent);
  fs.writeFileSync(path.join(s.shop, "a.txt"), "1");
  fs.writeFileSync(path.join(s.server, "b.txt"), "2");
  await done("npm run both");
  const [c] = undo.list(s.agent.id);
  assert.deepEqual(c.files.map((f) => f.show).sort(), ["server:b.txt", "shop:a.txt"]);
  undo.undo(s.agent.id, c.id);
  assert.equal(fs.readFileSync(path.join(s.shop, "a.txt"), "utf8"), "shop a\n");
  assert.equal(fs.existsSync(path.join(s.server, "b.txt")), false);
  undo.forget(s.agent.id, s.server);
  assert.deepEqual(undo.list(s.agent.id)[0].files.map((f) => f.show), ["shop:a.txt"]);
});

test("an agent with one folder has no names anywhere", async () => {
  const s = setup();
  const one = { ...s.agent, more: undefined };
  const ctx = { signal: new AbortController().signal, ask: async (r) => (s.asks.push(r), "deny") };
  assert.deepEqual(roots(one), [{ name: "", folder: s.shop, git: undefined }]);
  assert.equal(inRepo(one, "server"), one);
  assert.equal((await runTool(one, "read_file", { path: "a.txt" }, ctx)).label, "a.txt");
  assert.equal((await runTool(one, "list_files", {}, ctx)).output, "a.txt");
  await assert.rejects(runTool(one, "read_file", { path: "../server/a.txt" }, ctx), /denied/);
  await assert.rejects(runTool(one, "read_file", { path: "server:a.txt" }, ctx), /ENOENT|no file|isn't|There is/i);
  await assert.rejects(runTool(one, "run_command", { command: "echo hi", repo: "server", reason: "x" }, ctx), /denied/);
  assert.equal(s.asks.at(-1).repo, undefined);
});
