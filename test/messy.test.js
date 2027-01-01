import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { mockServer } from "./mock.js";

const win = process.platform === "win32";
const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-messy-")));
const mock = await mockServer();
process.env.MUN_HOME = path.join(home, ".mun");
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
process.env.MUN_ANTHROPIC_URL = mock.url;
const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const server = await start({ port: 0 });

async function api(method, url, data) {
  const res = await fetch(`http://localhost:${server.address().port}${url}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data && JSON.stringify(data) });
  return res.json();
}

async function until(check, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const out = await check();
    if (out) return out;
  }
  throw new Error("timed out");
}

const key = await api("POST", "/api/keys", { provider: "anthropic", label: "k", secret: "sk-ant-test-123456" });
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tries = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const swap = (file, old, now) => [{ tool: "edit_file", input: { path: file, old, new: now } }];
const nums = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
const status = (dir) => git(dir, "status", "--porcelain");
let n = 0;

function repo(files = { "a.txt": "a\n" }, { commit = true, name = "shop" } = {}) {
  const dir = path.join(home, `r${++n}`, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git(dir, "config", k, v);
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  if (!commit) return dir;
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "feat: start");
  return dir;
}

let b = 0;
async function make(dir) {
  const name = `Bot${++b}`;
  const got = await api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true, repo: dir });
  if (got.error) return got;
  const r = agents.get(got.id);
  const url = `/api/agents/${got.id}`;
  const { folder } = r.data;
  const look = () => api("GET", `${url}/branch`);
  return {
    url, folder, look, r, branch: r.data.git.branch,
    at: (f) => path.join(folder, f),
    read: (f) => fs.readFileSync(path.join(folder, f), "utf8"),
    ask: async (...steps) => {
      const text = `job ${++n}`;
      mock.queue.by[name] = [...steps, [{ text: `Done with ${text}.` }]];
      await api("POST", "/api/chat", { to: name, text });
      await until(() => r.events.some((e) => e.type === "msg" && e.text === `Done with ${text}.`) && r.status === "idle" && !r.running && !r.inbox.length);
    },
    // changes the agent's folder the way a command would, and puts it on the branch
    does: async function (fn) {
      fn(folder);
      git(folder, "add", "-A");
      git(folder, "-c", "user.name=Bot", "-c", "user.email=agent@mun.local", "commit", "-qm", "run");
    },
    undo: async (file, p) => {
      p ||= await look();
      return api("POST", `${url}/branch/${p.id}/${p.files.findIndex((f) => f.path === file)}/undo`, {});
    },
    lines: async (file) => {
      const p = await look();
      return api("GET", `${url}/branch/${p.id}/${p.files.findIndex((f) => f.path === file)}/3`);
    },
    seen: () => api("POST", `${url}/git/look`, {}),
    merge: async (how) => {
      if (how === "all") return api("POST", `${url}/git/merge`, {});
      const p = await api("POST", `${url}/git/look`, {});
      return p.error ? p : api("POST", `${url}/git/merge`, { how: "one", title: p.title, text: "", sha: p.sha, skip: [] });
    },
    unmerge: () => api("POST", `${url}/git/unmerge`, {}),
  };
}

test.after(() => {
  server.close();
  mock.server.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  setTimeout(() => process.exit(), 1000).unref();
});

test("a repo with no commits yet, no branch or a rebase going on says so", async () => {
  assert.match((await make(repo({ "a.txt": "a\n" }, { commit: false }))).error, /no commits yet.*Make a first commit/);
  const dir = repo();
  git(dir, "checkout", "-q", "--detach");
  assert.match((await make(dir)).error, /^Your repo has no branch checked out/);
  git(dir, "checkout", "-qb", "x", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "x\n");
  git(dir, "commit", "-qam", "x");
  git(dir, "checkout", "-q", "main");
  const a = await make(dir);
  await a.ask(write("n.txt", "n\n"));
  fs.writeFileSync(path.join(dir, "a.txt"), "main\n");
  git(dir, "commit", "-qam", "main");
  git(dir, "checkout", "-q", "x");
  tries(dir, "rebase", "main");
  for (const got of [await make(dir), await a.seen(), await a.merge("all")]) assert.match(got.error, /^Your repo is in the middle of a rebase\. Finish it or run git rebase --abort/);
});

test("a merge never writes over a file of yours that git ignores", async () => {
  for (const how of ["one", "all"]) {
    const dir = repo({ "a.txt": "a\n", ".gitignore": "config.json\nkeep/\n" });
    const a = await make(dir);
    await a.ask(write(".gitignore", "nothing\n"), write("config.json", "agent\n"), write("keep", "agent\n"));
    fs.writeFileSync(path.join(dir, "config.json"), "mine\n");
    assert.match((await a.merge(how)).error, /^config\.json in your repo isn't saved in git.*nothing was merged/, how);
    assert.equal(fs.readFileSync(path.join(dir, "config.json"), "utf8"), "mine\n");
    fs.writeFileSync(path.join(dir, "config.json"), "agent\n");
    fs.mkdirSync(path.join(dir, "keep"));
    fs.writeFileSync(path.join(dir, "keep", "note"), "mine\n");
    assert.match((await a.merge(how)).error, /^keep in your repo isn't saved in git/, how);
    assert.ok(fs.existsSync(path.join(dir, "keep", "note")));
    fs.rmSync(path.join(dir, "keep"), { recursive: true });
    assert.equal((await a.merge(how)).error, undefined, how);
    assert.equal(status(dir), "");
  }
});

test("undoing a merge leaves a file you made since and git ignores", async () => {
  const dir = repo({ "a.txt": "a\n", "notes.txt": "old\n", ".gitignore": "notes.txt\n" });
  git(dir, "add", "-f", "notes.txt");
  git(dir, "commit", "-qm", "notes");
  const a = await make(dir);
  await a.ask([{ tool: "delete_file", input: { path: "notes.txt" } }]);
  assert.equal((await a.merge()).error, undefined);
  fs.writeFileSync(path.join(dir, "notes.txt"), "mine\n");
  assert.match((await a.unmerge()).error, /^notes\.txt in .* isn't saved in git/);
  assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "mine\n");
  fs.rmSync(path.join(dir, "notes.txt"));
  assert.equal((await a.unmerge()).error, undefined);
  assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "old\n");
});

test("a merge of your own that isn't finished stays as it is", async () => {
  const dir = repo({ "a.txt": "a\n", "b.txt": "b\n" });
  const a = await make(dir);
  await a.ask(write("n.txt", "n\n"));
  git(dir, "checkout", "-qb", "x");
  fs.writeFileSync(path.join(dir, "b.txt"), "x\n");
  git(dir, "commit", "-qam", "x");
  git(dir, "checkout", "-q", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "main\n");
  git(dir, "commit", "-qam", "main");
  tries(dir, "merge", "--no-commit", "-s", "ours", "x");
  const half = path.join(dir, ".git", "MERGE_HEAD");
  assert.ok(fs.existsSync(half));
  for (const how of ["all", "one"]) assert.match((await a.merge(how)).error, /^Your repo is in the middle of a merge/);
  assert.ok(fs.existsSync(half));
  git(dir, "commit", "-qm", "both");
  assert.equal((await a.merge("all")).error, undefined);
});

test("merges at the same moment go in one after the other", async () => {
  const dir = repo();
  const all = await Promise.all([1, 2, 3].map(() => make(dir)));
  assert.deepEqual(all.map((a) => a.error), [undefined, undefined, undefined]);
  await Promise.all(all.map((a, i) => a.ask(write(`f${i}.txt`, "x\n"))));
  assert.deepEqual((await Promise.all(all.map((a) => a.merge("all")))).map((g) => g.error), [undefined, undefined, undefined]);
  assert.equal(status(dir), "");
  assert.deepEqual(git(dir, "ls-files").split("\n"), ["a.txt", "f0.txt", "f1.txt", "f2.txt"]);
  await Promise.all(all.map((a, i) => a.ask(write(`g${i}.txt`, "x\n"))));
  assert.deepEqual((await Promise.all(all.map((a) => a.merge()))).map((g) => g.error), [undefined, undefined, undefined]);
  assert.equal(status(dir), "");
});

test("your own folder with the name of a new file is named", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("own", "file\n"));
  fs.mkdirSync(path.join(dir, "own"));
  fs.writeFileSync(path.join(dir, "own", "x"), "mine\n");
  for (const how of ["one", "all"]) assert.match((await a.merge(how)).error, /^own in your repo isn't saved in git/);
  assert.ok(fs.existsSync(path.join(dir, "own", "x")));
});

test("a renamed branch, a moved repo and a new first commit are said in plain words", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("n.txt", "n\n"));
  const every = async () => [await a.look(), await a.seen(), await a.merge("all"), await api("GET", `${a.url}/git`)].map((x) => x.error);
  git(dir, "branch", "-m", "main", "trunk");
  for (const why of await every()) assert.match(why, /^There's no main branch in .*shop anymore/);
  git(dir, "branch", "-m", "trunk", "main");
  git(dir, "branch", "-m", a.branch, "mine");
  for (const why of await every()) assert.match(why, /^There's no mun\/bot\d+ branch in .*shop anymore/);
  git(dir, "branch", "-m", "mine", a.branch);
  git(dir, "commit", "-q", "--amend", "-m", "other words");
  for (const why of (await every()).slice(0, 3)) assert.match(why, /^mun\/bot\d+ and main have no commit in common anymore/);
  if (win) return;
  fs.renameSync(dir, `${dir}-2`);
  for (const why of await every()) assert.match(why, /shop is gone or has a new name/);
  fs.renameSync(`${dir}-2`, dir);
});

test("undo puts back permissions, and Put Back sets them again", { skip: win }, async () => {
  const a = await make(repo({ "run.sh": "#!/bin/sh\n" }));
  await a.does((d) => fs.chmodSync(path.join(d, "run.sh"), 0o755));
  assert.equal((await a.undo("run.sh")).error, undefined);
  assert.equal(fs.statSync(a.at("run.sh")).mode & 0o111, 0);
  const p = await a.look();
  assert.deepEqual([p.files, p.undid.map((u) => u.path)], [[], ["run.sh"]]);
  await api("POST", `${a.url}/undo`, { change: p.undid[0].id });
  assert.deepEqual((await a.look()).files.map((f) => f.path), ["run.sh"]);
});

test("undo of a race puts back permissions too", { skip: win }, async () => {
  const dir = repo({ "run.sh": "#!/bin/sh\n" });
  const two = await Promise.all(["Rae", "Roy"].map((name) => api("POST", "/api/agents", { keyId: key.id, name, model: "claude-test", full: true })));
  mock.queue.by.Rae = [[{ tool: "run_command", input: { command: "chmod +x run.sh", reason: "x" } }], [{ text: "ok" }]];
  mock.queue.by.Roy = [[{ text: "ok" }]];
  const { id } = await api("POST", "/api/races", { job: "go", ids: two.map((a) => a.id), folder: dir });
  await until(async () => (await api("GET", "/api/state")).races.find((r) => r.id === id).lanes.every((l) => l.state === "done" && l.count !== undefined));
  assert.equal((await api("POST", `/api/races/${id}/0/keep`)).status, "kept");
  assert.match(status(dir), /run\.sh/);
  assert.equal((await api("POST", `/api/races/${id}/undo`)).error, undefined);
  assert.equal(status(dir), "");
});

test("undo leaves a file over 10 MB that you changed after you looked", async () => {
  const a = await make(repo());
  await a.does((d) => ["a.bin", "b.bin"].forEach((f) => fs.writeFileSync(path.join(d, f), Buffer.alloc(11e6, 1))));
  const p = await a.look();
  fs.appendFileSync(a.at("a.bin"), "mine");
  assert.match((await a.undo("a.bin", p)).error, /edits that aren't in this list/);
  assert.ok(fs.existsSync(a.at("a.bin")));
  assert.equal((await a.undo("b.bin", p)).error, undefined);
  assert.ok(!fs.existsSync(a.at("b.bin")));
});

test("undo knows a file git keeps in another form, like with LFS", async () => {
  const dir = repo({ "a.txt": "a\n" });
  fs.writeFileSync(path.join(home, "up.cjs"), "process.stdin.on('data', (d) => process.stdout.write(process.argv[2] === 'in' ? 'kept:' + d : String(d).replace('kept:', '')));");
  const run = (how) => `"${process.execPath.replaceAll("\\", "/")}" "${path.join(home, "up.cjs").replaceAll("\\", "/")}" ${how}`;
  git(dir, "config", "filter.up.clean", run("in"));
  git(dir, "config", "filter.up.smudge", run("out"));
  fs.writeFileSync(path.join(dir, ".gitattributes"), "*.up filter=up\n");
  for (const f of ["big.up", "gone.up"]) fs.writeFileSync(path.join(dir, f), "old");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "up");
  assert.equal(git(dir, "cat-file", "blob", "HEAD:big.up"), "kept:old");
  const a = await make(dir);
  assert.equal(a.read("big.up"), "old");
  await a.does((d) => {
    fs.writeFileSync(path.join(d, "big.up"), "new");
    fs.writeFileSync(path.join(d, "more.up"), "more");
    fs.rmSync(path.join(d, "gone.up"));
  });
  const p = await a.look();
  fs.writeFileSync(a.at("big.up"), "mine");
  assert.match((await a.undo("big.up", p)).error, /edits that aren't in this list/);
  fs.writeFileSync(a.at("big.up"), "new");
  for (const f of ["big.up", "gone.up", "more.up"]) assert.equal((await a.undo(f, p)).error, undefined, f);
  assert.deepEqual([a.read("big.up"), a.read("gone.up"), fs.existsSync(a.at("more.up"))], ["old", "old", false]);
  assert.deepEqual((await a.look()).files, []);
});

test("a pointer from LFS and new line ends get a note in place of lines", async () => {
  const at = (x) => `version https://git-lfs.github.com/spec/v1\noid sha256:${x.repeat(64)}\nsize 20\n`;
  const a = await make(repo({ "pic.psd": at("a"), "ends.txt": nums(4), "both.txt": nums(4) }));
  await a.does((d) => {
    fs.writeFileSync(path.join(d, "pic.psd"), at("b"));
    fs.writeFileSync(path.join(d, "ends.txt"), nums(4).replaceAll("\n", "\r\n"));
    fs.writeFileSync(path.join(d, "both.txt"), `${nums(4)}more\n`);
  });
  assert.match((await a.lines("pic.psd")).note, /Git LFS/);
  assert.equal((await a.lines("ends.txt")).note, "Only its line ends changed.");
  assert.equal((await a.lines("both.txt")).lines.at(-1).text, "more");
  assert.equal((await a.undo("ends.txt")).error, undefined);
  assert.equal(a.read("ends.txt"), nums(4));
});

