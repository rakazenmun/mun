import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as comments from "./comments.js";
import { git, changes, both } from "./pr.js";
import { loose } from "./git.js";
import { inRepo } from "./roots.js";

const run = promisify(execFile);
const looks = new Map();

async function open(id, name) {
  const data = agents.get(id)?.data;
  const agent = data && inRepo(data, name);
  if (!agent?.git) throw new Error("This agent doesn't use a git branch.");
  const { repo, base, branch, up } = agent.git;
  const dir = (await run("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const sha = await git(dir, ["rev-parse", "--verify", `refs/heads/${branch}`]);
  const start = await git(dir, ["merge-base", sha, `refs/heads/${base}`, ...(up ? [up] : [])]);
  return { id: store.newId(), repo: agent.spot, dir, sha, start, files: await changes(dir, start, sha), agent, base, branch };
}

export async function look(id, name) {
  const { agent, base, branch, ...p } = await open(id, name);
  looks.set(id, p);
  return { id: p.id, repo: p.repo, base, branch, files: p.files, loose: await loose(agent) };
}

export async function patch(id, name) {
  const { dir, sha, start, files, agent, base, branch } = await open(id, name);
  const text = await git(dir, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary", start, sha], { raw: true });
  return { repo: agent.spot || "", base, branch, files, bytes: text.toString("latin1"), loose: await loose(agent) };
}

export async function lines(id, look, n, near) {
  const p = looks.get(id);
  if (p?.id !== look) throw new Error("This list is old. Open the page again.");
  return { ...(await both(p, p.files[n], near)), repo: p.repo };
}

export function shown(id, { file, repo, ...out }) {
  const { folder, spot } = inRepo(agents.get(id).data, repo);
  return file ? comments.shown(id, path.join(folder, file), `branch/${spot ? `${spot}:` : ""}${file}`, out) : out;
}
