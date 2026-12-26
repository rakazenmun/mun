import { shrink } from "../output.js";

export const root = "/api/v4";
export const pull = "merge request";
export const mark = "!";
export const as = "oauth2";
export const scopes = "Give it the api scope.";
export const ci = /^\.gitlab(?:-ci\.ya?ml$|\/ci\/)/i;
export const needs = (name) => `${name} didn't let this sign-in do that. A token needs the api scope.`;
export const auth = (token) => ({ "private-token": token });
export const named = (name) => /^[\w.-]+(?:\/[\w.-]+)+$/.test(name) && !name.split("/").some((p) => /^\.+$/.test(p) || p === "-");
// GitLab runs a line like /assign or /merge in the text as the person who sends it, so one an agent wrote is only shown
export const tame = (text) => text.replace(/^([ \t]*)(\/[a-z]\w*)(?=\s|$)/gim, "$1`$2`");
export const link = ({ url }, name, number) => `${url}/${name}/-/merge_requests/${Number(number)}`;
export const issueLink = ({ url }, name, number) => `${url}/${name}/-/issues/${Number(number)}`;

const flat = (x) => (x && typeof x === "object" ? Object.entries(x).map(([k, v]) => (Array.isArray(x) || k === "base" ? flat(v) : `${k} ${flat(v)}`)).join(". ") : String(x ?? ""));
export const said = (out) => (out.error === "insufficient_scope" ? "scope" : flat(out.message ?? out.error_description ?? out.error ?? "").replace(/^\d{3} /, ""));
const id = (name) => encodeURIComponent(name);

export const user = async (s) => (await s.get("/user")).username;

const tidy = (p) => ({ id: p.id, name: p.path_with_namespace, owner: p.namespace?.full_path, open: p.visibility === "public", base: p.default_branch, parent: p.forked_from_project?.path_with_namespace });

export async function repo(s, name) {
  const p = await s.get(`/projects/${id(name)}`);
  const level = Math.max(p.permissions?.project_access?.access_level || 0, p.permissions?.group_access?.access_level || 0);
  return { ...tidy(p), push: level === 0 || level >= 30 };
}

export const tip = async (s, name, branch) => (await s.get(`/projects/${id(name)}/repository/branches/${id(branch)}`)).commit.id;

export async function openFor(s, to, own, branch, base) {
  const list = (await s.get(`/projects/${to.id}/merge_requests?state=opened&source_branch=${id(branch)}&per_page=100`)).filter((m) => m.source_project_id === own.id);
  const m = list.find((m) => m.target_branch === base) || list[0];
  return m && { number: Number(m.iid), title: m.title, base: m.target_branch };
}

export async function create(s, { to, own, branch, base, title, body }, tries = 5) {
  const data = { source_branch: branch, target_branch: base, target_project_id: to.id, title, description: body };
  const m = await s.get(`/projects/${own.id}/merge_requests`, { data }).catch(async (err) => {
    if (!tries || !/source_branch does not exist/.test(err.message)) throw err;
    await new Promise((done) => setTimeout(done, 1000));
    return { iid: await create(s, { to, own, branch, base, title, body }, tries - 1) };
  });
  return Number(m.iid);
}

async function pages(s, path, most = 3) {
  const ask = async (page) => {
    const got = await s.get(`${path}per_page=100&page=${page}`, { raw: true });
    return { list: JSON.parse(got.text), last: Number(got.headers["x-total-pages"]) || page };
  };
  const first = await ask(1);
  const rest = [];
  for (let n = Math.max(2, first.last - most + 2); n <= first.last; n++) rest.push(n);
  return [...first.list, ...(await Promise.all(rest.map(ask))).flatMap((p) => p.list)];
}

// checks
const kinds = { success: "good", canceled: "off", skipped: "skip", manual: "skip" };
const kindOf = (j) => (j.status === "failed" ? (j.allow_failure ? "skip" : "bad") : kinds[j.status] || "run");
const shut = (err) => {
  if (![403, 404].includes(err.status)) throw err;
  return null;
};