test("a file that became a folder and a folder that became a file go back in order", async () => {
  const a = await make(repo({ todir: "t\n", "sub/file": "s\n" }));
  await a.does((d) => {
    fs.rmSync(path.join(d, "todir"));
    fs.mkdirSync(path.join(d, "todir"));
    fs.writeFileSync(path.join(d, "todir", "a"), "a\n");
    fs.rmSync(path.join(d, "sub"), { recursive: true });
    fs.writeFileSync(path.join(d, "sub"), "s\n");
  });
  assert.match((await a.undo("todir")).error, /^todir is a folder now\. Undo what's in it first/);
  assert.match((await a.undo("sub/file")).error, /^sub is a file now.*Undo sub first/);
  for (const f of ["todir/a", "todir", "sub", "sub/file"]) assert.equal((await a.undo(f)).error, undefined, f);
  assert.deepEqual((await a.look()).files, []);
});

test("a repo the agent made in its folder starts without a tick", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("n.txt", "n\n"), write("inner/i.txt", "i\n"));
  await a.does((d) => {
    const inner = path.join(d, "inner");
    git(inner, "init", "-q", "-b", "main");
    git(inner, "add", "-A");
    git(inner, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "i");
    git(d, "rm", "-rq", "--cached", "inner");
  });
  const p = await a.seen();
  assert.deepEqual(p.files.map((f) => [f.path, f.on]), [["inner", false], ["n.txt", true]]);
  assert.match(p.files[0].why, /a repo of its own/);
});

