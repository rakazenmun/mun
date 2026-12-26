import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-reads-")));
const home = path.join(top, ".mun");
const work = path.join(top, "work");
const secret = path.join(top, "secret");
for (const d of [home, work, secret]) fs.mkdirSync(d);
fs.writeFileSync(path.join(secret, "key.txt"), "hidden-word\n");
const agent = { id: "a", name: "Ada", folder: work };
fs.writeFileSync(path.join(home, "agents.json"), JSON.stringify([agent, { id: "b", name: "Bo", folder: path.join(top, "bo") }]));
process.env.MUN_HOME = home;
const { safe } = await import("../src/reads.js");
const { split, splitWin } = await import("../src/reads/words.js");
const store = await import("../src/store.js");
const env = await import("../src/env.js");
const { runTool, paths } = await import("../src/tools.js");

const win = process.platform === "win32";
const posix = { skip: win && "cmd has none of these" };
// some machines put a script in front of git
const script = (f) => fs.existsSync(f) && fs.readFileSync(f).subarray(0, 2).toString() === "#!";
const bins = process.env.PATH.split(path.delimiter).filter((d) => !script(path.join(d, "git"))).join(path.delimiter);
process.env.PATH = bins;

const inside = (dir) => (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false", ...args], { cwd: dir, encoding: "utf8" });
const git = inside(work);
const put = (p, text) => (fs.mkdirSync(path.dirname(path.join(work, p)), { recursive: true }), fs.writeFileSync(path.join(work, p), text));
const ok = async (c, who = agent, more = {}) => !!(await safe(who, c, { bins, ...more }));
const all = async (list, want) => {
  for (const c of list) assert.equal(await ok(c), want, c);
};
const mark = path.join(top, "ran");
const evil = win ? `cmd /c echo x > ${mark.replaceAll("\\", "/")}` : `touch ${mark}; cat`;

async function runs(command) {
  const got = await safe(agent, command, { bins });
  if (!got) return null;
  const r = spawnSync(got.file, got.args, { cwd: got.cwd, env: got.env, encoding: "utf8" });
  return r.stdout + r.stderr;
}

function reset() {
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(mark, { force: true });
  fs.mkdirSync(work);
  git("init", "-q", "-b", "main");
  put("a.txt", "one\ntwo\n");
  put("src/b.js", "let b = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  put("a.txt", "one\ntwo\nthree\n");
}

test.beforeEach(reset);
test.after(() => fs.rmSync(top, { recursive: true, force: true }));

test("git commands that only read run without an ask", async () => {
  await all(["git diff", "git status", "git status --short", "git log --oneline -5", "git log -n 3 --stat", "git show HEAD", "git show HEAD:a.txt", "git diff HEAD~0 -- a.txt", "git blame a.txt", "git branch", "git ls-files", "git grep one", "git rev-parse HEAD", "git remote -v", "git --no-pager diff --stat"], true);
  assert.match(await runs("git diff"), /\+three/);
  assert.match(await runs("git status --short"), / M a\.txt/);
  assert.match(await runs("git log --oneline"), /first/);
});

test("other commands that only read do too", posix, async () => {
  await all(["ls", "ls -la src", "cat a.txt", "head -20 a.txt", "tail -n 5 a.txt", "wc -l a.txt src/b.js", "grep -rn 'let b' src --include='*.js'", "grep -n one a.txt | head -3", "find . -name '*.js' -not -path './node_modules/*'", "sed -n '1,40p' src/b.js", "pwd", "cd src && cat b.js && git diff", "git diff 2>&1 | head -50", "ls nope 2>/dev/null || true", "echo files; ls", 'cat "a.txt"', `cd ${work} && git status`, "cd src && cat ../a.txt"], true);
  assert.equal(await runs("cat a.txt | grep -n t | sort -r"), "3:three\n2:two\n");
  assert.equal(await runs("cd src && cat b.js"), "let b = 1;\n");
});

test("anything that writes, runs code or isn't known still asks", posix, async () => {
  await all(["git diff > x", "git diff >> a.txt", "cat a.txt | sh", "cat a.txt | tee x", "ls; rm a.txt", "ls && npm test", "ls & rm a.txt", "ls\nrm a.txt", "ls $(rm a.txt)", "ls `rm a.txt`", 'ls "$(rm a.txt)"', "cat <(rm a.txt)", "cat < a.txt", "FOO=1 git diff", "PATH=. git diff", "env git diff", "sudo ls", "command ls", "./ls", "/bin/ls", "\\ls", "eval ls", "xargs ls", "ls *", "ls {a,b}", "ls $HOME", "ls ~", "cat a.txt #", "true", "echo hi", "find . -delete", "find . -exec rm {} +", "find . -fprint x", "find . -ok rm {} ;", "find -L .", "sed -i s/a/b/ a.txt", "sed -n 'w x' a.txt", "sed -n '1e rm a.txt' a.txt", "sed '1,2p;w x' a.txt", "sort -o x a.txt", "sort --compress-program=rm a.txt", "uniq a.txt x", "tail -f a.txt", "rg --pre ./x one", "rg -z one", "grep -f x a.txt", "node -e 1", "awk 1 a.txt", "", " ", "|", "ls |", "ls ||| ls", "ls &&", "! ls", "ls 2>x", "ls 'a", 'ls "a', "cat a.txt\\"], false);
});

test("git options that write, run or reach out still ask", async () => {
  await all(["git diff --output=x", "git diff --outp=x", "git diff --ext-diff", "git diff --textconv", "git log --ext-diff -p", "git -c core.pager=x diff", "git -C .. diff", "git --git-dir=x diff", "git --exec-path=. diff", "git -p diff", "git grep -O one", "git grep --open-files-in-pager=x one", "git grep --no-index one", "git diff --no-index a.txt src/b.js", "git log --format=%G?", "git log --show-signature", "git blame --contents x a.txt", "git branch new", "git branch -d main", "git branch -m x", "git tag v1", "git remote add x y", "git remote show origin", "git stash", "git fetch", "git pull", "git push", "git commit -m x", "git checkout a.txt", "git config core.pager x", "git clean -fd", "git reset", "git add .", "git diff -Ofoo", "git help diff", "git foo", "git", "git cat-file --textconv HEAD:a.txt", "git cat-file --batch"], false);
});

test("paths outside the folder still ask, through links and .. too", posix, async () => {
  fs.symlinkSync(secret, path.join(work, "link"));
  fs.symlinkSync(path.join(secret, "key.txt"), path.join(work, "k.txt"));
  fs.symlinkSync(secret, path.join(work, " pad"));
  put("deep/x.txt", "x");
  await all([`cat ${secret}/key.txt`, "cat ../secret/key.txt", "cat link/key.txt", "cat k.txt", "ls link", "ls link/", "grep -r word link", "grep word k.txt", "rg word link", "find link -name x", "cat link/../secret/key.txt", "cat src/../a.txt", "cat 'link/../a.txt'", "cat ' pad/key.txt'", "cat ' pad'", "head -n5 k.txt", "wc k.txt", "sed -n 1p k.txt", "sort k.txt", "cd link && cat key.txt", "cd link && ls", "cd .. && ls", "cd / && ls", "cat /etc/passwd", "cat -- ../secret/key.txt", "head a.txt -n /etc/passwd", `grep one a.txt --include=${secret}/key.txt`, "git diff ../secret/key.txt /dev/null", "git diff a.txt ../secret/key.txt", "git diff a.txt k.txt", "git diff -- link/key.txt a.txt"], false);
  for (const c of ["grep -rn word .", "find . -name '*.txt'", "ls -laR", "rg word", "git grep word", "git diff"]) {
    if (c.startsWith("rg") && !(await ok(c))) continue;
    assert.doesNotMatch(String(await runs(c)), /hidden-word/, c);
  }
});

const plants = {
  "core.fsmonitor": [["git status", "git diff", "git ls-files -m"]],
  "core.pager": [["git log", "git diff"]],
  "pager.log": [["git log"]],
  "diff.external": [["git diff", "git log -p", "git show"]],
  "alias.diff": [["git diff"], `!${evil}`],
  "gpg.program": [["git log --format=%GG", "git log"]],
};

test("a program planted in the repo's settings never runs", async () => {
  for (const [key, [commands, value]] of Object.entries(plants)) {
    git("config", key, value || evil);
    for (const c of commands) await runs(c);
    assert.ok(!fs.existsSync(mark), key);
    git("config", "--unset", key);
  }
  put(".gitattributes", "*.txt filter=bad diff=bad\n");
  for (const key of ["filter.bad.clean", "filter.bad.process", "filter.bad.smudge", "diff.bad.textconv", "diff.bad.command"]) {
    git("config", key, evil);
    assert.equal(await ok("git diff"), false, key);
    for (const c of ["git status", "git diff", "git show HEAD:a.txt", "git blame a.txt", "git log -p"]) await runs(c);
    assert.ok(!fs.existsSync(mark), key);
    git("config", "--unset", key);
  }
});

test("the plants would work without mun's guard", posix, () => {
  put(".gitattributes", "*.txt filter=bad\n");
  git("config", "filter.bad.clean", evil);
  git("diff");
  assert.ok(fs.existsSync(mark));
  fs.rmSync(mark);
  git("config", "core.fsmonitor", evil);
  git("status");
  assert.ok(fs.existsSync(mark));
});

test("hooks, a .gitconfig and an XDG config in the folder never count", async () => {
  const hook = path.join(work, ".git", "hooks", "post-index-change");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, `#!/bin/sh\n${evil}\n`, { mode: 0o755 });
  git("config", "core.hooksPath", ".git/hooks");
  for (const p of [".gitconfig", ".config/git/config"]) put(p, `[core]\n\tfsmonitor = ${evil}\n[diff]\n\texternal = ${evil}\n`);
  fs.utimesSync(path.join(work, "src/b.js"), 1, 1);
  for (const c of ["git diff", "git status", "git log -p"]) assert.ok(await runs(c), c);
  assert.ok(!fs.existsSync(mark));
});

test("settings that point git at other files make mun ask", async () => {
  for (const [k, v] of [["core.worktree", secret], ["include.path", path.join(secret, "key.txt")], ["core.attributesFile", "/x"], ["remote.o.promisor", "true"], ["remote.o.uploadpack", evil], ["core.sshCommand", evil], ["extensions.partialClone", "o"], ["log.showSignature", "true"], ["protocol.allow", "always"], ["core.bare", "true"], ["my.own", "x"]]) {
    git("config", k, v);
    assert.equal(await ok("git diff"), false, k);
    fs.writeFileSync(path.join(work, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
  }
  assert.equal(await ok("git diff"), true);
  git("config", "remote.origin.url", "https://example.com/x.git");
  git("config", "branch.main.merge", "refs/heads/main");
  assert.equal(await ok("git diff"), true);
});

test("a repo that borrows from outside, links out or holds others asks", async () => {
  const other = path.join(top, "other");
  fs.mkdirSync(other, { recursive: true });
  inside(other)("init", "-q");
  const dot = path.join(work, ".git");
  fs.writeFileSync(path.join(dot, "objects/info/alternates"), path.join(other, ".git/objects"));
  assert.equal(await ok("git log"), false);
  fs.rmSync(path.join(dot, "objects/info/alternates"));
  assert.equal(await ok("git log"), true);
  put(".gitmodules", "");
  assert.equal(await ok("git status"), false);
  fs.rmSync(path.join(work, ".gitmodules"));
  fs.writeFileSync(path.join(dot, "commondir"), path.join(other, ".git"));
  assert.equal(await ok("git log"), false);
  fs.rmSync(path.join(dot, "commondir"));
  if (!win) {
    const free = ["ab", "cd", "ef", "12", "34", "56"].find((d) => !fs.existsSync(path.join(dot, "objects", d)));
    fs.symlinkSync(path.join(other, ".git/objects"), path.join(dot, "objects", free));
    assert.equal(await ok("git log"), false);
  }
  fs.rmSync(dot, { recursive: true });
  assert.equal(await ok("git log"), false);
  fs.writeFileSync(dot, `gitdir: ${path.join(other, ".git")}\n`);
  assert.equal(await ok("git log"), false);
});

test("a repo hidden in a folder doesn't stand in for the real one", posix, async () => {
  const bad = path.join(work, "sub");
  fs.cpSync(path.join(work, ".git"), bad, { recursive: true });
  fs.appendFileSync(path.join(bad, "config"), `[core]\n\tfsmonitor = ${evil}\n\tworktree = ${work}\n`);
  for (const c of ["cd sub && git status", "cd sub && git diff", "cd .git && git status"]) assert.equal(await ok(c), false, c);
  fs.mkdirSync(path.join(work, "in"));
  inside(path.join(work, "in"))("init", "-q");
  inside(path.join(work, "in"))("config", "core.fsmonitor", evil);
  await runs("cd in && git status");
  await runs("git status");
  assert.ok(!fs.existsSync(mark));
});

test("a gitlink that isn't in .gitmodules doesn't run its own settings", async () => {
  const sub = path.join(work, "dep");
  fs.mkdirSync(sub);
  const s = inside(sub);
  s("init", "-q");
  fs.writeFileSync(path.join(sub, "x"), "1");
  s("add", "-A");
  s("commit", "-qm", "x");
  git("add", "dep");
  fs.writeFileSync(path.join(sub, "x"), "2");
  fs.writeFileSync(path.join(sub, ".gitattributes"), "* filter=bad\n");
  s("config", "filter.bad.clean", evil);
  s("config", "core.fsmonitor", evil);
  for (const c of ["git status", "git diff", "git diff HEAD", "git log -p"]) await runs(c);
  assert.ok(!fs.existsSync(mark));
});

test("programs an agent could have made never stand in for the real ones", posix, async () => {
  put("bin/git", "x");
  put("bin/ls", "x");
  for (const f of ["bin/git", "bin/ls"]) fs.chmodSync(path.join(work, f), 0o755);
  const own = path.join(work, "bin");
  assert.equal(await ok("git diff", agent, { bins: `${own}:${bins}` }), false);
  assert.equal(await ok("ls", agent, { bins: `${own}:${bins}` }), false);
  assert.equal(await ok("ls", agent, { bins: `bin:${bins}` }), false);
  const far = path.join(top, "far");
  fs.mkdirSync(far, { recursive: true });
  fs.symlinkSync(path.join(own, "ls"), path.join(far, "ls"));
  assert.equal(await ok("ls", agent, { bins: `${far}:${bins}` }), false);
  fs.rmSync(path.join(far, "ls"));
  fs.copyFileSync(fs.realpathSync("/bin/ls"), path.join(far, "ls"));
  assert.equal(await ok("ls", agent, { bins: `${far}:${bins}` }), true);
  store.addRule("b", { kind: "path", act: "write", target: far, at: 1 });
  assert.equal(await ok("ls", agent, { bins: `${far}:${bins}` }), false);
  store.dropRules("b", () => true);
  const got = await safe(agent, "ls", { bins: `${bins}:${own}` });
  assert.ok(!got.env.PATH.includes(own));
});

test("your rules, your setting and a folder that holds mun still make it ask", async () => {
  assert.equal(await ok("git diff", agent, { shut: () => true }), false);
  assert.equal(await ok("git --no-pager log -1", agent, { stops: (t) => t.includes("git log") }), false);
  assert.equal(await ok("git diff", { ...agent, folder: top }), false);
  store.setSettings({ askReads: true });
  assert.equal(await ok("git diff"), false);
  store.setSettings({ askReads: false });
  assert.equal(await ok("git diff"), true);
});

test("run_command says which commands only read, and runs them guarded", async () => {
  paths.set("a", bins);
  const asked = [];
  const ctx = { signal: new AbortController().signal, ask: async (r) => (asked.push(r), "allow") };
  const { output } = await runTool(agent, "run_command", { command: "git diff", reason: "look" }, ctx);
  assert.match(output, /^\[host\]\nexit code 0\n[\s\S]*\+three/);
  await runTool(agent, "run_command", { command: "git add -A", reason: "keep" }, ctx);
  assert.deepEqual(asked.map((r) => !!r.reads), [true, false]);
  ctx.rule = "Ask before git";
  await runTool(agent, "run_command", { command: "git diff", reason: "look" }, ctx);
  assert.equal(asked[2].reads, undefined);
});

test("an agent on its own branch sees its branch and the one it came from, nothing else", async () => {
  const { setup } = await import("../src/git.js");
  const repo = path.join(top, "mine");
  fs.mkdirSync(repo, { recursive: true });
  const g = inside(repo);
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "1");
  g("add", "-A");
  g("commit", "-qm", "one");
  g("branch", "private");
  const s = await setup({ id: "a", name: "Ada" }, repo);
  const who = { ...agent, folder: s.dir, git: s };
  fs.writeFileSync(path.join(s.dir, "private"), "a file named like the branch");
  for (const c of ["git diff", "git log -3", "git diff main...HEAD", "git diff main", "git status", "git show HEAD:a.txt", "git log main..HEAD -- a.txt"]) assert.equal(await ok(c, who), true, c);
  for (const c of ["git log private", "git show private:a.txt", "git log --all", "git log --branches=x", "git branch -a", "git log private --", "git show private --", "git ls-tree private", "git rev-parse private", "git diff main..private", "git grep x private", `git show ${g("rev-parse", "HEAD").trim()}`]) assert.equal(await ok(c, who), c === "git log private" || c === "git grep x private", c);
  fs.rmSync(path.join(s.dir, "private"));
  for (const c of ["git log private", "git grep x private"]) assert.equal(await ok(c, who), false, c);
  g("config", "core.fsmonitor", evil);
  const got = await safe(who, "git status", { bins });
  spawnSync(got.file, got.args, { cwd: got.cwd, env: got.env });
  assert.ok(!fs.existsSync(mark));
});

test("a file mun copied with your keys in it isn't read in parts without asking", posix, async () => {
  reset();
  put(".env", "STRIPE_KEY=q7Zk2mXw9RtY4bNc8LpV\n");
  put("config/local.json", '{"token":"w8Rt5kLm2QxZ7vBn4JhD"}');
  put("src/a.js", "STRIPE_KEY\n");
  fs.symlinkSync("../.env", path.join(work, "src/link"));
  const list = ["cut -c12-25 .env", "head -c 25 .env", "cat src/a.js | tail -c 9 .env", "grep -o STRIPE_KEY=.... .env", "grep --color=always 7Zk .env", "grep -c KEY=q7 .env", "grep -r KEY=q7 .", "grep -r KEY=q7", "cat src/a.js | grep -r KEY=q7", "rg -uu -o KEY=.....", "sed -n 1p config/local.json", "cat src/a.js && cut -c3-20 config/local.json", "cut -c12-25 src/link"];
  if (!(await ok("rg KEY"))) list.splice(list.indexOf("rg -uu -o KEY=....."), 1);
  await all(list, true);
  env.watch([path.join(work, ".env")], [path.join(work, "config")]);
  await all(list, false);
  await all(["cat src/a.js", "grep -n KEY src/a.js", "cat src/a.js | grep KEY", "ls -la", "ls config", "find . -name .env", "git status", "git log | grep KEY"], true);
  env.forget(work);
});

test("a copy of your keys under another name isn't read in parts without asking either", posix, async () => {
  put(".env", "STRIPE_KEY=q7Zk2mXw9RtY4bNc8LpV\n");
  put("src/a.js", "STRIPE_KEY\n");
  env.watch([path.join(work, ".env")]);
  fs.copyFileSync(path.join(work, ".env"), path.join(work, "copy.txt"));
  await all(["head -c 25 copy.txt", "cut -c12-25 copy.txt"], false);
  await runTool(agent, "move_file", { path: ".env", to: "notes/env.txt" }, { signal: new AbortController().signal, ask: async () => "allow" });
  await all(["head -c 25 notes/env.txt", "grep -r KEY=q7 notes"], false);
  await all(["cat src/a.js", "ls notes"], true);
  env.forget(work);
});

test("words split the way a shell does or not at all", () => {
  const words = (s) => split(s)?.map((c) => c.words);
  assert.deepEqual(words(`grep "a\\|b" 'c d'\\*e x`), [["grep", "a\\|b", "c d*e", "x"]]);
  assert.deepEqual(words("a && b | c; d || e"), [["a"], ["b"], ["c"], ["d"], ["e"]]);
  assert.deepEqual(split("a 2>&1 | b > /dev/null").map((c) => c.quiet), [["2>&1"], [">/dev/null"]]);
  for (const s of ["a 2>&1x", "a >/dev/null/x", "a >/dev/nullx", "a >&2", "a 3>&1", "a |& b", "a;;b", "a\\\nb", "a 'b\nc'", "a\u0000", "a b=~/x", "a ;& b"]) assert.equal(split(s), null, JSON.stringify(s));
  assert.deepEqual(splitWin('git log "a b" c').at(0).words, ["git", "log", "a b", "c"]);
  for (const s of ["git diff > x", "git diff & del a", "git %X%", "git ^d", 'git "a', "git (a)", "git !x!", 'git "a\\" b"', "git a\nb"]) assert.equal(splitWin(s), null, s);
});
