import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { send } from "../bus.js";
import * as git from "../git.js";
import * as pr from "../pr.js";
import * as land from "../land.js";
import * as jobs from "../jobs.js";
import { shown } from "../sources/list.js";
import * as ready from "../ready.js";
import { addEvent, log, runners, sendAll, summary } from "./runners.js";
import { stop } from "./edit.js";
import { eachRepo, inRepo, setGit, wanted, clash, nameFor, roots } from "../roots.js";
import * as undo from "../undo.js";
import { close as closePage } from "../page/view.js";
import { closeFor } from "../providers/apps/session.js";
import { start } from "./setup.js";
import { forget } from "../env.js";

export const saves = new Map([["write_file", "write"], ["edit_file", "edit"], ["delete_file", "delete"], ["move_file", "move"], ["run_command", "run:"]]);

// the history of a repo doesn't need its own name
const own = ({ spot }, message) => (spot ? message.replace(new RegExp(`^(\\S+ )${spot.replaceAll(".", "\\.")}: ?`), "$1") : message);

export async function snap(r, message, from) {
  let news = false;
  const all = eachRepo(r.data).filter((a) => a.git);
  let why = "";
  for (const a of all) {
    const done = await git.commit(a, own(a, message), { from }).catch((err) => void (why = `mun couldn't save ${r.data.name}'s changes on ${a.git.branch}. ${err.message}`));
    if (done) news = true;
  }
  if (why && why !== r.unsaved) addEvent(r, { type: "note", text: `${why} It tries again after the next change.` });
  r.unsaved = why;
  if (news) send({ op: "git", agentId: r.data.id });
  const now = all.flatMap((a) => git.keptOut(a.folder).map((f) => (a.spot ? `${a.spot}:${f}` : f)));
  const fresh = now.filter((f) => !r.kept?.has(f));
  r.kept = new Set(now);
  if (!fresh.length) return "";
  const text = `${fresh.join(", ")} has a value from one of your hidden files in it, so mun kept it out of the branch.`;
  addEvent(r, { type: "note", text });
  log(r, { kind: "note", text });
  return `[mun] ${fresh.join(", ")} has a secret value in it, so mun won't commit it. Read the value from the environment there instead of writing it down.`;
}

// what the user picked for this repo goes in the copy before anything runs there
async function fill(r, place, later) {
  const { files, missed } = await ready.bring(place);
  const { setup } = ready.get(place.git.repo);
  if (files.length || setup) store.updateAgent(r.data.id, { ready: [...(r.data.ready || []), { repo: place.git.repo, folder: place.folder, files, setup }] });
  if (missed.length) addEvent(r, { type: "note", text: `mun didn't copy ${missed.map((m) => `${m.path} (${m.why})`).join(", ")}.` });
  if (!later) setTimeout(() => start(r));
}

function oldBranch(r, g) {
  if (g.old) addEvent(r, { type: "note", text: `${g.branch} was in the repo already, so ${r.data.name} carries on from its ${g.old} commit${g.old === 1 ? "" : "s"}.` });
}

export async function useGit(id, repo, { base, issue, branch, later } = {}) {
  const r = runners.get(id);
  if (r.data.git) throw new Error(`${r.data.name} already works on ${r.data.git.branch}.`);
  const at = wanted(await git.find(repo));
  const twin = r.data.more?.find((m) => m.git && store.sameDir(m.git.repo, at));
  // its work is on the branch it had there
  const same = twin && (!branch?.trim() || branch.trim() === twin.git.branch) && twin.git;
  if (twin && !same) await git.named(branch);
  if (twin) dropFolder(id, twin.name);
  if (r.data.more) clash(r.data, at, true);
  stop(id);
  const g = await git.setup(r.data, repo, base || twin?.git.base, same ? "" : branch, same?.branch);
  const place = { folder: g.dir, git: { ...(same?.branch === g.branch && same), repo: g.repo, base: g.base, branch: g.branch, ...(issue && { issue }) } };
  store.updateAgent(id, place);
  if (!same) oldBranch(r, g);
  await fill(r, place, later);
  sendAll();
  return summary(r);
}

// more folders
const adding = new Set();

// it kept working in its empty folder and never saw the repo that was added beside it
const bare = (dir) => store.under(path.join(store.home, "sandboxes"), dir) && !(fs.existsSync(dir) && fs.readdirSync(dir).length);