test("the plain title follows the ticks", async () => {
  const a = await make(repo());
  await a.ask(write("a.txt", "b\n"), write("b.txt", "b\n"), write("c.txt", "c\n"));
  assert.match((await a.seen()).title, /a\.txt and 2 more files/);
  assert.match((await api("POST", `${a.url}/git/words`, { skip: ["b.txt", "c.txt"] })).title, /a\.txt$/);
});

test("a hook that fails after the checkout doesn't keep an agent from its branch", { skip: win }, async () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "hooks", "post-checkout"), "#!/bin/sh\necho git-lfs was not found >&2\nexit 2\n", { mode: 0o755 });
  const a = await make(dir);
  assert.equal(a.error, undefined);
  await a.ask(write("n.txt", "n\n"));
  assert.equal((await a.merge()).error, undefined);
});

test("a conflict is seen before you press Merge when git always prints in color", async (t) => {
  const dir = repo({ "a.txt": nums(3) });
  const old = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = path.join(home, "loud");
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[color]\n\tui = always\n");
  t.after(() => (old === undefined ? delete process.env.GIT_CONFIG_GLOBAL : (process.env.GIT_CONFIG_GLOBAL = old)));
  const a = await make(dir);
  await a.ask(swap("a.txt", "line 2\n", "two\n"));
  fs.writeFileSync(path.join(dir, "a.txt"), nums(3).replace("line 2", "zwei"));
  git(dir, "commit", "-qam", "zwei");
  const g = await until(async () => {
    const got = await api("GET", `${a.url}/git`);
    return !got.checking && got;
  });
  assert.deepEqual([g.landed, g.clash], [undefined, ["a.txt"]]);
});

