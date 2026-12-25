import * as store from "../store.js";
import { send } from "../bus.js";
import * as git from "../git.js";
import * as pr from "../pr.js";
import * as jobs from "../jobs.js";
import { runners, sendAll, summary } from "./runners.js";
import { stop } from "./edit.js";

export const saves = new Map([["write_file", "write"], ["edit_file", "edit"], ["delete_file", "delete"], ["run_command", "run:"]]);

export async function snap(r, message) {
  if (await git.commit(r.data, message).catch(() => false)) send({ op: "git", agentId: r.data.id });
}

export async function useGit(id, repo, { base, issue } = {}) {
  const r = runners.get(id);
  if (r.data.git) throw new Error(`${r.data.name} already works on ${r.data.git.branch}.`);
  stop(id);
  const g = await git.setup(r.data, repo, base);
  store.updateAgent(id, { folder: g.dir, git: { repo: g.repo, base: g.base, branch: g.branch, ...(issue && { issue }) } });
  sendAll();
  return summary(r);
}

export function gitInfo(id) {
  const r = runners.get(id);
  if (!r.data.git) throw new Error(`${r.data.name} doesn't use a git branch.`);
  return git.info(r.data);
}

export function merge(id) {
  const r = runners.get(id);
  if (r.running) throw new Error(`Stop ${r.data.name} first, so it doesn't change files during the merge.`);
  return git.merge(r.data);
}

export async function lookPr(id, into) {
  const r = quiet(id);
  await git.tidy(r.data).catch(() => {});
  const p = await pr.look(r.data, into || r.data.git.pr?.repo || r.data.git.issue?.repo, r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user" && !/^\s*1\. (Fixed|Not changed)\b/im.test(e.text))?.text);
  if (p.pr) keepPr(id, { number: p.pr.number, repo: p.to, url: p.pr.url });
  return p;
}

export async function sendPr(id, input) {
  const { data } = runners.get(id);
  const { sha, ...out } = await pr.send(data, input);
  keepPr(id, out);
  jobs.sent(data);
  send({ op: "git", agentId: id });
  return { out, sha };
}

export function keepPr(id, input) {
  const { git } = runners.get(id).data;
  const same = git.pr?.number === input.number && git.pr.repo === input.repo;
  store.updateAgent(id, { git: { ...git, pr: { ...(same && git.pr), ...input } } });
}

function quiet(id) {
  const r = runners.get(id);
  if (!r?.data.git) throw new Error("This agent doesn't use a git branch.");
  if (r.running) throw new Error(`${r.data.name} is still working. Wait until it's done, or stop it first.`);
  return r;
}

export const comingPr = (id) => pr.coming(quiet(id).data);

export async function takePr(id, input) {
  await pr.take(quiet(id).data, input.id);
  send({ op: "git", agentId: id });
  send({ op: "files", agentId: id });
}
