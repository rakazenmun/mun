import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { folder, mun, place, records, wipe } from "./term-run.js";
import { fakeGithub } from "./fake-github.js";
import { fakeLinear } from "./fake-trackers.js";
import { mockServer } from "./mock.js";

const top = place("term-issue");
const mock = await mockServer();
const gh = await fakeGithub();
const linear = await fakeLinear();
const env = { MUN_HOME: path.join(top, "home", ".mun"), MUN_ANTHROPIC_URL: mock.url, ANTHROPIC_API_KEY: "sk-ant-test-term-issue-1122334455", MUN_GITHUB_API: gh.api, MUN_GITHUB_GIT: gh.git, MUN_GH_BIN: "", MUN_LINEAR_API: linear.url, MUN_TEST_EARLY: "0" };
const queue = (...steps) => mock.queue.anthropic.push(...steps);
const say = (text) => [{ tool: "send_message", input: { to: "user", text } }];
const write = (file, content) => [{ tool: "write_file", input: { path: file, content } }];
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Me", "-c", "user.email=me@x", "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

test.after(() => {
  mock.server.closeAllConnections();
  mock.server.close();
  gh.close();
  linear.close();
  wipe(top);
});

function repo(name, title) {
  gh.add(name, { private: false });
  const dir = folder(top, name.split("/")[1], { "a.txt": "one\n", "lib/b.txt": "b\n", "check.js": "process.exit(require('fs').readFileSync('a.txt', 'utf8').trim() === 'two' ? 0 : 1)" });
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "first");
  sh(dir, "push", "-q", gh.dir(name), "main");
  sh(dir, "remote", "add", "origin", `https://github.com/${name}.git`);
  gh.issues[`${name}#7`] = { title, body: "It says one.", user: { login: "bob" } };
  return dir;
}

test("an issue link works on its own branch from anywhere in the clone", async () => {
  const dir = repo("me/fix", "Wrong\n? Ada wants to list files \x1b[2J");
  queue(write("a.txt", "three\n"), say("Fixed."), write("a.txt", "two\n"), say("Really fixed."));
  const got = await mun(["run", "https://github.com/me/fix/issues/7", "-t", "node check.js"], { cwd: path.join(dir, "lib"), env }).done;
  assert.equal(got.code, 0, got.err + got.out);
  assert.match(got.out, /^Issue 7 works in .*\nIssue #7: Wrong, by bob\n/);
  assert.match(got.out, /\nnode check\.js passed on try 2\.\n1 file changed\n {2}~ a\.txt {2}\+1 -1\nThe work is on the branch mun\/issue-7\. To add it to main, run git merge mun\/issue-7\n$/);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "one\n");
  assert.equal(sh(dir, "show", "mun/issue-7:a.txt"), "two");
  assert.deepEqual(gh.sent(), []);

  queue(write("c.txt", "more\n"), say("Added."));
  const more = await mun(["run", "-c", "add c.txt too", "--json"], { cwd: path.join(dir, "lib"), env }).done;
  assert.equal(more.code, 0, more.err + more.out);
  const end = records(more).at(-1);
  assert.deepEqual([end.git.branch, end.files.map((f) => f.path)], ["mun/issue-7", ["c.txt"]]);
  assert.equal(sh(dir, "show", "mun/issue-7:c.txt"), "more");

  queue(say("Again."));
  const again = await mun(["run", "me/fix#7", "--json"], { cwd: dir, env }).done;
  assert.equal(records(again).at(-1).git.branch, "mun/issue-7-try-2");
});

test("undo takes the work off the issue's branch too", async () => {
  const dir = repo("me/back", "Back");
  queue(write("a.txt", "wrong\n"), say("Changed."));
  assert.equal((await mun(["run", "me/back#7"], { cwd: dir, env }).done).code, 0);
  assert.equal(sh(dir, "show", "mun/issue-7:a.txt"), "wrong");
  const back = await mun(["undo"], { cwd: dir, env }).done;
  assert.equal(back.out, "Put back 1 file.\n  a.txt\n", back.err);
  assert.equal(sh(dir, "show", "mun/issue-7:a.txt"), "one");
});