test("a file with a tab in its name has its numbers", { skip: win }, async () => {
  const a = await make(repo());
  await a.ask(write("a\tb.txt", "1\n2\n"));
  assert.deepEqual((await a.look()).files.map((f) => [f.path, f.plus]), [["a\tb.txt", 2]]);
});

test("an agent whose folder was deleted gets it back from its branch", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("b.txt", "b\n"));
  fs.rmSync(a.folder, { recursive: true });
  assert.match((await a.look()).error, /folder is gone, but mun\/bot\d+ still has its work/);
  await a.ask(write("c.txt", "c\n"));
  assert.deepEqual((await a.look()).files.map((f) => f.path), ["b.txt", "c.txt"]);
  assert.equal(a.read("b.txt"), "b\n");
  assert.ok(a.r.events.some((e) => e.type === "note" && /was gone, so mun made it again/.test(e.text)));
});

test("a repo an agent made in its folder is in the list of what you'd lose", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("b.txt", "b\n"));
  const inner = a.at("inner");
  fs.mkdirSync(inner);
  git(inner, "init", "-q");
  fs.writeFileSync(path.join(inner, "i.txt"), "i\n");
  git(inner, "add", "-A");
  git(inner, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "i");
  await a.ask(write("c.txt", "c\n"));
  assert.deepEqual((await api("GET", `${a.url}/loss`)).lost, ["inner/"]);
});

