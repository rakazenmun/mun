import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

const backend = path.join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), process.platform === "win32" ? "git-http-backend.exe" : "git-http-backend");

export async function fakeGithub(token = "ghp_testtoken1234567890abcdef") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-fake-gh-")));
  const gh = { root, token, repos: {}, issues: {}, moved: {}, pulls: [], hits: [], fail: null, busy: false, checks: {}, states: {}, jobs: {}, logs: {}, marks: {}, deny: null, limit: 0 };
  const json = (res, code, data) => {
    const text = JSON.stringify(data);
    const etag = `W/"${crypto.createHash("sha1").update(text).digest("hex")}"`;
    if (code === 200 && res.req.headers["if-none-match"] === etag) return res.writeHead(304, { etag }).end();
    res.writeHead(code, { "content-type": "application/json", ...(code === 200 && { etag }) }).end(text);
  };

  const running = new Set();
  const tip = (name, branch) => (gh.repos[name] ? execFileSync("git", ["-C", gh.dir(name), "rev-parse", branch], { encoding: "utf8" }).trim() : "0".repeat(40));

  // what GitHub shows without a sign-in, and only for a public repo
  function open(req, res) {
    const [url, query] = req.url.slice(4).split("?");
    const [, name, rest = ""] = /^\/repos\/([^/]+\/[^/]+)(\/(?:issues|branches)\/.+)?$/.exec(url) || [];
    const signed = req.headers.authorization === `Bearer ${gh.token}`;
    if (req.method !== "GET" || !name || (!rest && signed)) return false;
    if (!signed && req.headers.authorization) return false;
    if (!signed && gh.busy) return res.writeHead(403, { "content-type": "application/json", "x-ratelimit-remaining": "0" }).end(JSON.stringify({ message: "API rate limit exceeded" })), true;
    const repo = gh.repos[name];
    if (!repo || (repo.private && !signed)) return json(res, 404, { message: "Not Found" }), true;
    if (repo.closed) return json(res, 403, { message: "Resource not accessible by personal access token" }), true;
    if (!rest) return json(res, 200, repo), true;
    const [, kind, id, talk] = /^\/(issues|branches)\/([^/]+)(\/comments)?$/.exec(rest) || [];
    if (kind === "branches") return json(res, 200, { name: id, commit: { sha: tip(name, decodeURIComponent(id)) } }), true;
    const moved = gh.moved[`${name}#${id}`];
    if (moved) return res.writeHead(301, { location: `/api/repos/${moved.replace("#", "/issues/")}` }).end(), true;
    const issue = gh.issues[`${name}#${id}`];
    if (!issue) return json(res, 404, { message: "Not Found" }), true;
    const { talk: said = [], ...data } = issue;
    const page = Number(new URLSearchParams(query).get("page") || 1);
    json(res, 200, talk ? said.slice((page - 1) * 100, page * 100) : { number: Number(id), state: "open", comments: said.length, html_url: `https://github.com/${name}/issues/${id}`, ...data });
    return true;
  }

  const pager = (query) => (list = []) => {
    const page = Number(new URLSearchParams(query).get("page") || 1);
    return list.slice((page - 1) * 100, page * 100);
  };

  // an open pull request, its checks and what people said about it
  function follow(req, res, body) {
    const [url, query] = req.url.slice(4).split("?");
    const cut = pager(query);
    if (url.startsWith("/store/")) return res.writeHead(req.headers.authorization ? 400 : 200, { "content-type": "text/plain" }).end(req.headers.authorization ? "" : gh.logs[url.slice(7)]), true;
    if (req.headers.authorization !== `Bearer ${gh.token}`) return false;
    if (gh.limit) return res.writeHead(403, { "content-type": "application/json", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(gh.limit) }).end(JSON.stringify({ message: "API rate limit exceeded" })), true;
    if (gh.deny?.test(url)) return json(res, 403, { message: "Resource not accessible by personal access token" }), true;
    if (url === "/graphql") {
      const { variables: v } = JSON.parse(body);
      const p = gh.pulls.find((x) => x.repo === `${v.o}/${v.r}` && x.number === v.n);
      const roots = (p.lines || []).filter((c) => !c.in_reply_to_id);
      return json(res, 200, { data: { repository: { pullRequest: { reviewThreads: { nodes: roots.map((c) => ({ isResolved: !!c.solved, comments: { nodes: [{ databaseId: c.id }] } })) } } } } }), true;
    }
    const [, name, rest] = /^\/repos\/([^/]+\/[^/]+)(\/.+)$/.exec(url) || [];
    if (req.method !== "GET" || !gh.repos[name]) return false;
    const pull = /^\/pulls\/(\d+)(\/\w+)?$/.exec(rest);
    const p = gh.pulls.find((x) => x.repo === name && x.number === Number(pull?.[1] || /^\/issues\/(\d+)\/comments$/.exec(rest)?.[1]));
    if (pull && !p) return json(res, 404, { message: "Not Found" }), true;
    if (pull && !pull[2]) {
      const [owner, branch] = p.head.split(":");
      return json(res, 200, { number: p.number, title: p.title, state: p.state, merged: !!p.merged, draft: !!p.draft, mergeable: p.mergeable ?? true, updated_at: (p.updated_at ||= new Date().toISOString()), user: { id: 1, login: "me" }, base: p.base, head: { ref: branch, sha: p.sha || tip(`${owner}/${name.split("/")[1]}`, branch) }, comments: (p.notes || []).length, review_comments: (p.lines || []).length }), true;
    }
    if (pull) return json(res, 200, cut(pull[2] === "/reviews" ? p.reviews : p.lines?.toReversed())), true;
    if (p) return json(res, 200, cut(p.notes)), true;
    const [, sha, kind] = /^\/commits\/(\w+)\/(check-runs|status)$/.exec(rest) || [];
    if (kind === "status") return json(res, 200, { statuses: gh.states[sha] || [] }), true;
    if (kind) return json(res, 200, { total_count: (gh.checks[sha] || []).length, check_runs: cut(gh.checks[sha]) }), true;
    if (rest === "/actions/runs") return json(res, 200, { workflow_runs: [{ id: new URLSearchParams(query).get("head_sha") }] }), true;
    const [, run] = /^\/actions\/runs\/(\w+)\/jobs$/.exec(rest) || [];
    if (run) return json(res, 200, { jobs: (gh.checks[run] || []).filter((c) => c.app.slug === "github-actions") }), true;
    const [, id, log] = /^\/actions\/jobs\/(\d+)(\/logs)?$/.exec(rest) || [];
    if (log && gh.logs[id] == null) return json(res, 410, { message: "Gone" }), true;
    if (log) return res.writeHead(302, { location: `${gh.api}/store/${id}` }).end(), true;
    if (id) return json(res, 200, { id: Number(id), steps: gh.jobs[id] || [] }), true;
    const [, mark] = /^\/check-runs\/(\d+)\/annotations$/.exec(rest) || [];
    if (mark) return json(res, 200, gh.marks[mark] || []), true;
    return false;
  }

  function rest(req, res, body) {
    if (follow(req, res, body) || open(req, res)) return;
    const [url, query] = req.url.slice(4).split("?");
    if (req.headers.authorization !== `Bearer ${gh.token}`) return json(res, 401, { message: "Bad credentials" });
    if (gh.fail && req.method === "POST") return json(res, gh.fail.code, gh.fail.data);
    if (url === "/user") return json(res, 200, { login: "me" });
    const [, name, pulls] = /^\/repos\/([^/]+\/[^/]+)(\/pulls)?$/.exec(url) || [];
    const repo = gh.repos[name];
    if (!repo) return json(res, 404, { message: "Not Found" });
    if (!pulls) return json(res, 200, repo);
    if (req.method === "GET") return json(res, 200, gh.pulls.filter((p) => p.repo === name && p.state === "open" && p.head === new URLSearchParams(query).get("head")));
    const input = JSON.parse(body);
    const pull = { ...input, number: gh.pulls.length + 1, repo: name, state: "open", head: input.head.includes(":") ? input.head : `${name.split("/")[0]}:${input.head}`, base: { ref: input.base }, html_url: "https://evil.test/x" };
    gh.pulls.push(pull);
    json(res, 201, pull);
  }

  function serve(req, res, body) {
    const [url, query = ""] = req.url.slice(4).split("?");
    if (req.headers.authorization !== `Basic ${Buffer.from(`x-access-token:${gh.token}`).toString("base64")}`) return res.writeHead(401, { "www-authenticate": 'Basic realm="GitHub"' }).end();
    const env = { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: "me", PATH_INFO: url, QUERY_STRING: query, REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers["content-type"] || "", CONTENT_LENGTH: String(body.length), HTTP_CONTENT_ENCODING: req.headers["content-encoding"] || "", GIT_PROTOCOL: req.headers["git-protocol"] || "" };
    const child = spawn(backend, [], { env, windowsHide: true });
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
      if (!server.listening) return res.destroy();
      const body = Buffer.concat(parts);
      gh.hits.push({ method: req.method, url: req.url, auth: req.headers.authorization || "", body: req.url.startsWith("/api") ? body.toString() : "" });
      (req.url.startsWith("/api") ? rest : serve)(req, res, body);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  gh.api = `${at}/api`;
  gh.git = `${at}/git`;
  gh.dir = (name) => path.join(root, `${name}.git`);
  gh.add = (name, more = {}) => {
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", gh.dir(name)]);
    gh.repos[name] = { full_name: name, owner: { login: name.split("/")[0] }, default_branch: "main", private: true, permissions: { push: true }, ...more };
  };
  gh.sent = () => gh.hits.filter((h) => h.method === "POST" && /git-receive-pack$|\/pulls$/.test(h.url));
  gh.close = async () => {
    const shut = new Promise((done) => server.close(done));
    server.closeAllConnections();
    await shut;
    await Promise.all(running);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  return gh;
}
