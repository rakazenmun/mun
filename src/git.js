import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { home } from "./store.js";

const run = promisify(execFile);

async function git(dir, ...args) {
  try {
    return (await run("git", ["-C", dir, ...args], { maxBuffer: 10e6 })).stdout.trim();
  } catch (err) {
    throw new Error((err.stderr || err.message).trim().split("\n").pop());
  }
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";

export async function setup(agent, repo) {
  repo = String(repo).trim().replace(/^~(?=$|[\\/])/, os.homedir());
  const top = await git(repo, "rev-parse", "--show-toplevel").catch(() => {
    throw new Error(`${repo} isn't a git repo. Run git init there first, or pick another folder.`);
  });
  const base = await git(top, "rev-parse", "--abbrev-ref", "HEAD");
  if (base === "HEAD") throw new Error("The repo has no branch checked out, or no commits yet. Make a first commit, then try again.");
  const branch = `mun/${slug(agent.name)}`;
  const dir = path.join(home, "worktrees", agent.id);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const has = await git(top, "branch", "--list", branch);
  if (has) await git(top, "worktree", "add", dir, branch);
  else await git(top, "worktree", "add", "-b", branch, dir);
  return { repo: top, base, branch, dir };
}

export async function commit(agent, message) {
  const dir = agent.folder;
  await git(dir, "add", "-A");
  const changed = await git(dir, "diff", "--cached", "--quiet").then(() => false, () => true);
  if (!changed) return false;
  await git(dir, "-c", `user.name=${agent.name} (mun)`, "-c", "user.email=agent@mun.local", "commit", "-q", "--no-verify", "-m", message);
  return true;
}

export async function info(agent) {
  const { repo, base, branch } = agent.git;
  const log = await git(repo, "log", "--format=%h%x09%s%x09%ct", `${base}..${branch}`, "-n", "20");
  const ahead = Number(await git(repo, "rev-list", "--count", `${base}..${branch}`));
  const behind = Number(await git(repo, "rev-list", "--count", `${branch}..${base}`));
  return { repo, base, branch, ahead, behind, commits: log ? log.split("\n").map((l) => l.split("\t")).map(([sha, text, at]) => ({ sha, text, at: Number(at) * 1000 })) : [] };
}

export async function merge(agent) {
  const { repo, base, branch } = agent.git;
  const now = await git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  if (now !== base) throw new Error(`Your repo is on ${now}, not ${base}. Switch it back to ${base} first.`);
  if (await git(repo, "status", "--porcelain", "--untracked-files=no")) throw new Error(`${base} has changes that aren't committed. Commit or stash them first.`);
  try {
    await git(repo, "merge", "--no-ff", "-m", `Merge ${branch}`, branch);
  } catch {
    await git(repo, "merge", "--abort").catch(() => {});
    throw new Error(`${branch} conflicts with ${base}, so nothing was merged. Merge it yourself in a terminal, or ask ${agent.name} to fix it.`);
  }
  return info(agent);
}

export async function drop(agent) {
  await git(agent.git.repo, "worktree", "remove", "--force", agent.folder).catch(() => {});
}