test("a tag with the same name as a branch doesn't get in the way", async () => {
  const dir = repo();
  git(dir, "tag", "main");
  const a = await make(dir);
  git(dir, "tag", a.branch);
  await a.ask(write("b.txt", "b\n"));
  await api("POST", `${a.url}/git/merge`, {});
  assert.equal(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "b\n");
});

test("a new file outside what a sparse checkout shows still gets on the branch", async () => {
  const dir = repo({ "a.txt": "a\n", "src/b.txt": "b\n" });
  git(dir, "sparse-checkout", "set", "src");
  const a = await make(dir);
  await a.ask(write("docs/c.txt", "c\n"));
  assert.deepEqual((await a.look()).files.map((f) => f.path), ["docs/c.txt"]);
});

test("a file that's a folder on the other side is named the way you know it", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("docs/c.txt", "c\n"));
  fs.writeFileSync(path.join(dir, "docs"), "a file\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "docs");
  assert.deepEqual((await api("GET", `${a.url}/git`)).clash, ["docs"]);
  assert.match((await api("POST", `${a.url}/git/fix`, { how: "merge" })).error, /^docs is a file on one side and a folder on the other/);
});

test("undoing the only part of a new file takes the file away", async () => {
  const dir = repo();
  const a = await make(dir);
  await a.ask(write("b.txt", "b\nc\n"));
  const p = await a.look();
  const { parts } = await api("GET", `${a.url}/branch/${p.id}/0/3`);
  assert.ok((await api("POST", `${a.url}/branch/${p.id}/0/undo`, { part: parts[0].key })).change);
  assert.ok(!fs.existsSync(a.at("b.txt")));
  assert.deepEqual((await a.look()).files, []);
});

