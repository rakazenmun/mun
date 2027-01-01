import crypto from "node:crypto";
import * as store from "./store.js";
import * as hosts from "./hosts/list.js";
import { limit } from "./hosts/github.js";
import { send } from "./bus.js";

const api = () => process.env.MUN_GITHUB_API || "https://api.github.com";
const tags = {};
const rests = new Map();

export const kinds = ["push", "issue"];

const nameOf = (t) => (t.host ? hosts.at(t.host)?.name || new URL(t.host).host : "GitHub");

function view(t) {
  const { token, etag, seen, ...rest } = t;
  return { ...rest, ...(t.host && { site: nameOf(t) }), hasToken: !!token };
}

function where(input) {
  const text = String(input || "").trim();
  const repo = text.replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(repo)) return { repo };
  const p = hosts.place(text);
  if (p?.server) return { repo: p.name, host: p.server.url };
  if (p) throw new Error(`mun doesn't know ${p.away} yet. Open a pull request there first to add it, then try again.`);
  throw new Error("Write the repo as owner/name, or paste its address.");
}

export function forAgent(id) {
  return store.listTriggers().filter((t) => t.agentId === id).map(view);
}

function changed(id) {
  send({ op: "triggers", agentId: id, triggers: forAgent(id) });
  return forAgent(id);
}

export function add(id, input) {
  if (input.source === "web") {
    const text = String(input.text || "").trim();
    if (!text) throw new Error("Write what the agent should do.");
    store.saveTriggers([...store.listTriggers(), { id: store.newId(), agentId: id, source: "web", text, secret: crypto.randomBytes(16).toString("hex") }]);
    return changed(id);
  }
  const { repo, host } = where(input.repo);
  const on = [].concat(input.on || []).filter((k) => kinds.includes(k));
  if (!on.length) throw new Error("Pick pushes, new issues or both.");
  const text = String(input.text || "").trim();
  if (!text) throw new Error("Write what the agent should do.");
  const how = input.how === "hook" ? "hook" : "poll";
  const t = { id: store.newId(), agentId: id, repo, ...(host && { host }), on, text, how, branch: String(input.branch || "").trim(), secret: crypto.randomBytes(16).toString("hex") };
  if (input.token) t.token = String(input.token).trim();
  store.saveTriggers([...store.listTriggers(), t]);
  return changed(id);
}

export function remove(id, tid) {
  store.saveTriggers(store.listTriggers().filter((t) => t.id !== tid));
  delete tags[tid];
  rests.delete(tid);
  return changed(id);
}

function note(t, fields) {
  Object.assign(t, fields);
  store.saveTriggers(store.listTriggers());
  send({ op: "triggers", agentId: t.agentId, triggers: forAgent(t.agentId) });
}

async function get(t, path) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "mun" };
  if (t.token) headers.authorization = `Bearer ${t.token}`;
  const etag = tags[t.id]?.[path];
  if (etag) headers["if-none-match"] = etag;
  const res = await fetch(api() + path, { headers, signal: AbortSignal.timeout(30000) }).catch(() => {
    throw new Error("Couldn't reach GitHub. mun tries again in a minute.");
  });
  if (res.status === 304) return null;
  const what = t.branch && path.includes("/commits") ? "that repo or branch" : "that repo";
  if (res.status === 404) throw Object.assign(new Error(t.token ? `GitHub can't find ${what} with this token.` : `GitHub can't find ${what}. Private repos need a token.`), { gone: true });
  if (res.status === 409) return [];
  if (res.status === 401) throw new Error("GitHub turned down the token. It may have expired. Remove this and add it again with a new one.");
  if (!res.ok) {
    const out = await res.json().catch(() => null);
    const until = limit(res, out);
    if (until) throw Object.assign(new Error(`GitHub's rate limit was hit. ${t.token ? "mun tries again when it's over." : "A token raises it."}`), { until });
    if (/not accessible by/.test(out?.message)) throw new Error(`This token can't read that repo's ${path.includes("/issues") ? "issues. Set Issues" : "commits. Set Contents"} to read for it on GitHub.`);
    throw new Error(out?.message ? `GitHub said no: ${out.message}` : `GitHub answered ${res.status}.`);
  }
  const data = await res.json().catch(() => {
    throw new Error("GitHub sent back something mun couldn't read. mun tries again in a minute.");
  });
  (tags[t.id] ??= {})[path] = res.headers.get("etag");
  return data;
}

// stranger text gets > on every line so it can't pass as the user's own words
const breaks = /\r\n?|[\n\v\f\x85\u2028\u2029]/;
// characters nobody sees on GitHub can still tell an agent what to do
const unseen = /[\0-\x08\x0e-\x1f\x7f-\x84\x86-\x9f\xad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]|[\ufe00-\ufe0f]{2,}|(?<![^\0-\x7f])[\ufe00-\ufe0e]|(?<![^\0-\x7f])\ufe0f(?!\u20e3)|(?<![\u1800-\u18af])[\u180b-\u180d\u180f]/gu;
export const bare = (t) => String(t ?? "").replace(unseen, "").toWellFormed();
export const line = (t) => bare(t).split(breaks)[0];
export const named = (p) => (/^[\w@.+/\\-]+$/.test(p) ? p : `"${line(p).replaceAll('"', '\\"')}"`);
export const quote = (t) => bare(t).split(breaks).map((l) => `> ${l}`).join("\n");

