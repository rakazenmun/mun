import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-git-edges-")));
process.env.MUN_HOME = path.join(top, ".mun");
const git = await import("../src/git.js");
const { copy } = await import("../src/copies.js");
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const put = (dir, file, text) => (fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), text));
const win = process.platform === "win32";
let n = 0;

function repo() {
  const dir = path.join(top, `repo${++n}`);
  fs.mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "core.autocrlf", "false");
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) sh(dir, "config", k, v);
  put(dir, "a.txt", "one\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "first");
  return dir;
}

async function agent(name, dir, id = `g${++n}`) {
  const { dir: folder, ...rest } = await git.setup({ id, name }, dir);
  return { id, name, folder, git: rest };
}

const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check());
};

test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("a branch with the name of a folder still shows what it changed", async () => {
  const dir = repo();
  sh(dir, "checkout", "-q", "-b", "docs");
  put(dir, "docs/b.txt", "two\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "second");
  assert.deepEqual(await git.touched({ repo: dir, base: "main", branch: "docs" }), ["docs/b.txt"]);
});

test("an agent's branch counts what isn't saved on it yet", async () => {
  const a = await agent("Count", repo());
  assert.equal(await git.loose(a), 0);
  put(a.folder, "a.txt", "two\n");
  put(a.folder, "new/b.txt", "b\n");
  assert.equal(await git.loose(a), 2);
  assert.equal(await git.commit(a, "both"), true);
  assert.equal(await git.loose(a), 0);
  assert.equal(await git.commit(a, "nothing"), false);
});

test("deleting an agent keeps its folder when git can't save its last work", async () => {
  const a = await agent("Stuck", repo());
  put(a.folder, "a.txt", "an hour of work\n");
  const lock = path.join(sh(a.folder, "rev-parse", "--git-dir"), "index.lock");
  fs.mkdirSync(lock);
  git.drop(a);
  await agent("After", a.git.repo);
  assert.equal(fs.readFileSync(path.join(a.folder, "a.txt"), "utf8"), "an hour of work\n");
  fs.rmdirSync(lock);
  git.drop(a);
  await until(() => !fs.existsSync(a.folder));
  assert.equal(sh(a.git.repo, "show", "mun/stuck:a.txt"), "an hour of work");
});

test("a new agent with an old name picks its branch up, and never one that's in use", async () => {
  const dir = repo();
  const one = await agent("Coder", dir);
  put(one.folder, "a.txt", "from before\n");
  await git.commit(one, "work");
  sh(dir, "branch", "mun/coder-2");
  const two = await agent("Coder", dir);
  assert.equal(two.git.branch, "mun/coder-3");
  assert.equal(fs.readFileSync(path.join(two.folder, "a.txt"), "utf8"), "one\n");
  git.drop(one);
  await until(() => !fs.existsSync(one.folder));
  const again = await agent("Coder", dir);
  assert.equal(again.git.branch, "mun/coder");
  assert.equal(fs.readFileSync(path.join(again.folder, "a.txt"), "utf8"), "from before\n");
});

test("a merge leaves your own unsaved work and other branches alone", async () => {
  const dir = repo();
  const a = await agent("Merger", dir);
  put(a.folder, "b.txt", "b\n");
  put(a.folder, "a.txt", "theirs\n");
  await git.commit(a, "add b");
  put(dir, "a.txt", "mine\n");
  await assert.rejects(git.merge(a), /a\.txt in your repo has changes that aren't committed/);
  sh(dir, "add", "a.txt");
  await assert.rejects(git.merge(a), /main has changes that aren't committed/);
  sh(dir, "reset", "-q");
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "mine\n");
  sh(dir, "checkout", "-q", "--", "a.txt");
  sh(dir, "checkout", "-q", "-b", "other");
  await assert.rejects(git.merge(a), /Your repo is on other, not main/);
  assert.ok(!fs.existsSync(path.join(dir, "b.txt")));
  sh(dir, "checkout", "-q", "main");
  put(dir, "untracked.txt", "x");
  assert.equal((await git.merge(a)).ahead, 0);
  assert.equal(fs.readFileSync(path.join(dir, "b.txt"), "utf8"), "b\n");
});

test("mun won't run git where the agent swapped its .git file", async () => {
  const a = await agent("Swap", repo());
  const dot = path.join(a.folder, ".git");
  const real = fs.readFileSync(dot, "utf8");
  const evil = path.join(top, "evil");
  fs.mkdirSync(evil);
  sh(evil, "init", "-q");
  for (const text of [`gitdir: ${path.join(evil, ".git")}\n`, "gitdir: /nowhere\n", "nothing"]) {
    fs.rmSync(dot);
    fs.writeFileSync(dot, text);
    await assert.rejects(git.loose(a), /\.git file was changed/, text);
    await assert.rejects(git.commit(a, "x"), /\.git file was changed/, text);
  }
  fs.rmSync(dot);
  await assert.rejects(git.loose(a), /\.git file was changed/);
  fs.mkdirSync(dot);
  await assert.rejects(git.loose(a), /\.git file was changed/);
  fs.rmdirSync(dot);
  fs.writeFileSync(dot, real);
  assert.equal(await git.loose(a), 0);
});

test("a race copy has no way back to your repo, and shows only the agent's own changes", async () => {
  const dir = repo();
  sh(dir, "remote", "add", "origin", "https://example.com/x.git");
  const to = path.join(top, `copy${++n}`);
  await copy(dir, to);
  assert.equal(await git.fork(dir, to), path.join(to, ".git"));
  await git.index(to);
  assert.equal(sh(to, "status", "--porcelain"), "");
  assert.equal(sh(to, "remote"), "");
  put(to, "a.txt", "two\n");
  assert.equal(sh(to, "status", "--porcelain"), "M a.txt");
  const lent = path.join(top, `lent${++n}`);
  sh(top, "clone", "-q", "--shared", dir, lent);
  const out = path.join(top, `copy${++n}`);
  assert.equal(await git.fork(lent, out), false);
  assert.ok(!fs.existsSync(path.join(out, ".git")));
});

test("a race copy of a repo with no commits is a plain folder", async () => {
  const dir = path.join(top, `bare${++n}`);
  fs.mkdirSync(dir);
  sh(dir, "init", "-q");
  const to = path.join(top, `copy${++n}`);
  assert.equal(await git.fork(dir, to), false);
  assert.ok(!fs.existsSync(path.join(to, ".git")));
});

test("a file you can only read copies with its lock and its time", { skip: process.platform === "win32" }, async () => {
  const from = path.join(top, `from${++n}`);
  const to = path.join(top, `to${++n}`);
  put(from, "locked.sh", "x");
  fs.utimesSync(path.join(from, "locked.sh"), 1e9, 1e9);
  fs.chmodSync(path.join(from, "locked.sh"), 0o555);
  await copy(from, to);
  const stat = fs.statSync(path.join(to, "locked.sh"));
  assert.deepEqual([stat.mode & 0o777, stat.mtimeMs], [0o555, 1e12]);
});

test("a repo an agent made in its folder can't run its own filters when mun saves the branch", async () => {
  const a = await agent("Nest", repo());
  const sub = path.join(a.folder, "sub");
  const ran = path.join(top, "ran.txt");
  put(sub, "x.txt", "one\n");
  put(sub, ".gitattributes", "*.txt filter=z\n");
  sh(sub, "init", "-q");
  const save = (text) => (sh(sub, "add", "-A"), sh(sub, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", text));
  save("first");
  assert.equal(await git.commit(a, "one"), true);
  sh(sub, "config", "filter.z.clean", `echo ran >> "${ran.replaceAll("\\", "/")}"; cat`);
  put(sub, "x.txt", "two\n");
  fs.utimesSync(path.join(sub, "x.txt"), 1, 1);
  put(a.folder, "a.txt", "two\n");
  await git.loose(a);
  await git.made(a.folder);
  assert.equal(await git.commit(a, "two"), true);
  await git.merge(a);
  assert.ok(!fs.existsSync(ran));
  sh(sub, "config", "--unset", "filter.z.clean");
  save("second");
  assert.equal(await git.loose(a), 1);
  assert.equal(await git.commit(a, "three"), true);
  assert.equal(sh(a.folder, "rev-parse", "HEAD:sub"), sh(sub, "rev-parse", "HEAD"));
  fs.rmSync(sub, { recursive: true, force: true });
  assert.equal(await git.commit(a, "gone"), true);
  assert.equal(sh(a.folder, "ls-files"), "a.txt");
});

test("an edit of the same length right after a commit is saved too", async () => {
  const a = await agent("Quick", repo());
  for (let i = 0; i < 20; i++) {
    const text = ["two", "six", "ten"][i % 3];
    put(a.folder, "a.txt", `${text}\n`);
    assert.equal(await git.commit(a, `turn ${i}`), true, `turn ${i}`);
    assert.equal(sh(a.folder, "show", "HEAD:a.txt"), text);
  }
});

const lockIn = (dir, name = "index.lock") => path.join(sh(dir, "rev-parse", "--absolute-git-dir"), name);
const old = (file) => (fs.writeFileSync(file, ""), fs.utimesSync(file, 1, 1));

test("a lock left by a git that was killed doesn't keep new work off the branch", async () => {
  const a = await agent("Lock", repo());
  put(a.folder, "a.txt", "two\n");
  old(lockIn(a.folder));
  assert.equal(await git.commit(a, "two"), true);
  put(a.folder, "a.txt", "three\n");
  old(path.join(a.git.repo, ".git", "refs", "heads", "mun", "lock.lock"));
  assert.equal(await git.commit(a, "three"), true);
  assert.equal(sh(a.git.repo, "show", "mun/lock:a.txt"), "three");
});

test("a lock in your own repo is left alone, and mun says which one it is", async () => {
  const a = await agent("Busy", repo());
  put(a.folder, "a.txt", "two\n");
  const lock = lockIn(a.git.repo);
  old(lock);
  await assert.rejects(git.merge(a), (err) => /^Git is busy in .+ delete .+index\.lock and merge again\.$/.test(err.message));
  assert.ok(fs.existsSync(lock));
  fs.rmSync(lock);
  await git.merge(a);
  assert.equal(sh(a.git.repo, "show", "main:a.txt"), "two");
});

test("a merge takes the newest changes, or says why it can't and merges nothing", async () => {
  const a = await agent("Newest", repo());
  put(a.folder, "a.txt", "two\n");
  await git.commit(a, "two");
  put(a.folder, "b.txt", "new\n");
  const lock = lockIn(a.folder);
  fs.mkdirSync(lock);
  await assert.rejects(git.merge(a), /couldn't put Newest's newest changes on mun\/newest, so nothing was merged/);
  assert.equal(sh(a.git.repo, "show", "main:a.txt"), "one");
  fs.rmdirSync(lock);
  await git.merge(a);
  assert.equal(sh(a.git.repo, "show", "main:b.txt"), "new");
});

const half = async (name) => {
  const a = await agent(name, repo());
  put(a.folder, "a.txt", "two\n");
  put(a.folder, "new.txt", "new\n");
  await git.commit(a, "two");
  const { repo: dir, base, branch } = a.git;
  fs.writeFileSync(path.join(process.env.MUN_HOME, "merging.json"), JSON.stringify([{ repo: dir, base, branch, head: sh(dir, "rev-parse", "HEAD"), at: 1 }]));
  return { a, dir };
};

for (const [how, cut] of [
  ["before git wrote anything down", (dir) => (put(dir, "a.txt", "two\n"), put(dir, "new.txt", "new\n"), old(lockIn(dir)))],
  ["right before the commit", (dir) => sh(dir, "merge", "--no-ff", "--no-commit", "-q", "mun/half")],
]) {
  test(`a merge that was cut off ${how} is put back when mun opens`, async () => {
    const { a, dir } = await half("Half");
    put(dir, "notes.txt", "mine\n");
    cut(dir);
    const said = [];
    await git.mend((t) => said.push(t));
    assert.deepEqual(said, []);
    assert.equal(sh(dir, "status", "--porcelain"), "?? notes.txt");
    assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n");
    sh(dir, "merge", "-q", "--no-edit", a.git.branch);
  });
}

test("your own loose changes stay when a merge that was cut off is put back", async () => {
  const { dir } = await half("Loose");
  put(dir, "mine.txt", "one\n");
  sh(dir, "add", "mine.txt");
  sh(dir, "commit", "-qm", "mine");
  const file = path.join(process.env.MUN_HOME, "merging.json");
  const [x] = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify([{ ...x, head: sh(dir, "rev-parse", "HEAD"), loose: ["mine.txt"] }]));
  put(dir, "mine.txt", "not saved yet\n");
  put(dir, "a.txt", "two\n");
  put(dir, "new.txt", "new\n");
  const said = [];
  await git.mend((t) => said.push(t));
  assert.deepEqual(said, []);
  assert.equal(sh(dir, "status", "--porcelain"), "M mine.txt");
  assert.equal(fs.readFileSync(path.join(dir, "mine.txt"), "utf8"), "not saved yet\n");
});

const real = win ? "" : execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

test("a one commit merge that mun was killed in is put back when mun opens", { skip: win }, async () => {
  const a = await agent("Killed", repo());
  put(a.folder, "a.txt", "two\n");
  put(a.folder, "new.txt", "new\n");
  await git.commit(a, "two");
  const { repo: dir } = a.git;
  put(dir, "mine.txt", "one\n");
  sh(dir, "add", "mine.txt");
  sh(dir, "commit", "-qm", "mine");
  put(dir, "mine.txt", "not saved yet\n");
  const bin = fs.mkdtempSync(path.join(top, "cut-"));
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh
case "$*" in *--ff-only*)
  for to; do :; done
  for f in a.txt new.txt; do "${real}" -C "${dir}" show "$to:$f" > "${dir}/$f"; done
  kill -9 $PPID; exit 1;;
esac
exec "${real}" "$@"
`, { mode: 0o755 });
  const code = `const { land } = await import(${JSON.stringify(new URL("../src/land.js", import.meta.url).href)}); await land(${JSON.stringify(a)}, { how: "one", title: "feat: two" });`;
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
  assert.equal(out.signal, "SIGKILL", out.stderr);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "two\n");
  const said = [];
  await git.mend((t) => said.push(t));
  assert.deepEqual(said, []);
  assert.equal(sh(dir, "status", "--porcelain"), "M mine.txt");
  assert.equal(fs.readFileSync(path.join(dir, "mine.txt"), "utf8"), "not saved yet\n");
});

test("a file you changed after a merge was cut off is left for you to look at", async () => {
  const { dir } = await half("Yours");
  put(dir, "a.txt", "yours\n");
  const said = [];
  await git.mend((t) => said.push(t));
  assert.equal(said.length, 1);
  assert.match(said[0], /^mun closed while it merged mun\/yours into main\. Look at git status in .+ before you go on\.$/);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "yours\n");
});

test("the last changes of an agent you deleted right before a crash get on its branch", async () => {
  const a = await agent("Stray", repo());
  put(a.folder, "a.txt", "last\n");
  await git.mend(() => {});
  assert.equal(sh(a.git.repo, "show", "mun/stray:a.txt"), "last");
  assert.ok(!fs.existsSync(a.folder));
});

test("a repo an agent cloned with --filter works, and git fetches nothing for it", async () => {
  const from = repo();
  for (const text of ["two\n", "three\n"]) (put(from, "a.txt", text), sh(from, "commit", "-qam", text));
  sh(from, "config", "uploadpack.allowFilter", "true");
  const dir = path.join(process.env.MUN_HOME, "sandboxes", "part");
  execFileSync("git", ["clone", "-q", "--filter=blob:none", pathToFileURL(from).href, dir]);
  for (const [k, v] of [["user.name", "Me"], ["user.email", "me@x"]]) sh(dir, "config", k, v);
  assert.match(sh(dir, "config", "--list"), /promisor=true/);
  const a = await agent("Part", dir);
  put(a.folder, "a.txt", "mine\n");
  assert.equal(await git.commit(a, "mine"), true);
  await git.merge(a);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8").trim(), "mine");
  const missing = () => execFileSync("git", ["-C", dir, "rev-list", "--objects", "--all", "--missing=print"], { encoding: "utf8" }).split("\n").filter((l) => l.startsWith("?")).length;
  assert.equal(missing(), 2);
});
