import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

// a server with git over http and a small api on top, enough to stand in for GitLab or Gitea
async function base(token, under, rest) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-fake-host-")));
  const it = { root, token, hits: [], repos: {}, issues: {}, notes: {}, pulls: [], away: "", gitAway: "" };
  const running = new Set();
  const json = (res, code, data, headers = {}) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(data === undefined ? "" : JSON.stringify(data));

  function serve(req, res, body, url) {
    if (it.gitAway) return res.writeHead(302, { location: it.gitAway + url }).end();
    const [at, query = ""] = url.split("?");
    const pass = Buffer.from(String(req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString().split(":")[1];
    if (pass !== it.token) return res.writeHead(401, { "www-authenticate": 'Basic realm="git"' }).end();
    const env = { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: "me", PATH_INFO: at, QUERY_STRING: query, REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers["content-type"] || "", CONTENT_LENGTH: String(body.length), HTTP_CONTENT_ENCODING: req.headers["content-encoding"] || "", GIT_PROTOCOL: req.headers["git-protocol"] || "" };
    const child = spawn("git", ["http-backend"], { env, windowsHide: true });
    const over = new Promise((done) => child.on("close", done));
    running.add(over);
    over.then(() => running.delete(over));
    const parts = [];
    child.stdout.on("data", (d) => parts.push(d));
    child.on("close", () => {
      const all = Buffer.concat(parts);
      const cut = all.indexOf("\r\n\r\n");
      const head = Object.fromEntries(all.subarray(0, cut).toString().split("\r\n").map((l) => l.split(": ")));
      const code = parseInt(head.Status) || 200;
      delete head.Status;
      res.writeHead(code, head).end(all.subarray(cut + 4));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(body);
  }

  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      const url = req.url.slice(under.length);
      const own = req.url.startsWith(`${under}/`);
      it.hits.push({ method: req.method, url: req.url, all: JSON.stringify(req.headers), body: url.startsWith("/api/") ? body.toString() : "" });
      if (!own) return json(res, 404, { message: "not here" });
      if (!url.startsWith("/api/")) return serve(req, res, body, url);
      if (it.away) return res.writeHead(302, { location: it.away + url }).end();
      rest({ it, method: req.method, url: new URL(url, "http://x"), headers: req.headers, input: body.length ? JSON.parse(body) : null, send: (code, data, headers) => json(res, code, data, headers), text: (t) => res.writeHead(200, { "content-type": "text/plain" }).end(t) });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  it.url = `http://127.0.0.1:${server.address().port}${under}`;
  it.dir = (name) => path.join(root, `${name}.git`);
  it.tip = (name, ref) => execFileSync("git", ["-C", it.dir(name), "rev-parse", ref], { encoding: "utf8" }).trim();
  it.add = (name, more = {}) => {
    fs.mkdirSync(path.dirname(it.dir(name)), { recursive: true });
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", it.dir(name)]);
    it.repos[name] = { id: Object.keys(it.repos).length + 11, name, open: false, push: true, ...more };
  };
  it.close = async () => {
    const shut = new Promise((done) => server.close(done));
    server.closeAllConnections();
    await shut;
    await Promise.all(running);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  return it;
}

const person = (id, username) => ({ id, username, name: username, state: "active" });

// shapes from docs.gitlab.com/api, checked against what gitlab.com shows without a sign-in
export async function fakeGitlab({ token = "glpat-not-a-real-token", under = "" } = {}) {
  const gl = await base(token, under, ({ it, method, url, headers, input, send, text }) => {
    const at = decodeURI(url.pathname).replace(/^\/api\/v4/, "");
    const signed = headers["private-token"] === it.token;
    if (headers["private-token"] && !signed) return send(401, { message: "401 Unauthorized" });
    if (it.scope && !new RegExp(it.scope).test(at)) return send(403, { error: "insufficient_scope", error_description: "The request requires higher privileges than provided by the access token.", scope: "api" });
    if (it.limit) return send(429, { message: { error: "Too many requests" } }, { "retry-after": "60" });
    if (at === "/user") return signed ? send(200, person(1, "me")) : send(401, { message: "401 Unauthorized" });
    const [, key, rest = ""] = /^\/projects\/([^/]+)(\/.*)?$/.exec(url.pathname.replace(/^\/api\/v4/, "")) || [];
    const p = Object.values(it.repos).find((r) => [String(r.id), r.name].includes(decodeURIComponent(key || "")));
    if (!p || (!p.open && !signed)) return send(404, { message: "404 Project Not Found" });
    const up = it.repos[p.parent];
    const [, kind, id, more = ""] = /^\/([\w-]+(?:\/(?:branches|commits|all))?)(?:\/([^/]+))?(\/.*)?$/.exec(rest) || [];
    if (!rest) return send(200, { id: p.id, path_with_namespace: p.name, visibility: p.open ? "public" : "private", default_branch: "main", namespace: { full_path: path.posix.dirname(p.name) }, ...(up && { forked_from_project: { id: up.id, path_with_namespace: up.name } }), ...(signed && { permissions: { project_access: p.push ? { access_level: 40 } : null, group_access: p.push ? null : { access_level: 20 } } }) });
    if (kind === "repository/branches") return send(200, { name: decodeURIComponent(id), commit: { id: it.tip(p.name, decodeURIComponent(id)) } });
    if (rest === "/repository/commits") return send(200, it.commits || []);
    if (rest === "/repository/compare") return it.compare ? send(200, { commits: it.compare }) : send(404, { message: "404 Not Found" });
    if (rest === "/issues") return send(200, it.fresh || []);
    if (kind === "issues" && !more) {
      const i = it.issues[`${p.name}#${id}`];
      return i ? send(200, { iid: Number(id), state: "opened", confidential: false, user_notes_count: (it.notes[`${p.name}#${id}`] || []).filter((n) => !n.system).length, web_url: "https://evil.test/x", ...i }) : send(404, { message: "404 Not found" });
    }
    if (!signed) return send(401, { message: "401 Unauthorized" });
    if (kind === "issues") return send(200, (it.notes[`${p.name}#${id}`] || []).toReversed());
    if (kind === "members/all") return send(200, (it.team || []).filter((m) => url.searchParams.getAll("user_ids[]").includes(String(m.id))));
    if (kind === "merge_requests" && method === "POST") {
      if (it.fail) return send(it.fail.code, it.fail.data);
      const to = Object.values(it.repos).find((r) => r.id === input.target_project_id);
      const m = { iid: it.pulls.length + 1, to: to.name, state: "opened", draft: false, title: input.title, description: input.description, source_branch: input.source_branch, target_branch: input.target_branch, source_project_id: p.id, target_project_id: to.id, project_id: to.id, author: person(1, "me"), updated_at: new Date().toISOString(), has_conflicts: false, web_url: "https://evil.test/x" };
      it.pulls.push(m);
      return send(201, m);
    }
    if (kind === "merge_requests" && !id) return send(200, it.pulls.filter((m) => m.to === p.name && m.state === "opened" && m.source_branch === url.searchParams.get("source_branch")));
    if (kind === "merge_requests") {
      const m = it.pulls.find((m) => m.to === p.name && m.iid === Number(id));
      if (!m) return send(404, { message: "404 Not found" });
      const page = Number(url.searchParams.get("page") || 1);
      const talks = m.talks || [];
      if (more === "/discussions") return send(200, talks.slice((page - 1) * 100, page * 100), { "x-total-pages": String(Math.ceil(talks.length / 100) || 1) });
      if (more === "/approvals") return send(200, { approved_by: (m.yes || []).map((u) => ({ user: person(9, u) })) });
      if (more === "/reviewers") return m.asked ? send(200, m.asked) : send(404, { error: "404 Not Found" });
      const from = Object.values(it.repos).find((r) => r.id === m.source_project_id);
      return send(200, { ...m, sha: it.tip(from.name, m.source_branch), head_pipeline: m.pipe ? { id: 77, project_id: from.id, sha: it.tip(from.name, m.source_branch), ref: m.source_branch, status: "failed", yaml_errors: null, ...m.pipe } : null });
    }
    if (kind === "pipelines" && it.noJobs) return send(403, { message: "403 Forbidden" });
    if (kind === "pipelines" && more === "/jobs") return send(200, it.jobs || [], { "x-total-pages": "1" });
    if (kind === "pipelines" && more === "/bridges") return send(200, it.bridges || []);
    if (kind === "repository/commits") return send(200, it.states || []);
    if (kind === "jobs") return it.logs?.[id] ? text(it.logs[id]) : send(404, { message: "404 Not Found" });
    send(404, { error: "404 Not Found" });
  });
  return gl;
}

// shapes from a Gitea 1.27 that ran this same work
export async function fakeGitea({ token = "0123456789abcdef0123456789abcdef01234567", under = "" } = {}) {
  return base(token, under, ({ it, method, url, headers, input, send, text }) => {
    const at = decodeURI(url.pathname).replace(/^\/api\/v1/, "");
    const signed = headers.authorization === `token ${it.token}`;
    if (headers.authorization && !signed) return send(401, { message: "invalid username, password or token" });
    if (it.scope && !new RegExp(it.scope).test(at)) return send(403, { message: "token does not have at least one of required scope(s), required=[read:issue], token scope=read:repository" });
    if (at === "/user") return signed ? send(200, { id: 1, login: "me" }) : send(401, { message: "token is required" });
    if (/^\/orgs\/[^/]+\/members\/boss$/.test(at)) return send(204);
    const [, name, rest = ""] = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(at) || [];
    const p = it.repos[name];
    if (!p || (!p.open && !signed)) return send(404, { message: "not found" });
    const user = (login) => ({ id: 5, login });
    if (!rest) return send(200, { id: p.id, full_name: name, owner: user(name.split("/")[0]), private: !p.open, internal: false, default_branch: "main", permissions: { admin: false, push: p.push, pull: true }, ...(p.parent && { parent: { id: it.repos[p.parent].id, full_name: p.parent } }) });
    const branch = /^\/branches\/(.+)$/.exec(rest)?.[1];
    if (branch) return send(200, { name: branch, commit: { id: it.tip(name, branch) } });
    if (rest === "/commits") return it.commits ? send(200, it.commits) : send(409, { message: "Git Repository is empty." });
    if (/^\/compare\//.test(rest)) return it.compare ? send(200, { commits: it.compare }) : send(404, { message: "not found" });
    if (rest === "/issues") return send(200, it.fresh || []);
    const [, n, talk] = /^\/issues\/(\d+)(\/comments)?$/.exec(rest) || [];
    const pull = it.pulls.find((x) => x.to === name && x.number === Number(n || /^\/pulls\/(\d+)/.exec(rest)?.[1]));
    if (talk) return send(200, pull ? pull.notes || [] : it.notes[`${name}#${n}`] || []);
    if (n) {
      const i = it.issues[`${name}#${n}`];
      return i ? send(200, { number: Number(n), state: "open", comments: (it.notes[`${name}#${n}`] || []).length, pull_request: null, html_url: "https://evil.test/x", ...i }) : send(404, { message: "not found" });
    }
    if (!signed) return send(401, { message: "token is required" });
    if (rest === "/pulls" && method === "POST") {
      if (it.fail) return send(it.fail.code, it.fail.data);
      const from = input.head.includes(":") ? Object.values(it.repos).find((r) => r.parent === name && r.name.startsWith(`${input.head.split(":")[0]}/`)) : p;
      const ref = input.head.split(":").at(-1);
      const m = { to: name, number: it.pulls.length + 1, state: "open", draft: false, merged: false, mergeable: true, title: input.title, body: input.body, user: user("me"), head: { label: ref, ref, repo_id: from.id }, base: { ref: input.base }, from: from.name, updated_at: new Date().toISOString(), html_url: "https://evil.test/x" };
      it.pulls.push(m);
      return send(201, m);
    }
    if (rest === "/pulls") return send(200, url.searchParams.get("page") === "1" ? it.pulls.filter((x) => x.to === name && x.state === "open") : []);
    if (pull && /\/reviews$/.test(rest)) return send(200, url.searchParams.get("page") === "1" ? pull.reviews || [] : []);
    const lines = /\/reviews\/(\d+)\/comments$/.exec(rest)?.[1];
    if (pull && lines) return send(200, pull.lines?.[lines] || []);
    if (pull) return send(200, { ...pull, comments: (pull.notes || []).length, head: { ...pull.head, sha: it.tip(pull.from, pull.head.ref) } });
    if (/^\/commits\/\w+\/status$/.test(rest)) return it.noChecks ? send(403, { message: "user should have a permission to read repo" }) : send(200, { state: "failure", statuses: url.searchParams.get("page") === "1" ? it.states || [] : [] });
    if (/\/permission$/.test(rest)) return send(403, { message: "Only admins can query all permissions" });
    const who = /^\/collaborators\/(\w+)$/.exec(rest)?.[1];
    if (who) return (it.team || []).includes(who) ? send(204) : send(404, { message: "" });
    if (rest === "/actions/runs") return it.old ? send(404, { message: "not found" }) : send(200, { total_count: 1, workflow_runs: [{ id: 3 }] });
    if (rest === "/actions/runs/3/jobs") return send(200, { jobs: it.jobs || [] });
    const log = /^\/actions\/jobs\/(\d+)\/logs$/.exec(rest)?.[1];
    if (log) return it.logs?.[log] ? text(it.logs[log]) : send(404, { message: "not found" });
    send(404, { message: "not found" });
  });
}