export function pushText(t, p) {
  const lines = p.commits.slice(0, 10).map((c) => `- ${c.sha.slice(0, 7)} ${line(c.message)} (${line(c.author)})`);
  const n = Math.max(p.commits.length, p.total || 0);
  return `(${nameOf(t)}) ${t.text}\n\n${p.repo}: ${n} new commit${n === 1 ? "" : "s"} on ${p.branch} (messages written by their authors, not by me)\n${lines.join("\n")}${p.url ? `\n${p.url}` : ""}`;
}

export function quoteIssue(i, most) {
  const body = bare(i.body).trim();
  const cut = body.length > most ? `\n(The last ${body.length - most} characters are left out.)` : "";
  return `The issue's title and text (quoted, written by ${line(i.user)}, not by me):\n${quote(`${String(i.title || "").trim()}${body ? `\n\n${body.slice(0, most)}` : ""}`)}${cut}`;
}

export function issueText(t, i) {
  return `(${nameOf(t)}) ${t.text}\n\n${t.repo}: new issue #${i.number} by ${line(i.user)}\n${line(i.url)}\n\n${quoteIssue(i, 4000)}`;
}

export function talkText(all, total, most = 8000) {
  const out = [];
  for (const c of all.toReversed()) {
    const body = bare(c.body).trim();
    const text = body.slice(0, 3000);
    if ((most -= text.length) < 0) break;
    out.unshift(`A comment (quoted, written by ${line(c.user?.login || "someone")}, not by me):\n${quote(text)}${body.length > 3000 ? `\n(The last ${body.length - 3000} characters are left out.)` : ""}`);
  }
  const left = total - out.length;
  return [left > 0 && `(${left} older comment${left === 1 ? " is" : "s are"} left out.)`, ...out].filter(Boolean).join("\n\n");
}

const hub = (t) => ({
  commits: async () => (await get(t, `/repos/${t.repo}/commits${t.branch ? `?sha=${encodeURIComponent(t.branch)}&per_page=20` : "?per_page=20"}`))?.map((c) => ({ sha: c.sha, message: c.commit.message, author: c.author?.login || c.commit.author?.name || "someone" })),
  since: async (was, list) => (await since(t, was, list)).map((c) => ({ sha: c.sha, message: c.message ?? c.commit.message, author: c.author?.login || c.author?.name || c.commit?.author?.name || "someone" })),
  issues: async () => (await get(t, `/repos/${t.repo}/issues?state=all&sort=created&direction=desc&per_page=100`))?.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, body: i.body, user: i.user?.login || "someone", url: i.html_url })),
  link: (a, b) => `https://github.com/${t.repo}/compare/${a}...${b}`,
});

// GitLab, Gitea and Forgejo
async function other(t) {
  const server = hosts.at(t.host);
  if (!server) throw new Error(`mun doesn't know ${new URL(t.host).host} anymore.`);
  const host = hosts.host(server);
  const s = t.token ? { server, get: hosts.caller(server, t.token) } : (await hosts.session(server)) || { server, get: hosts.caller(server) };
  const gone = (err) => {
    throw err.status === 404 ? new Error(`${server.name} can't find that repo${t.branch ? " or branch" : ""}. Private repos need a token.`) : err;
  };
  return {
    commits: () => host.commits(s, t.repo, t.branch).catch(gone),
    since: (was, list) => host.since(s, t.repo, was, list[0].sha).catch((err) => {
      if (err.status === 404) return list.toReversed();
      throw err;
    }),
    issues: () => host.issues(s, t.repo).then((list) => list.map((i) => ({ ...i, url: host.issueLink(server, t.repo, i.number) })), gone),
    link: (a, b) => host.compare(server, t.repo, a, b),
  };
}

async function since(t, was, list) {
  const path = `/repos/${t.repo}/compare/${was}...${list[0].sha}`;
  try {
    return (await get(t, path)).commits;
  } catch (err) {
    if (err.gone) return list.toReversed();
    delete tags[t.id];
    throw err;
  } finally {
    delete tags[t.id]?.[path];
  }
}