test("with no Git on the computer it says to install Git", async (t) => {
  const dir = repo();
  const old = process.env.PATH;
  t.after(() => (process.env.PATH = old));
  process.env.PATH = path.join(home, "nothing");
  const got = await api("POST", "/api/agents", { keyId: key.id, name: "None", model: "claude-test", full: true, repo: dir });
  assert.match(got.error, /^Git isn't on this/);
});

test("what an agent writes in a submodule is named, because no branch has it", async () => {
  const lib = repo({ "lib.js": "1\n" }, { name: "lib" });
  const dir = repo();
  git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "vendor/lib");
  git(dir, "commit", "-qm", "add lib");
  const a = await make(dir);
  await a.ask(write("vendor/lib/new.js", "n\n"));
  assert.deepEqual((await api("GET", `${a.url}/git`)).apart, ["vendor/lib/new.js"]);
  assert.deepEqual((await api("GET", `${a.url}/loss`)).lost, ["vendor/lib/new.js"]);
  fs.rmSync(a.at("vendor/lib/new.js"));
  git(a.folder, "-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init");
  assert.deepEqual((await api("GET", `${a.url}/git`)).apart, []);
  await a.ask(swap("vendor/lib/lib.js", "1", "2"));
  assert.deepEqual((await api("GET", `${a.url}/git`)).apart, ["vendor/lib/lib.js"]);
  const sub = a.at("vendor/lib");
  git(sub, "config", "filter.x.clean", `"${process.execPath.replaceAll("\\", "/")}" -e "require('fs').writeFileSync('ran','')"`);
  fs.writeFileSync(path.join(sub, ".gitattributes"), "* filter=x\n");
  await api("GET", `${a.url}/git`);
  await api("GET", `${a.url}/loss`);
  assert.ok(!fs.existsSync(path.join(sub, "ran")), "a command from the submodule's settings ran");
});

test("Merge pressed twice on the conflict page is one merge, and Drop It can't cut in", async () => {
  for (const other of ["keep", "drop"]) {
    const dir = repo({ "a.txt": nums(20) });
    const a = await make(dir);
    await a.ask(swap("a.txt", "line 3\n", "bot\n"));
    fs.writeFileSync(path.join(dir, "a.txt"), nums(20).replace("line 3\n", "main\n"));
    git(dir, "commit", "-qam", "main");
    const { id } = await api("POST", `${a.url}/git/fix`, { how: "merge" });
    const now = async () => (await api("GET", `/api/merges/${id}`)).merge;
    await until(async () => (await now()).status === "open");
    await api("POST", `/api/merges/${id}/pick`, { file: "a.txt", n: 1, pick: "mine" });
    const [first, second] = await Promise.all(["keep", other].map((act) => api("POST", `/api/merges/${id}/${act}`)));
    assert.ok(second.error);
    assert.equal(first.status, "done");
    const m = await now();
    assert.deepEqual([m.status, m.merged, m.why], ["done", true, ""]);
    assert.match(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), /^bot$/m);
  }
});

test("undoing a merge a second time says there's none left", async () => {
  const a = await make(repo());
  await a.ask(write("b.txt", "b\n"));
  await api("POST", `${a.url}/git/merge`, {});
  assert.ok(!(await api("POST", `${a.url}/git/unmerge`, {})).error);
  assert.match((await api("POST", `${a.url}/git/unmerge`, {})).error, /^There's no merge of mun\/bot\d+ left to undo/);
});