async function checksOf(s, p) {
  const pipe = p.head_pipeline;
  const now = pipe && (pipe.sha === p.sha || /^refs\/merge-requests\//.test(pipe.ref)) ? pipe : null;
  const from = `/projects/${pipe?.project_id || p.source_project_id}`;
  const [jobs, others, all] = await Promise.all([
    now && pages(s, `${from}/pipelines/${now.id}/jobs?`).catch(shut),
    now && s.get(`${from}/pipelines/${now.id}/bridges?per_page=100`).catch(shut),
    s.get(`${from}/repository/commits/${p.sha}/statuses?per_page=100`).catch(shut),
  ]);
  const mine = [...(jobs || []), ...(others || [])];
  const twice = (x) => mine.some((j) => j.id === x.id || (!x.target_url && j.name === x.name));
  const list = [
    ...(jobs || []).map((j) => ({ id: `c${j.id}`, name: j.name, kind: kindOf(j), log: `${from}/jobs/${j.id}/trace` })),
    ...(others || []).map((j) => ({ id: `c${j.id}`, name: j.name, kind: kindOf(j), text: j.failure_reason || "" })),
    ...(all || []).filter((x) => !twice(x)).map((x) => ({ id: `s${x.id}`, name: x.name, kind: kindOf(x), text: x.description || "" })),
  ];
  // a broken .gitlab-ci.yml fails before there is a job
  if (now?.status === "failed" && jobs && !list.some((c) => c.kind === "bad")) {
    const lint = now.yaml_errors ? null : await s.get(`${from}/ci/lint?content_ref=${p.sha}`).catch(shut);
    list.push({ id: `p${now.id}`, name: "Pipeline", kind: "bad", text: now.yaml_errors || (lint?.errors || []).join("\n") || "It failed before a job started." });
  }
  return { list, blind: (!!now && !jobs) || (!all && !now) };
}

// talk
async function teamOf(s, project, ids) {
  if (!ids.length) return [];
  const list = await s.get(`/projects/${project}/members/all?per_page=100${ids.slice(0, 80).map((n) => `&user_ids%5B%5D=${n}`).join("")}`).catch(() => []);
  return list.filter((m) => m.access_level >= 30).map((m) => m.id);
}

async function talkOf(s, at, p) {
  const [talks, okay, asked] = await Promise.all([
    pages(s, `${at}/discussions?`),
    s.get(`${at}/approvals`).catch(shut),
    s.get(`${at}/reviewers`).catch(shut),
  ]);
  const list = talks.map((d) => d.notes.filter((n) => !n.system)).filter((notes) => notes.length && !(notes.some((n) => n.resolvable) && notes.every((n) => !n.resolvable || n.resolved)));
  const team = await teamOf(s, p.project_id, [...new Set(list.flat().map((n) => n.author.id))].filter((n) => n !== p.author.id));
  const items = list.map((notes) => {
    const [first] = notes;
    const spot = first.position;
    const line = spot && Number(spot.new_line || spot.old_line);
    return {
      id: `${spot ? "l" : "n"}${notes.at(-1).id}`, at: Date.parse(notes.at(-1).created_at), spot: `note_${first.id}`,
      ...(spot && { path: spot.new_path || spot.old_path, line: spot.head_sha === p.sha ? line : undefined, code: "", from: spot.new_line ? { sha: spot.head_sha, path: spot.new_path, line } : { sha: spot.base_sha, path: spot.old_path, line } }),
      said: notes.map((n) => ({ who: n.author.username, team: n.author.id === p.author.id || team.includes(n.author.id), own: n.author.id === p.author.id, text: String(n.body || "").trim() })),
    };
  });
  const by = (state) => (asked || []).filter((r) => r.state === state).map((r) => r.user.username);
  return { items: items.sort((a, b) => a.at - b.at), yes: [...new Set([...(okay?.approved_by || []).map((a) => a.user.username), ...by("approved")])], no: by("requested_changes") };
}

const states = { merged: "merged", closed: "closed" };

export async function read(s, pr, old) {
  const at = `/projects/${id(pr.repo)}/merge_requests/${Number(pr.number)}`;
  const p = await s.get(at);
  const state = states[p.state] || (p.draft ? "draft" : "open");
  const data = { state, head: p.sha, base: p.target_branch, clash: !!p.has_conflicts, stamp: p.updated_at, checks: [], talk: { items: [], yes: [], no: [] } };
  if (states[state]) return data;
  const [checks, talk] = await Promise.all([checksOf(s, p), old?.stamp === p.updated_at ? old.talk : talkOf(s, at, p)]);
  return { ...data, checks: checks.list, blind: checks.blind, talk };
}

// the runner writes colors, fold marks and times between the lines
export function part(log) {
  const lines = log.split("\n").map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z \d\d[OE][ +]?/, ""));
  const at = (mark) => lines.findIndex((l) => new RegExp(`${mark}:\\d+:(?:step|build)_script`).test(l));
  const [from, to] = [at("section_start"), at("section_end")];
  const mine = from < 0 ? lines : [...lines.slice(from, to < 0 ? undefined : to), ...lines.slice(to < 0 ? lines.length : to).filter((l) => /ERROR: /.test(l))];
  return mine.map((l) => l.replace(/section_(?:start|end):\d+:[\w.-]+(?:\[[^\]]*\])?\r?/g, "").replace(/^\x1b\[0K/, "")).join("\n");
}

