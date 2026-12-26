import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "../store.js";
import { where } from "../clis.js";
import { plain, shrink } from "../output.js";

const run = promisify(execFile);
const MINUTE = 60e3;
export const pull = "pull request";
export const mark = "#";
export const as = "x-access-token";
export const api = () => process.env.MUN_GITHUB_API || "https://api.github.com";
export const site = () => process.env.MUN_GITHUB_GIT || "https://github.com";
export const ci = /^\.github\/(workflows|actions)\//i;
export const needs = () => "GitHub didn't let this sign-in do that. A token needs Contents and Pull requests set to read and write for this repo.";
export const named = (name) => /^[\w.-]+\/[\w.-]+$/.test(name);
export const nameIn = (url) => /^(?:https?:\/\/(?:[^@/]+@)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?(?:[^@/]+@)?github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1];

// sign in
export async function signed() {
  const token = store.load("github.json", {}).token;
  if (token) return { token, saved: true };
  const bin = where("gh");
  const found = bin && (await run(bin, ["auth", "token", "--hostname", "github.com"], { timeout: 10000, windowsHide: true }).then((r) => r.stdout.trim(), () => ""));
  if (!found) return null;
  store.hide("gh", [found]);
  return { token: found, saved: false };
}

export async function signIn(input) {
  const token = String(input || "").trim();
  if (!/^[\w.-]{20,}$/.test(token)) throw new Error("That doesn't look like a GitHub token. It starts with github_pat_ or ghp_.");
  const me = await hub(token, "/user").catch((err) => {
    throw err.status === 401 ? new Error("GitHub turned down this token.") : err;
  });
  store.save("github.json", { token });
  return { login: me.login };
}

export const signOut = () => store.save("github.json", {});

// github
export function limit({ status, headers }, out) {
  const wait = Number(headers.get("retry-after"));
  const none = headers.get("x-ratelimit-remaining") === "0";
  if (![403, 429].includes(status) || (status === 403 && !wait && !none && !/rate limit/i.test(out?.message))) return 0;
  return wait ? Date.now() + wait * 1000 : (none && Number(headers.get("x-ratelimit-reset")) * 1000) || Date.now() + MINUTE;
}

export async function hub(token, url, data, kept) {
  const old = kept?.get(url);
  const res = await fetch(api() + url, {
    method: data ? "POST" : "GET",
    headers: { accept: "application/vnd.github+json", "user-agent": "mun", ...(token && { authorization: `Bearer ${token}` }), ...(data && { "content-type": "application/json" }), ...(old && { "if-none-match": old.tag }) },
    body: data && JSON.stringify(data),
    redirect: data ? "error" : "follow",
    signal: AbortSignal.timeout(30000),
  }).catch(() => {
    throw new Error("Couldn't reach GitHub. Check your internet, then try again.");
  });
  if (res.status === 304) return old.out;
  const out = await res.json().catch(() => ({}));
  const tag = res.headers.get("etag");
  if (res.ok && kept && tag) kept.set(url, { tag, out });
  if (res.ok) return out;
  if (res.status === 401) throw Object.assign(new Error("GitHub turned down the sign-in."), { status: 401 });
  const until = limit(res, out);
  if (until) throw Object.assign(new Error("GitHub's rate limit was hit. Try again in a few minutes."), { status: 429, until });
  if (/not accessible by/.test(out.message)) throw Object.assign(new Error(needs()), { status: 403 });
  const why = [out.message, ...(out.errors || []).map((e) => e.message)].filter(Boolean).join(". ");
  throw Object.assign(new Error(`GitHub said no: ${why || res.status}`), { status: res.status });
}

// pull requests
export const link = (server, repo, number) => `https://github.com/${repo}/pull/${Number(number)}`;
export const user = async (s) => (await hub(s.token, "/user")).login;

const tidy = (r) => r && { name: r.full_name, owner: r.owner.login, open: r.private === false, push: r.permissions?.push !== false, up: tidy(r.parent), parent: r.parent?.full_name };
export const repo = async (s, name) => tidy(await hub(s.token, `/repos/${name}`));

const headOf = (to, own, branch) => (to.name === own.name ? branch : `${own.owner}:${branch}`);