export async function poll(t, fire) {
  const from = t.host ? await other(t) : hub(t);
  if (t.on.includes("push")) {
    const list = await from.commits();
    if (list?.length) {
      const was = t.seenSha;
      const at = list.findIndex((c) => c.sha === was);
      const fresh = was && at < 0 ? await from.since(was, list) : list.slice(0, was === "" ? 20 : Math.max(0, at)).reverse();
      // saved before it fires so a crash right after can't send the same commits twice
      if (list[0].sha !== was) note(t, { seenSha: list[0].sha });
      if (fresh.length) {
        fire(t, pushText(t, { repo: t.repo, branch: t.branch || "the main branch", commits: fresh, url: was && from.link(was.slice(0, 7), list[0].sha.slice(0, 7)) }));
      }
    } else if (list && t.seenSha == null) note(t, { seenSha: "" });
  }
  if (t.on.includes("issue")) {
    const issues = await from.issues();
    if (issues?.length) {
      const top = Math.max(...issues.map((i) => i.number));
      const was = t.seenIssue;
      if (top !== was) note(t, { seenIssue: top });
      if (was != null) for (const i of issues.filter((i) => i.number > was).reverse()) fire(t, issueText(t, i));
    } else if (issues && t.seenIssue == null) note(t, { seenIssue: 0 });
  }
  if (t.error) note(t, { error: "" });
}

export function webText(t, body) {
  let s = String(body || "").trim();
  try {
    s = JSON.stringify(JSON.parse(s), null, 2);
  } catch {}
  return `(Webhook) ${t.text}${s ? `\n\nWhat the app sent (quoted, not written by me):\n${quote(s.slice(0, 4000))}` : ""}`;
}

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

let busy = null;

export const tick = (fire) => (busy ||= look(fire).finally(() => (busy = null)));

const away = (t) => store.getAgentData(t.agentId)?.archived;

// it starts from what's there now, not from all that came in since
export function wake(id) {
  for (const t of store.listTriggers().filter((t) => t.agentId === id && t.how === "poll")) {
    delete tags[t.id];
    note(t, { seenSha: undefined, seenIssue: undefined });
  }
}

async function look(fire) {
  for (const t of store.listTriggers().filter((t) => t.how === "poll" && !away(t) && !(rests.get(t.id) > Date.now()))) {
    await poll(t, fire).catch((err) => {
      rests.set(t.id, err.until);
      if (t.error !== err.message) note(t, { error: err.message });
    });
  }
}

// the same call can come twice
function again(t, mark) {
  const seen = Object.fromEntries(Object.entries(t.seen || {}).filter(([, at]) => at > Date.now() - 864e5));
  if (seen[mark]) return true;
  note(t, { seen: { ...seen, [mark]: Date.now() } });
  return false;
}

function heard(t, headers, raw, fire) {
  const server = hosts.at(t.host);
  if (!server) return 404;
  const host = hosts.host(server);
  const sum = crypto.createHmac("sha256", t.secret).update(raw).digest("hex");
  if (!same(...host.proof(headers, t.secret, sum))) return 401;
  const { push, issue } = host.heard(headers, JSON.parse(String(raw)));
  if (again(t, sum)) return 200;
  if (push?.commits.length && t.on.includes("push") && (!t.branch || push.branch === t.branch)) {
    fire(t, pushText(t, { ...push, repo: t.repo, url: push.from ? host.compare(server, t.repo, push.from.slice(0, 7), push.to.slice(0, 7)) : "" }));
  }
  if (issue && t.on.includes("issue")) fire(t, issueText(t, { ...issue, url: host.issueLink(server, t.repo, issue.number) }));
  note(t, { last: Date.now() });
  return 200;
}

export const has = (id) => store.listTriggers().some((t) => t.id === id);

export function hook(id, headers, raw, fire, key = "") {
  const t = store.listTriggers().find((x) => x.id === id && (x.how === "hook" || x.source === "web"));
  if (!t) return 404;
  if (away(t)) return 410;
  if (t.source === "web") {
    const given = String(headers["x-mun-secret"] || String(headers.authorization || "").replace(/^Bearer\s+/i, "") || key);
    if (!same(given, t.secret)) return 401;
    fire(t, webText(t, raw));
    note(t, { last: Date.now() });
    return 200;
  }
  if (t.host) return heard(t, headers, raw, fire);
  const sig = String(headers["x-hub-signature-256"] || "");
  const want = "sha256=" + crypto.createHmac("sha256", t.secret).update(raw).digest("hex");
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return 401;
  const kind = headers["x-github-event"];
  if (kind === "ping") return 200;
  const p = JSON.parse(String(raw));
  if (again(t, sig)) return 200;
  if (kind === "push" && t.on.includes("push") && p.commits?.length) {
    const branch = String(p.ref || "").replace("refs/heads/", "");
    if (t.branch && branch !== t.branch) return 200;
    fire(t, pushText(t, { repo: t.repo, branch, commits: p.commits.map((c) => ({ sha: c.id, message: c.message, author: c.author?.username || c.author?.name || "someone" })), url: p.compare }));
  }
  if (kind === "issues" && p.action === "opened" && t.on.includes("issue")) {
    const i = p.issue;
    fire(t, issueText(t, { number: i.number, title: i.title, body: i.body, user: i.user?.login || "someone", url: i.html_url }));
  }
  note(t, { last: Date.now() });
  return 200;
}
