import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as comments from "./comments.js";
import { git, changes, both } from "./pr.js";
import { loose } from "./git.js";

const run = promisify(execFile);
const looks = new Map();

export async function look(id) {
  const agent = agents.get(id)?.data;
  if (!agent?.git) throw new Error("This agent doesn't use a git branch.");
  const { repo, base, branch } = agent.git;
  const dir = (await run("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const sha = await git(dir, ["rev-parse", "--verify", `refs/heads/${branch}`]);
  const start = await git(dir, ["merge-base", `refs/heads/${base}`, sha]);
  const files = await changes(dir, start, sha);
  const p = { id: store.newId(), dir, sha, start, files };
  looks.set(id, p);
  return { id: p.id, base, branch, files, loose: await loose(agent) };
}

export function lines(id, look, n) {
  const p = looks.get(id);
  if (p?.id !== look) throw new Error("This list is old. Open the page again.");
  return both(p, p.files[n]);
}

export function shown(id, { file, ...out }) {
  return file ? comments.shown(id, path.join(agents.get(id).data.folder, file), `branch/${file}`, out) : out;
}