export async function openFor(s, to, own, branch, base) {
  const pulls = await hub(s.token, `/repos/${to.name}/pulls?state=open&head=${encodeURIComponent(`${own.owner}:${branch}`)}`);
  const p = pulls.find((p) => p.base.ref === base) || pulls[0];
  return p && { number: p.number, title: p.title, base: p.base.ref };
}

export const create = async (s, { to, own, branch, base, title, body }) => (await hub(s.token, `/repos/${to.name}/pulls`, { title, body, head: headOf(to, own, branch), base })).number;

const threads = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(last:100){nodes{isResolved comments(first:1){nodes{databaseId}}}}}}}";

const team = ["OWNER", "MEMBER", "COLLABORATOR"];

const shut = (err) => {
  if (![403, 404].includes(err.status)) throw err;
  return null;
};

async function pages(get, url, key) {
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const got = await get(`${url}per_page=100&page=${page}`);
    const list = key ? got[key] : got;
    out.push(...list);
    if (list.length < 100) break;
  }
  return out;
}

const kinds = { success: "good", neutral: "good", skipped: "skip", cancelled: "off", stale: "off" };
const kindOf = (c) => (c.status !== "completed" ? "run" : kinds[c.conclusion] || "bad");

async function fromActions(get, sha) {
  const { workflow_runs: runs } = await get(`/actions/runs?head_sha=${sha}&per_page=50`);
  const jobs = await Promise.all(runs.map((r) => get(`/actions/runs/${r.id}/jobs?per_page=100`)));
  return jobs.flatMap((j) => j.jobs).map((j) => ({ id: `c${j.id}`, name: j.name, kind: kindOf(j), log: true }));
}

async function checksOf(get, sha) {
  const runs = await pages(get, `/commits/${sha}/check-runs?`, "check_runs").then(
    (list) => list.map((c) => ({ id: `c${c.id}`, name: c.name, kind: kindOf(c), log: c.app?.slug === "github-actions", notes: c.output?.annotations_count, text: [c.output?.title, c.output?.summary].filter(Boolean).join("\n\n") })),
    (err) => (shut(err), fromActions(get, sha).catch(shut)),
  );
  const all = await get(`/commits/${sha}/status?per_page=100`).catch(shut);
  const states = (all?.statuses || []).map((s) => ({ id: `s${s.id}`, name: s.context, kind: { success: "good", pending: "run" }[s.state] || "bad", text: s.description || "" }));
  return { list: [...(runs || []), ...states], blind: !runs || !all };
}

async function talkOf(get, token, pr, p) {
  const last = Math.ceil(p.comments / 100);
  const [reviews, lines, ...notes] = await Promise.all([
    pages(get, `/pulls/${pr.number}/reviews?`),
    p.review_comments ? pages(get, `/pulls/${pr.number}/comments?sort=created&direction=desc&`) : [],
    ...[last - 1, last].filter((n) => n > 0).map((n) => get(`/issues/${pr.number}/comments?per_page=100&page=${n}`)),
  ]);
  const [o, r] = pr.repo.split("/");
  const done = lines.length ? await hub(token, "/graphql", { query: threads, variables: { o, r, n: pr.number } }).catch(() => null) : null;
  const solved = new Set((done?.data?.repository?.pullRequest?.reviewThreads.nodes || []).filter((t) => t.isResolved).map((t) => t.comments.nodes[0]?.databaseId));
  const by = (c) => ({ who: c.user?.login || "someone", team: team.includes(c.author_association) || c.user?.id === p.user?.id, own: c.user?.id === p.user?.id, text: String(c.body || "").trim() });
  const out = [];
  const roots = new Map();
  for (const c of lines.toReversed()) {
    const root = c.in_reply_to_id || c.id;
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push(c);
  }
  for (const [root, all] of roots) {
    if (solved.has(root)) continue;
    const said = all.map(by);
    out.push({ id: `l${all.at(-1).id}`, at: Date.parse(all.at(-1).created_at), spot: `discussion_r${root}`, path: all[0].path, line: all[0].line, code: String(all[0].diff_hunk || "").split("\n").slice(-4).join("\n"), said });
  }
  for (const v of reviews) if (v.body?.trim() && v.state !== "PENDING") out.push({ id: `r${v.id}`, at: Date.parse(v.submitted_at), spot: `pullrequestreview-${v.id}`, said: [by(v)] });
  for (const c of notes.flat()) out.push({ id: `n${c.id}`, at: Date.parse(c.created_at), spot: `issuecomment-${c.id}`, said: [by(c)] });
  const votes = new Map(reviews.filter((v) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(v.state)).map((v) => [v.user?.login || "someone", v.state]));
  const who = (state) => [...votes].filter(([, s]) => s === state).map(([name]) => name);
  return { items: out.sort((a, b) => a.at - b.at), yes: who("APPROVED"), no: who("CHANGES_REQUESTED") };
}