export async function addFolder(id, folder, { branch, later } = {}) {
  const r = runners.get(id);
  if (!r || r.data.race) throw new Error("No such agent.");
  if (adding.has(id)) throw new Error("mun is still adding the last folder. Wait a moment.");
  adding.add(id);
  try {
    const full = wanted(folder);
    const repo = await git.find(full).catch(() => "");
    const at = repo ? wanted(repo) : full;
    clash(r.data, at);
    if (repo && !r.data.git && !r.data.more && bare(r.data.folder)) {
      closeFor(id);
      const a = await useGit(id, at, { branch, later });
      send({ op: "files", agentId: id });
      return a;
    }
    const used = roots(r.data);
    const name = nameFor(at, [nameFor(used[0].git?.repo || used[0].folder), ...used.map((x) => x.name)]);
    stop(id);
    const g = repo && (await git.setup({ ...r.data, id: `${name}-${id}` }, at, "", branch));
    if (runners.get(id) !== r) return g && git.drop({ ...r.data, folder: g.dir, git: g });
    const more = { name, folder: g ? g.dir : at, ...(g && { git: { repo: g.repo, base: g.base, branch: g.branch } }) };
    closeFor(id);
    store.updateAgent(id, { more: [...(r.data.more || []), more] });
    if (g) {
      oldBranch(r, g);
      await fill(r, more, later);
    }
    sendAll();
    send({ op: "files", agentId: id });
    return summary(r);
  } finally {
    adding.delete(id);
  }
}

export function dropFolder(id, name) {
  const r = runners.get(id);
  const at = r?.data.more?.find((m) => m.name === name);
  if (!at) throw new Error("That folder isn't there anymore.");
  const left = stop(id);
  closePage(id);
  closeFor(id);
  if (at.git) {
    git.drop(inRepo(r.data, name), left).then(() => forget(at.folder));
    undo.forget(id, at.folder);
  }
  store.dropRules(id, (x) => x.repo === name);
  r.told.dirs = r.told.dirs.filter((d) => !d.startsWith(`${name}:`));
  const rest = r.data.more.filter((m) => m !== at);
  store.updateAgent(id, { more: rest.length ? rest : undefined });
  sendAll();
  send({ op: "files", agentId: id });
  return summary(r);
}

function branchOf(id, repo) {
  const r = runners.get(id);
  if (r && repo && !roots(r.data).some((x) => x.name === repo)) throw new Error("That folder isn't there anymore.");
  const a = r && inRepo(r.data, repo);
  if (!a?.git) throw new Error(r ? `${r.data.name} doesn't use a git branch.` : "No such agent.");
  return a;
}

export async function gitInfo(id, repo) {
  const a = branchOf(id, repo);
  const { last } = a.git;
  const [out, back] = await Promise.all([git.info(a), land.undoable(a)]);
  return { ...out, last: last && { sha: last.sha.slice(0, 7), at: last.at, back }, issue: out.issue && shown(out.issue) };
}

// what you asked for since the last merge says best what the branch is for
const askOf = (r, a) => r.events.find((e) => e.type === "msg" && e.dir === "in" && e.from === "user" && e.at > (a.git.last?.at || 0) && e.text?.trim().length > 11)?.text;

function resting(id) {
  const r = runners.get(id);
  if (r?.running) throw new Error(`Stop ${r.data.name} first, so it doesn't change files during the merge.`);
  return r;
}

export function lookMerge(id, repo) {
  const r = resting(id);
  const a = branchOf(id, repo);
  return land.look(a, askOf(r, a));
}

export async function merge(id, { spot, ...how }) {
  resting(id);
  const a = branchOf(id, spot);
  const out = await land.land(a, how);
  jobs.sent(a);
  send({ op: "git", agentId: id });
  send({ op: "files", agentId: id });
  return out;
}

export async function unmerge(id, repo) {
  resting(id);
  const out = await land.back(branchOf(id, repo));
  send({ op: "git", agentId: id });
  send({ op: "files", agentId: id });
  return out;
}

export async function lookPr(id, into, repo, { one } = {}) {
  const r = quiet(id);
  const a = branchOf(id, repo);
  await git.tidy(a).catch(() => {});
  const p = await pr.look(a, into || a.git.pr?.repo || a.git.issue?.repo, r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user" && !/^\s*1\. (Fixed|Not changed)\b/im.test(e.text))?.text, { one, ask: askOf(r, a) });
  if (p.pr) keepPr(id, { number: p.pr.number, repo: p.to, ...(p.site && { host: p.site.url }), url: p.pr.url }, repo);
  return p;
}

export async function sendPr(id, input) {
  quiet(id);
  const a = branchOf(id, input.spot);
  const { sha, ...out } = await pr.send(a, input);
  keepPr(id, out, input.spot);
  jobs.sent(a);
  send({ op: "git", agentId: id });
  return { out, sha };
}

export function keepPr(id, input, repo) {
  const a = branchOf(id, repo);
  const { git } = a;
  const same = git.pr?.number === input.number && git.pr.repo === input.repo && git.pr.host === input.host;
  setGit(a, a.extra, { ...git, pr: { ...(same && git.pr), ...input } });
}

function quiet(id) {
  const r = runners.get(id);
  if (!roots(r?.data || {}).some((x) => x.git)) throw new Error("This agent doesn't use a git branch.");
  if (r.running) throw new Error(`${r.data.name} is still working. Wait until it's done, or stop it first.`);
  return r;
}

export const comingPr = (id, repo) => pr.coming((quiet(id), branchOf(id, repo)));

export async function takePr(id, input) {
  quiet(id);
  await pr.take(branchOf(id, input.spot), input.id);
  send({ op: "git", agentId: id });
  send({ op: "files", agentId: id });
}
