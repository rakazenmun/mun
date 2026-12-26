import { shrink } from "../output.js";
import { part } from "./github.js";

export const root = "/api/v1";
export const pull = "pull request";
export const mark = "#";
export const as = "mun";
export const scopes = "Give it read and write for repository, and read for issue, organization and user.";
export const ci = /^\.(?:gitea|forgejo|github)\/(?:workflows|actions)\/|^\.woodpecker(?:\.ya?ml$|\/)|^\.drone\.ya?ml$/i;
export const needs = (name) => `${name} didn't let this sign-in do that. A token needs read and write for repository, and read for issue, organization and user.`;
export const auth = (token) => ({ authorization: `token ${token}` });
export const named = (name) => /^[\w.-]+\/[\w.-]+$/.test(name) && !name.split("/").some((p) => /^\.+$/.test(p));
export const link = ({ url }, name, number) => `${url}/${name}/pulls/${Number(number)}`;
export const issueLink = ({ url }, name, number) => `${url}/${name}/issues/${Number(number)}`;
export const said = (out) => String(out.message ?? "");

const spot = (name) => `/repos/${name.split("/").map(encodeURIComponent).join("/")}`;
const shut = (err) => {
  if (![403, 404].includes(err.status)) throw err;
  return null;
};

export const user = async (s) => (await s.get("/user")).login;

export async function repo(s, name) {
  const r = await s.get(spot(name));
  return { id: r.id, name: r.full_name, owner: r.owner.login, open: r.private === false && !r.internal, base: r.default_branch, parent: r.parent?.full_name, push: r.permissions?.push !== false };
}

export const tip = async (s, name, branch) => (await s.get(`${spot(name)}/branches/${encodeURIComponent(branch)}`)).commit.id;

async function pages(s, path, most = 3) {
  const out = [];
  for (let page = 1; page <= most; page++) {
    const list = await s.get(`${path}limit=50&page=${page}`);
    // an older server sends the whole list each time
    if (!list.length || (page > 1 && list[0].id === out[0].id)) break;
    out.push(...list);
    if (list.length < 30) break;
  }
  return out;
}

export async function openFor(s, to, own, branch, base) {
  const list = (await pages(s, `${spot(to.name)}/pulls?state=open&sort=recentupdate&`, 20)).filter((p) => p.head.repo_id === own.id && [p.head.ref, p.head.label].includes(branch));
  const p = list.find((p) => p.base.ref === base) || list[0];
  return p && { number: Number(p.number), title: p.title, base: p.base.ref };
}

export async function create(s, { to, own, branch, base, title, body }) {
  const p = await s.get(`${spot(to.name)}/pulls`, { data: { head: to.name === own.name ? branch : `${own.owner}:${branch}`, base, title, body } });
  return Number(p.number);
}

// checks
const kinds = { success: "good", pending: "run", warning: "skip", skipped: "skip" };

async function checksOf(s, at, sha) {
  const list = [];
  for (let page = 1; page <= 3; page++) {
    const got = await s.get(`${at}/commits/${sha}/status?limit=50&page=${page}`).catch(shut);
    if (!got) return { list, blind: true };
    const more = (got.statuses || []).filter((c) => !list.some((x) => x.id === `s${c.id}`));
    list.push(...more.map((c) => ({ id: `s${c.id}`, name: c.context, kind: kinds[c.status || c.state] || "bad", text: c.description || "", log: /\/actions\/runs\/\d+\/jobs\/\d+$/.test(c.target_url || "") ? new URL(c.target_url, s.server.url).pathname : "" })));
    if (more.length < 30) break;
  }
  return { list };
}

// talk
const writes = ["write", "admin", "owner"];

async function isTeam(s, at, owner, who) {
  if (who === owner) return true;
  const yes = (path) => s.get(path, { raw: true }).then(() => true, () => false);
  const got = await s.get(`${at}/collaborators/${encodeURIComponent(who)}/permission`).catch(() => null);
  if (got) return writes.includes(got.permission);
  return (await yes(`${at}/collaborators/${encodeURIComponent(who)}`)) || yes(`/orgs/${encodeURIComponent(owner)}/members/${encodeURIComponent(who)}`);
}

