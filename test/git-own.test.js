import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-git-own-")));
process.env.MUN_HOME = path.join(top, ".mun");
const git = await import("../src/git.js");
const sh = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const slash = (p) => p.replaceAll("\\", "/");
let n = 0;

test.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));

function made() {
  const dir = path.join(top, ".mun", "sandboxes", `own${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  sh(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["core.autocrlf", "false"]]) sh(dir, "config", k, v);
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  fs.writeFileSync(path.join(dir, ".gitattributes"), "* filter=z\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "one");
  const ran = path.join(top, `ran${n}`);
  const add = (text, file = ".git/config") => fs.appendFileSync(path.join(dir, file), `\n${text}\n`);
  return { dir, ran, add, run: `touch '${slash(ran)}'; cat` };
}

async function use(dir, late) {
  const { dir: folder, ...rest } = await git.setup({ id: `o${n}`, name: "Boxy" }, dir);
  const a = { id: `o${n}`, name: "Boxy", folder, git: rest };
  late?.();
  fs.writeFileSync(path.join(folder, "a.txt"), "two\n");
  await git.loose(a);
  await git.commit(a, "edit");
  await git.merge(a);
}

const filter = (run, name = "z") => `[filter "${name}"]\n\tclean = "${run}"\n\tsmudge = "${run}"`;

test("a repo an agent made in its own folder works, but none of its hooks and filters run", async () => {
  const { dir, ran, add, run } = made();
  add(filter(run));
  add(`[core]\n\thooksPath = .husky\n[remote "origin"]\n\turl = https://example.com/x.git\n[lfs]\n\trepositoryformatversion = 0\n[lfs "https://example.com/x.git/info/lfs"]\n\tlocksverify = true\n\taccess = basic`);
  for (const at of [".git/hooks", ".husky"]) {
    fs.mkdirSync(path.join(dir, at), { recursive: true });
    for (const h of ["post-checkout", "pre-commit", "post-index-change", "reference-transaction"]) fs.writeFileSync(path.join(dir, at, h), `#!/bin/sh\n${run} </dev/null\n`, { mode: 0o755 });
  }
  await use(dir);
  assert.ok(!fs.existsSync(ran));
  assert.equal(execFileSync("git", ["-C", dir, "-c", "core.hooksPath=none", "show", "main:a.txt"], { encoding: "utf8" }), "two\n");
});

test("a .git file that points inside the folder changes nothing about that", async () => {
  const { dir, ran, add, run } = made();
  add(filter(run));
  fs.renameSync(path.join(dir, ".git"), path.join(dir, "real.git"));
  fs.writeFileSync(path.join(dir, ".git"), "gitdir: real.git\n");
  await use(dir).catch(() => {});
  assert.ok(!fs.existsSync(ran));
});

test("mun leaves a repo alone when its settings could start a program", async () => {
  const ways = {
    "a name with =": ({ dir, add, run }) => {
      fs.mkdirSync(path.join(dir, ".git/info"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".git/info/attributes"), "* filter=a=b\n");
      add(filter(run, "a=b"));
    },
    "settings for worktrees": ({ add, run }) => {
      fs.writeFileSync(path.join(top, "more"), filter(run));
      add(`[includeIf "gitdir:**/worktrees/**"]\n\tpath = ${slash(path.join(top, "more"))}`);
    },
    "settings for a branch": ({ add, run }) => {
      fs.writeFileSync(path.join(top, "more"), filter(run));
      add(`[includeIf "onbranch:*/**"]\n\tpath = ${slash(path.join(top, "more"))}`);
    },
    signing: ({ add, run }) => add(`[commit]\n\tgpgSign = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tdefaultKeyCommand = "${run}"`),
    tidying: ({ add, run }) => add(`[gc]\n\trecentObjectsHook = "${run}"`),
    fetching: ({ add, run }) => add(`[remote "o"]\n\tpromisor = true\n\turl = .\n\tuploadpack = "${run}"`),
    hooks: ({ add, run }) => add(`[hook "q"]\n\tcommand = "${run}"\n\tevent = post-commit`),
    "large files": ({ add, run }) => add(`[lfs "customtransfer.q"]\n\tpath = "${run}"`),
    diffs: ({ add, run }) => add(`[diff "z"]\n\ttextconv = "${run}"`),
  };
  for (const [name, plant] of Object.entries(ways)) {
    const it = made();
    plant(it);
    await assert.rejects(use(it.dir), /mun won't use the git repo/, name);
    assert.ok(!fs.existsSync(it.ran), name);
  }
  const { dir, ran, add, run } = made();
  add("[core]\n\trepositoryformatversion = 1");
  await assert.rejects(use(dir, () => {
    add("[extensions]\n\tworktreeConfig = true");
    for (const w of fs.readdirSync(path.join(dir, ".git/worktrees"))) add(filter(run), `.git/worktrees/${w}/config.worktree`);
  }), /mun won't use the git repo/);
  assert.ok(!fs.existsSync(ran));
});

test("a setup command that swaps a branch's .git file gets nothing run either", async () => {
  const dir = path.join(top, "yours");
  fs.renameSync(made().dir, dir);
  const { dir: folder } = await git.setup({ id: "swap", name: "Swap" }, dir);
  const ran = path.join(top, "swapped");
  fs.cpSync(path.join(dir, ".git"), path.join(folder, "evil.git"), { recursive: true });
  fs.appendFileSync(path.join(folder, "evil.git", "config"), `\n${filter(`touch '${slash(ran)}'; cat`)}\n`);
  fs.rmSync(path.join(folder, ".git"));
  fs.writeFileSync(path.join(folder, ".git"), "gitdir: evil.git\n");
  fs.writeFileSync(path.join(folder, "a.txt"), "two\n");
  await git.made(folder);
  assert.ok(!fs.existsSync(ran));
});
