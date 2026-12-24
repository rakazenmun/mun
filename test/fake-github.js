import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

const backend = path.join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), process.platform === "win32" ? "git-http-backend.exe" : "git-http-backend");

export async function fakeGithub(token = "ghp_testtoken1234567890abcdef") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-fake-gh-")));
  const gh = { root, token, repos: {}, pulls: [], hits: [], fail: null };
  const json = (res, code, data) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(data));

  function rest(req, res, body) {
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
    child.stdin.end(body);
  }

  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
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
    gh.repos[name] = { full_name: name, owner: { login: name.split("/")[0] }, private: true, permissions: { push: true }, ...more };
  };
  gh.sent = () => gh.hits.filter((h) => h.method === "POST" && /git-receive-pack$|\/pulls$/.test(h.url));
  gh.close = () => (server.close(), fs.rmSync(root, { recursive: true, force: true }));
  return gh;
}