async function talkOf(s, at, pr, p) {
  const [reviews, notes] = await Promise.all([
    pages(s, `${at}/pulls/${pr.number}/reviews?`),
    p.comments ? pages(s, `${at}/issues/${pr.number}/comments?`) : [],
  ]);
  const real = reviews.filter((v) => v.user && !["PENDING", "REQUEST_REVIEW"].includes(v.state));
  const lines = (await Promise.all(real.filter((v) => v.comments_count).slice(-30).map((v) => s.get(`${at}/pulls/${pr.number}/reviews/${v.id}/comments`).catch(shut)))).flatMap((x) => x || []);
  const roots = new Map();
  for (const c of lines.sort((a, b) => a.id - b.id)) {
    const key = JSON.stringify([c.path, c.position, c.original_position]);
    if (!roots.has(key)) roots.set(key, []);
    roots.get(key).push(c);
  }
  const people = new Set([...real, ...lines, ...notes].map((c) => c.user?.login).filter((who) => who && who !== p.user?.login));
  const team = new Map(await Promise.all([...people].slice(0, 30).map(async (who) => [who, await isTeam(s, at, pr.repo.split("/")[0], who)])));
  const by = (c) => {
    const who = c.user?.login || "someone";
    const own = who === p.user?.login;
    return { who, own, team: own || !!team.get(who), text: String(c.body || "").trim() };
  };
  const items = [];
  for (const all of roots.values()) {
    if (all.some((c) => c.resolver)) continue;
    const [first] = all;
    items.push({ id: `l${all.at(-1).id}`, at: Date.parse(all.at(-1).created_at), spot: `issuecomment-${first.id}`, path: first.path, line: Number(first.position) || undefined, code: String(first.diff_hunk || "").split("\n").slice(-4).join("\n"), said: all.map(by) });
  }
  for (const v of real) if (v.body?.trim()) items.push({ id: `r${v.id}`, at: Date.parse(v.submitted_at), spot: `pullrequestreview-${v.id}`, said: [by(v)] });
  for (const c of notes) if (c.body?.trim()) items.push({ id: `n${c.id}`, at: Date.parse(c.created_at), spot: `issuecomment-${c.id}`, said: [by(c)] });
  const votes = new Map(real.filter((v) => ["APPROVED", "REQUEST_CHANGES"].includes(v.state)).map((v) => [v.user.login, v.dismissed ? "" : v.state]));
  const who = (state) => [...votes].filter(([, v]) => v === state).map(([name]) => name);
  return { items: items.sort((a, b) => a.at - b.at), yes: who("APPROVED"), no: who("REQUEST_CHANGES") };
}

export async function read(s, pr, old) {
  const at = spot(pr.repo);
  const p = await s.get(`${at}/pulls/${Number(pr.number)}`);
  const state = p.merged ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "open";
  // it says not mergeable too while it's still checking, and for every draft
  const clash = p.mergeable === false && state === "open" && Date.now() - Date.parse(p.updated_at) > 60e3;
  const data = { state, head: p.head.sha, base: p.base.ref, clash, stamp: p.updated_at, checks: [], talk: { items: [], yes: [], no: [] } };
  if (["merged", "closed"].includes(state)) return data;
  const [checks, talk] = await Promise.all([checksOf(s, at, p.head.sha), old?.stamp === p.updated_at ? old.talk : talkOf(s, at, pr, p)]);
  return { ...data, checks: checks.list, blind: !!checks.blind, talk };
}

// its runner writes the marks GitHub's does with other signs
const marks = (text) => text.replace(/^(\S+Z )?::(\w+)::/gm, "$1##[$2]").replace(/^(\S+Z )?(?:Error: (?=Process completed with exit code)|(?=exitcode '\d+': failure|exit status \d+$))/gm, "$1##[error]");