export async function read({ token, kept }, pr, old) {
  const get = (url) => hub(token, `/repos/${pr.repo}${url}`, null, kept);
  const p = await get(`/pulls/${pr.number}`);
  const state = p.merged ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "open";
  const data = { state, head: p.head.sha, base: p.base.ref, clash: p.mergeable === false, stamp: p.updated_at, checks: [], talk: { items: [], yes: [], no: [] } };
  if (["merged", "closed"].includes(state)) return data;
  const [checks, talk] = await Promise.all([checksOf(get, p.head.sha), old?.stamp === p.updated_at ? old.talk : talkOf(get, token, pr, p)]);
  return { ...data, checks: checks.list, blind: checks.blind, talk };
}

// what a failed check printed
const stamp = /^\uFEFF?(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\S*Z ?/;
const blue = "\x1b[36;1m";

export function part(log, step) {
  let lines = log.split(/\r?\n/);
  if (step?.started_at && step.completed_at) {
    const [from, to] = [step.started_at, step.completed_at].map((t) => t.slice(0, 19));
    const inside = lines.filter((l) => {
      const at = stamp.exec(l)?.[1];
      return at >= from && at <= to;
    });
    if (inside.length) lines = inside;
  }
  lines = lines.map((l) => l.replace(stamp, ""));
  const end = lines.findLastIndex((l) => l.startsWith("##[error]"));
  if (end >= 0) lines = lines.slice(Math.max(0, lines.findLastIndex((l, i) => i <= end && l.startsWith("##[group]Run "))), end + 1);
  if (lines[0]?.startsWith("##[group]Run ")) {
    const head = lines.splice(0, lines.indexOf("##[endgroup]") + 1 || 1);
    const ran = head.filter((l) => l.startsWith(blue));
    lines.unshift(...(ran.length ? ran.map((l) => `$ ${plain(l)}`) : [head[0].slice(9)]));
  }
  return lines.filter((l) => l !== "##[endgroup]").map((l) => l.replace(/^##\[error\]/, "Error: ").replace(/^##\[\w+\]/, "")).join("\n");
}

async function logOf(token, repo, id) {
  const ask = (url, headers) => fetch(url, { headers: { "user-agent": "mun", ...headers }, redirect: "manual", signal: AbortSignal.timeout(MINUTE) }).catch(() => {
    throw new Error("Couldn't reach GitHub.");
  });
  let res = await ask(`${api()}/repos/${repo}/actions/jobs/${id}/logs`, { authorization: `Bearer ${token}` });
  const to = res.headers.get("location");
  if (to) res = await ask(to);
  if (!res.ok) throw new Error(res.status === 403 ? "This sign-in can't read logs. A token needs Actions set to read." : "GitHub doesn't have this log anymore.");
  const parts = [];
  let size = 0;
  for await (const d of res.body) {
    parts.push(d);
    size += d.length;
    while (size > 30e6 && parts.length > 1) size -= parts.shift().length;
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function log({ token }, { repo }, c, most) {
  const get = (url) => hub(token, `/repos/${repo}${url}`);
  const id = c.id.slice(1);
  let missing;
  if (c.log) {
    const { steps = [] } = await get(`/actions/jobs/${id}`).catch(() => ({}));
    const step = steps.find((s) => ["failure", "timed_out", "cancelled"].includes(s.conclusion));
    const log = await logOf(token, repo, id).catch((err) => void (missing = err.message));
    if (log) return { step: step?.name, text: shrink(part(log, step), most) };
  }
  const marks = c.notes ? await get(`/check-runs/${id}/annotations?per_page=20`).catch(() => []) : [];
  return { missing, text: shrink([c.text, ...marks.map((m) => `${m.path}:${m.start_line}: ${m.message}`)].filter(Boolean).join("\n"), most) };
}