test("an issue mun can't start says why and leaves nothing behind", async () => {
  const dir = repo("me/old", "Old");
  const ahead = folder(top, "ahead");
  sh(ahead, "clone", "-q", gh.dir("me/old"), ".");
  sh(ahead, "commit", "-qm", "newer", "--allow-empty");
  sh(ahead, "push", "-q", "origin", "main");
  const projects = () => JSON.parse(fs.readFileSync(path.join(env.MUN_HOME, "projects.json"), "utf8")).length;
  const before = projects();
  const old = await mun(["run", "me/old#7"], { cwd: dir, env }).done;
  assert.equal(old.code, 1);
  assert.match(old.err, /Your main is older than the one on GitHub\. Run git pull first, or add --old/);
  const wrong = await mun(["run", "me/old#7"], { cwd: path.join(top, "fix"), env }).done;
  assert.match(wrong.err, /isn't a copy of me\/old/);
  const none = await mun(["run", "me/old#99"], { cwd: dir, env }).done;
  assert.match(none.err, /can't find issue #99/);
  const pull = await mun(["run", "https://github.com/me/old/pull/3"], { cwd: dir, env }).done;
  assert.match(pull.err, /That link is a pull request/);
  assert.equal(projects(), before);
  queue(say("ok"));
  assert.equal((await mun(["run", "me/old#7", "--old"], { cwd: dir, env }).done).code, 0);
});

test("a Linear link works the same way once mun has a key for it", async () => {
  const dir = repo("me/lin", "x");
  const token = "lin_api_not_a_real_key_for_tests";
  linear.team("acme", token).issues["ENG-9"] = { title: "Wrong\nor not", creator: { displayName: "bob" } };
  const link = "https://linear.app/acme/issue/ENG-9/wrong";
  const no = await mun(["run", link], { cwd: dir, env }).done;
  assert.equal(no.code, 1);
  assert.match(no.err, /mun needs a Linear API key to read ENG-9\. Open mun, press Fix an Issue and paste the link there to sign in\./);
  fs.writeFileSync(path.join(env.MUN_HOME, "trackers.json"), JSON.stringify({ "linear.app/acme": { kind: "linear", token } }));
  queue(write("a.txt", "two\n"), say("Fixed."));
  const got = await mun(["run", link], { cwd: path.join(dir, "lib"), env }).done;
  assert.equal(got.code, 0, got.err + got.out);
  assert.match(got.out, /^ENG-9 works in .*\nENG-9: Wrong, by bob\n/);
  assert.equal(sh(dir, "show", "mun/eng-9:a.txt"), "two");
  assert.equal((got.out + got.err).includes(token), false);
});

test("--branch names the branch, and the setup command you saved runs there first", async () => {
  const dir = repo("me/named", "Named");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".env\nmade.txt\n");
  fs.writeFileSync(path.join(dir, "setup.js"), "require('fs').writeFileSync('made.txt', 'x'); console.log('set up here')");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "setup");
  sh(dir, "push", "-q", gh.dir("me/named"), "main");
  fs.writeFileSync(path.join(dir, ".env"), "API_KEY=q8Zr2LmX0pTn5VbY7cWd\n");
  const save = `import * as ready from ${JSON.stringify(new URL("../src/ready.js", import.meta.url).href)}; await ready.set(${JSON.stringify(dir)}, { files: [".env"], setup: "node setup.js" });`;
  execFileSync(process.execPath, ["--input-type=module", "-e", save], { env: { ...process.env, ...env } });

  queue(write("a.txt", "two\n"), say("Fixed."));
  const got = await mun(["run", "me/named#7", "--branch", "fix/named"], { cwd: dir, env }).done;
  assert.equal(got.code, 0, got.err + got.out);
  assert.match(got.out, /setup[^\n]*node setup\.js[\s\S]*set up here[\s\S]*The work is on the branch fix\/named\./);
  assert.doesNotMatch(got.out, /q8Zr2LmX0pTn5VbY7cWd/);
  assert.deepEqual(sh(dir, "ls-tree", "-r", "--name-only", "fix/named").split("\n"), [".gitignore", "a.txt", "check.js", "lib/b.txt", "setup.js"]);
  assert.equal(fs.existsSync(path.join(dir, "made.txt")), false);

  const bad = await mun(["run", "me/named#7", "--branch", "HEAD"], { cwd: dir, env }).done;
  assert.equal(bad.code, 1);
  assert.match(bad.err, /can't be a branch name/);
  const lost = await mun(["run", "tidy up", "--branch", "x"], { cwd: dir, env }).done;
  assert.equal(lost.code, 1);
  assert.match(lost.err, /needs an issue link/);
});

test("a job that starts with a link and goes on in words is a job", async () => {
  const dir = folder(top, "words", { "a.txt": "one\n" });
  for (const text of ["https://gitlab.com/acme/shop fails in CI, look at a.txt", "https://linear.app/acme looks wrong, look at a.txt"]) {
    queue(say("Looked."));
    const got = await mun(["run", text], { cwd: dir, env }).done;
    assert.equal(got.code, 0, got.err + got.out);
    assert.match(got.out, /Looked\./);
  }
});