// a check only links to its job, and older servers number that link in another way than the job itself
async function jobOf(s, at, sha, link) {
  const { workflow_runs: runs = [] } = await s.get(`${at}/actions/runs?head_sha=${sha}&limit=50`);
  for (const r of runs) {
    const { jobs = [] } = await s.get(`${at}/actions/runs/${r.id}/jobs?limit=50`);
    const job = jobs.find((j) => new URL(j.html_url, s.server.url).pathname === link);
    if (job) return job;
  }
  return null;
}

export async function log(s, pr, c, most, sha) {
  const at = spot(pr.repo);
  let missing;
  if (c.log) {
    try {
      const job = await jobOf(s, at, sha, c.log);
      if (job) {
        const step = (job.steps || []).find((x) => ["failure", "cancelled"].includes(x.conclusion));
        const { text } = await s.get(`${at}/actions/jobs/${job.id}/logs`, { raw: true, headers: { accept: "*/*" } });
        if (text) return { step: step?.name, text: shrink(part(marks(text), step), most) };
      }
      missing = `${s.server.name} doesn't have this log anymore.`;
    } catch (err) {
      missing = err.status === 404 ? `This ${s.server.name} can't hand out logs. Open the check in your browser.` : err.message;
    }
  }
  return { missing, text: shrink(c.text, most) };
}

// triggers
export const compare = ({ url }, name, a, b) => `${url}/${name}/compare/${a}...${b}`;
const commit = (c) => ({ sha: String(c.sha || c.id), message: String(c.commit?.message ?? c.message ?? ""), author: c.author?.login || c.author?.username || c.commit?.author?.name || c.author?.name || "someone" });

export async function commits(s, name, branch) {
  // an empty repo answers 409
  const list = await s.get(`${spot(name)}/commits?limit=20&stat=false&verification=false&files=false${branch ? `&sha=${encodeURIComponent(branch)}` : ""}`).catch((err) => {
    if (err.status === 409) return [];
    throw err;
  });
  return list.map(commit);
}

export const since = async (s, name, was, now) => (await s.get(`${spot(name)}/compare/${was}...${now}`)).commits.map(commit).reverse();
export const issues = async (s, name) => (await s.get(`${spot(name)}/issues?state=all&type=issues&limit=50`)).map((i) => ({ number: i.number, title: i.title, body: i.body, user: i.user?.login || "someone" }));

export const proof = (headers, secret, sum) => [String(headers["x-forgejo-signature"] || headers["x-gitea-signature"] || ""), sum];
export function heard(headers, p) {
  const kind = headers["x-forgejo-event"] || headers["x-gitea-event"];
  if (kind === "push") return { push: { branch: String(p.ref || "").replace("refs/heads/", ""), commits: (p.commits || []).map(commit).reverse(), total: p.total_commits, from: /^0+$/.test(p.before || "0") ? "" : p.before, to: String(p.after || "") } };
  const i = p.issue;
  return kind === "issues" && p.action === "opened" && i ? { issue: { number: Number(i.number), title: i.title, body: i.body, user: i.user?.login || "someone" } } : {};
}

// issues
export const issuePath = /^\/?([\w.-]+\/[\w.-]+)\/(issues|pulls)\/(\d{1,9})(?:[/?#]\S*)?$/i;

export async function issue(s, { repo: name, number }) {
  const i = await s.get(`${spot(name)}/issues/${number}`);
  const r = await repo(s, name);
  const [sha, talk] = await Promise.all([tip(s, name, r.base), i.comments ? s.get(`${spot(name)}/issues/${number}/comments`) : []]);
  return {
    repo: r.name, number: i.number, pull: !!i.pull_request, title: i.title, by: i.user?.login || "someone", body: i.body, closed: i.state === "closed", hidden: !r.open,
    comments: i.comments, talk: talk.map((c) => ({ by: c.user?.login || "someone", text: c.body })),
    base: r.base, sha,
  };
}
