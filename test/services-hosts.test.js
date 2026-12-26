import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-services-"));
const seen = [];
let answer = () => ({});
const server = http.createServer(async (req, res) => {
  let text = "";
  for await (const d of req) text += d;
  seen.push(`${req.method} ${req.url}`);
  const { status = 200, headers, body = {} } = answer(req, text) || {};
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;
process.env.MUN_GITHUB_API = url;
process.env.MUN_TELEGRAM_API = url;
const { caller, host } = await import("../src/hosts/list.js");
const { hub } = await import("../src/hosts/github.js");
const trigger = await import("../src/trigger.js");
const store = await import("../src/store.js");
const plane = await import("../src/sources/plane.js");
const bridge = await import("../src/bridge.js");
test.after(() => server.close());

const err = (p) => p.then(() => assert.fail("it should have failed"), (e) => e);
const as = (kind) => {
  const s = { kind, url, name: kind === "gitlab" ? "GitLab" : "Gitea", own: true };
  return { server: s, token: "made-up", get: caller(s, "made-up") };
};
const gl = host({ kind: "gitlab" });
const gt = host({ kind: "gitea" });

// gitlab
test("gitlab says which scope a token needs", async () => {
  answer = () => ({ status: 403, body: { error: "insufficient_scope", error_description: "The request requires higher privileges than provided by the access token.", scope: "mcp ai_workflows api" } });
  assert.equal((await err(gl.repo(as("gitlab"), "ann/shop"))).message, "GitLab didn't let this sign-in do that. A token needs the api scope.");
});

const mr = { iid: 2, state: "opened", draft: false, sha: "ebdcf8e8", target_branch: "main", source_project_id: 1, project_id: 1, author: { id: 2, username: "ann" }, updated_at: "2026-12-26T16:37:32.134Z", has_conflicts: false, head_pipeline: { id: 2, project_id: 1, sha: "ebdcf8e8", ref: "refs/merge-requests/2/head", status: "failed", yaml_errors: null } };
const state = (id, name, more) => ({ id, sha: "ebdcf8e8", ref: "mun/ci", status: "failed", name, target_url: null, description: null, allow_failure: false, pipeline_id: 2, ...more });

test("gitlab's own jobs aren't listed twice", async () => {
  answer = ({ url: at }) => ({
    body: /\/jobs\?/.test(at) ? [{ id: 6, name: "unit", status: "failed", allow_failure: false }]
      : /\/statuses\?/.test(at) ? [state(6, "unit"), state(3, "unit", { pipeline_id: 1 }), state(9, "ci/outside", { status: "success", target_url: "http://x.example/1", description: "All good" })]
        : /merge_requests\/2$/.test(at) ? mr : [],
  });
  const { checks } = await gl.read(as("gitlab"), { repo: "ann/shop", number: 2 });
  assert.deepEqual(checks.map((c) => [c.id, c.name, c.kind]), [["c6", "unit", "bad"], ["s9", "ci/outside", "good"]]);
});

test("a broken .gitlab-ci.yml says what is wrong with it", async () => {
  answer = ({ url: at }) => ({ body: /merge_requests\/2$/.test(at) ? mr : /\/ci\/lint\?content_ref=ebdcf8e8$/.test(at) ? { valid: false, errors: ["(<unknown>): did not find expected node content while parsing a flow node at line 3 column 1"], warnings: [], merged_yaml: null, includes: null } : [] });
  const { checks } = await gl.read(as("gitlab"), { repo: "ann/shop", number: 2 });
  assert.deepEqual(checks.map((c) => [c.name, c.kind, c.text]), [["Pipeline", "bad", "(<unknown>): did not find expected node content while parsing a flow node at line 3 column 1"]]);
});

test("a merge request waits for a branch that was only just pushed", async () => {
  let n = 0;
  answer = () => (n++ ? { status: 201, body: { iid: 7 } } : { status: 400, body: { message: "source_branch does not exist" } });
  const p = { id: 1, name: "ann/shop" };
  assert.equal(await gl.create(as("gitlab"), { to: p, own: p, branch: "mun/x", base: "main", title: "Fix", body: "" }), 7);
});

function hooked(host, headers, body) {
  store.saveTriggers([{ id: "t1", agentId: "a", repo: "ann/shop", host, on: ["push"], text: "look", how: "hook", secret: "s" }]);
  const got = [];
  const raw = Buffer.from(JSON.stringify(body));
  const sum = crypto.createHmac("sha256", "s").update(raw).digest("hex");
  assert.equal(trigger.hook("t1", headers(sum), raw, (t, text) => got.push(text)), 200);
  return got[0].split("\n");
}

test("a big push counts every commit and lists them oldest first", () => {
  store.save("hosts.json", [{ kind: "gitea", url, name: "Gitea", token: "" }]);
  const c = (n, more) => ({ id: String(n).repeat(40), message: `c${n}\n`, ...more });
  const gitea = hooked(url, (sum) => ({ "x-gitea-event": "push", "x-gitea-signature": sum }), { ref: "refs/heads/main", before: "a".repeat(40), after: "5".repeat(40), total_commits: 25, commits: [5, 4, 3].map((n) => c(n, { author: { name: "Ann", username: "ann" } })) });
  assert.match(gitea[2], /^ann\/shop: 25 new commits on main/);
  assert.deepEqual(gitea.slice(3, 6).map((l) => l.slice(10)), ["c3 (ann)", "c4 (ann)", "c5 (ann)"]);
  store.save("hosts.json", [{ kind: "gitlab", url, name: "GitLab", token: "" }]);
  const gitlab = hooked(url, () => ({ "x-gitlab-token": "s" }), { object_kind: "push", ref: "refs/heads/main", before: "a".repeat(40), after: "5".repeat(40), total_commits_count: 25, commits: [3, 4, 5].map((n) => c(n, { author: { name: "Ann" } })) });
  assert.match(gitlab[2], /^ann\/shop: 25 new commits on main/);
  assert.deepEqual(gitlab.slice(3, 6).map((l) => l.slice(10)), ["c3 (Ann)", "c4 (Ann)", "c5 (Ann)"]);
});

// gitea
test("gitea's runner log is cut to the step that failed", async () => {
  const at = "2026-12-26T16:33:54.1750961Z ";
  const log = ["received task 1 of job unit", "::group::Run echo setup fine", "echo setup fine", "::endgroup::", "setup fine", "::group::Run echo running the tests", "echo running the tests", "exit 1", "::endgroup::", "running the tests", "expected 2 but got 3", "  ❌  Failure - Main Run tests", "exit status 1", "Cleaning up container for job unit", "🏁  Job failed"].map((l) => at + l).join("\n");
  answer = ({ url: to }) => ({ body: /\/logs$/.test(to) ? log : /\/jobs\?/.test(to) ? { jobs: [{ id: 1, html_url: `${url}/ann/shop/actions/runs/1/jobs/1`, steps: [{ name: "Run tests", conclusion: "failure", started_at: "2026-12-26T16:33:54Z", completed_at: "2026-12-26T16:33:54Z" }] }] } : { workflow_runs: [{ id: 1 }] } });
  const got = await gt.log(as("gitea"), { repo: "ann/shop" }, { log: "/ann/shop/actions/runs/1/jobs/1" }, 4000, "e");
  assert.deepEqual([got.step, got.text], ["Run tests", "Run echo running the tests\nrunning the tests\nexpected 2 but got 3\n  ❌  Failure - Main Run tests\nError: exit status 1"]);
});

// github
test("github's second kind of rate limit waits a minute", async () => {
  answer = () => ({ status: 403, headers: { "x-ratelimit-remaining": "4990" }, body: { message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." } });
  const e = await err(hub("made-up", "/user"));
  assert.match(e.message, /rate limit was hit/);
  assert.ok(Math.abs(e.until - Date.now() - 60000) < 5000);
  answer = () => ({ status: 404, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "9999999999" }, body: { message: "Not Found" } });
  assert.equal((await err(hub("made-up", "/user"))).status, 404);
});

test("a trigger tells a token that can't read apart from a rate limit, and rests during one", async () => {
  const t = { id: "t2", agentId: "a", repo: "ann/shop", on: ["issue"], text: "look", how: "poll", token: "made-up" };
  store.saveTriggers([t]);
  answer = () => ({ status: 403, headers: { "x-ratelimit-remaining": "4990" }, body: { message: "Resource not accessible by personal access token" } });
  assert.equal((await err(trigger.poll(t, () => {}))).message, "This token can't read that repo's issues. Set Issues to read for it on GitHub.");
  answer = () => ({ status: 403, headers: { "x-ratelimit-remaining": "4990" }, body: { message: "Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization." } });
  assert.match((await err(trigger.poll(t, () => {}))).message, /^GitHub said no: Resource protected by organization SAML enforcement/);
  answer = () => ({ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600) }, body: { message: "API rate limit exceeded" } });
  seen.length = 0;
  await trigger.tick(() => {});
  await trigger.tick(() => {});
  assert.equal(seen.length, 1);
  assert.match(store.listTriggers()[0].error, /rate limit was hit. mun tries again when it's over/);
});

// plane
test("plane's bad token doesn't read as a missing work item", async () => {
  answer = () => ({ status: 403, body: { detail: "Given API token is not valid" } });
  assert.equal((await err(plane.load({ base: `${url}/acme`, token: "made-up" }, "WEB-1"))).message, "Plane turned down this token. It may have expired.");
  answer = () => ({ status: 403, body: { detail: "You do not have permission to perform this action." } });
  assert.match((await err(plane.load({ base: `${url}/acme`, token: "made-up" }, "WEB-1"))).message, /can't see WEB-1/);
});

test("a telegram bot another program uses says so", async () => {
  answer = () => ({ status: 409, body: { ok: false, error_code: 409, description: "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first" } });
  assert.match((await err(bridge.connect("telegram", { token: "made-up" }))).message, /Another program is using this bot/);
});