export async function log(s, pr, c, most) {
  let missing;
  if (c.log) {
    const got = await s.get(c.log, { raw: true, headers: { accept: "*/*" } }).catch((err) => void (missing = err.status === 404 ? `${s.server.name} doesn't have this log anymore.` : err.message));
    if (got?.text) return { text: shrink(part(got.text), most) };
    missing ||= `${s.server.name} has no log for it.`;
  }
  return { missing, text: shrink(c.text || "", most) };
}

// triggers
export const compare = ({ url }, name, a, b) => `${url}/${name}/-/compare/${a}...${b}`;
const commit = (c) => ({ sha: String(c.id), message: String(c.message ?? ""), author: c.author_name || c.author?.name || "someone" });
export const commits = async (s, name, branch) => (await s.get(`/projects/${id(name)}/repository/commits?per_page=20${branch ? `&ref_name=${id(branch)}` : ""}`)).map(commit);
export const since = async (s, name, was, now) => (await s.get(`/projects/${id(name)}/repository/compare?from=${id(was)}&to=${id(now)}`)).commits.map(commit);
export const issues = async (s, name) => (await s.get(`/projects/${id(name)}/issues?state=all&order_by=created_at&sort=desc&per_page=100`)).map((i) => ({ number: i.iid, title: i.title, body: i.description, user: i.author?.username || "someone" }));

// GitLab sends the secret as it is, with no signature
export const proof = (headers, secret) => [String(headers["x-gitlab-token"] || ""), secret];
export function heard(headers, p) {
  if (p.object_kind === "push") return { push: { branch: String(p.ref || "").replace("refs/heads/", ""), commits: (p.commits || []).map(commit), total: p.total_commits_count, from: /^0+$/.test(p.before || "0") ? "" : p.before, to: String(p.after || "") } };
  const i = p.object_attributes;
  return p.object_kind === "issue" && i?.action === "open" ? { issue: { number: Number(i.iid), title: i.title, body: i.description, user: p.user?.username || "someone" } } : {};
}

// issues
export const issuePath = /^\/?((?:(?!-\/)[\w.-]+\/)+(?!-\/)[\w.-]+)\/(?:-\/)?(issues|work_items|merge_requests)\/(\d{1,9})(?:[/?#]\S*)?$/i;

export async function issue(s, { repo: name, number }) {
  const at = `/projects/${id(name)}`;
  const i = await s.get(`${at}/issues/${number}`);
  const p = tidy(await s.get(at));
  const [sha, talk] = await Promise.all([
    tip(s, name, p.base),
    // GitLab only shows comments to someone who is signed in
    i.user_notes_count && s.token ? s.get(`${at}/issues/${number}/notes?sort=desc&order_by=created_at&per_page=100`) : [],
  ]);
  const notes = talk.filter((n) => !n.system);
  return {
    repo: p.name, number: i.iid, title: i.title, by: i.author?.username || "someone", body: i.description, closed: i.state === "closed", hidden: i.confidential || !p.open,
    comments: i.user_notes_count, talk: notes.map((n) => ({ by: n.author.username, text: n.body })).reverse(),
    base: p.base, sha,
  };
}
