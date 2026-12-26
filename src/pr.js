import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as undo from "./undo.js";
import { clean } from "./bus.js";
import { clear } from "./copies.js";
import { where } from "./clis.js";
import { safe, loose, join } from "./git.js";
import { of, titled } from "./sources/list.js";

const run = promisify(execFile);
export const api = () => process.env.MUN_GITHUB_API || "https://api.github.com";
const site = () => process.env.MUN_GITHUB_GIT || "https://github.com";
const root = path.join(store.home, "pulls");
const looks = new Map();
const desks = new Map();
const needs = "GitHub didn't let this sign-in do that. A token needs Contents and Pull requests set to read and write for this repo.";
const lost = "mun lost track of this one. Close it and open it again.";
const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

export function boot() {
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) clear(path.join(root, d));
}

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

export function signOut() {
  store.save("github.json", {});
  for (const id of desks.keys()) forget(id);
}

function forget(id) {
  if (desks.has(id)) clear(desks.get(id));
  desks.delete(id);
  looks.delete(id);
}

// github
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
  const wait = Number(res.headers.get("retry-after"));
  if (res.status === 429 || wait || res.headers.get("x-ratelimit-remaining") === "0") throw Object.assign(new Error("GitHub's rate limit was hit. Try again in a few minutes."), { status: 429, until: wait ? Date.now() + wait * 1000 : Number(res.headers.get("x-ratelimit-reset")) * 1000 });
  if (/not accessible by/.test(out.message)) throw Object.assign(new Error(needs), { status: 403 });
  const why = [out.message, ...(out.errors || []).map((e) => e.message)].filter(Boolean).join(". ");
  throw Object.assign(new Error(`GitHub said no: ${why || res.status}`), { status: res.status });
}

// git
export async function git(dir, args, { token, raw } = {}) {
  const asked = token ? ["-c", "credential.helper=", "-c", `credential.${site()}.helper=!f() { echo username=x-access-token; echo "password=$MUN_GH"; }; f`] : [];
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", ...(token && { MUN_GH: token }) };
  try {
    const { stdout } = await run("git", ["--git-dir", dir, ...safe(), "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...asked, ...args], { env, maxBuffer: undo.BIG, timeout: 180000, windowsHide: true, encoding: raw ? "buffer" : "utf8" });
    return raw ? stdout : stdout.trim();
  } catch (err) {
    throw new Error(trouble(String(err.stderr || ""), err));
  }
}

function trouble(text, err) {
  const no = /\[remote rejected\].*\((.+)\)/.exec(text)?.[1];
  if (no) return `GitHub refused the branch: ${no}.`;
  if (/non-fast-forward|fetch first/.test(text)) return "The branch on GitHub changed since you looked. Close this and open it again.";
  if (/Authentication failed|could not read Username|returned error: 40[13]|Permission .*denied|Permission denied/i.test(text)) return needs;
  if (/Could not resolve host|Failed to connect|unable to access/i.test(text)) return "Couldn't reach GitHub. Check your internet, then try again.";
  if (err.killed) return "GitHub took too long to answer. Try again.";
  return text.trim().split("\n").pop() || "Git didn't work.";
}

const list = (text) => text.split("\0").filter(Boolean);
const hub404 = (name) => (err) => {
  throw err.status === 404 ? new Error(`GitHub can't find ${name} with this sign-in.`) : err;
};

const nameIn = (url) => /^(?:https?:\/\/(?:[^@/]+@)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?(?:[^@/]+@)?github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1];

export async function remotes(repo) {
  const out = await run("git", ["-C", repo, "remote", "-v"]).then((r) => r.stdout, () => "");
  return [...new Set(out.split("\n").map((l) => nameIn(l.split("\t")[1]?.replace(/ \(\w+\).*$/, ""))).filter(Boolean))];
}

export async function origin(repo) {
  const ask = (...args) => run("git", ["-C", repo, ...args]).then((r) => r.stdout.trim(), () => "");
  const names = (await ask("remote")).split("\n").filter(Boolean);
  const name = (await ask("config", "remote.pushDefault")) || (names.includes("origin") ? "origin" : names[0]);
  if (!name) throw new Error("This repo has no remote yet. Put it on GitHub first, then try again.");
  const url = await ask("remote", "get-url", "--push", name);
  const at = nameIn(url);
  if (!at) throw new Error(`This repo's ${name} remote isn't on github.com, so mun can't open a pull request for it.`);
  return at;
}

// a clean copy of the setup, so nothing in the repo's own git config can send the code or the token elsewhere
async function desk(id, repo) {
  forget(id);
  const dir = path.join(root, store.newId());
  desks.set(id, dir);
  fs.mkdirSync(root, { recursive: true });
  const ask = async (name) => (await run("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-path", name])).stdout.trim();
  await run("git", ["init", "-q", "--bare", "--template=", dir]);
  fs.mkdirSync(path.join(dir, "objects", "info"), { recursive: true });
  fs.writeFileSync(path.join(dir, "objects", "info", "alternates"), (await ask("objects")).replaceAll("\\", "/") + "\n");
  const cut = await ask("shallow");
  if (fs.existsSync(cut)) fs.copyFileSync(cut, path.join(dir, "shallow"));
  return dir;
}

const fetcher = (dir, token) => (name, ref, as) => git(dir, ["fetch", "-q", "--no-tags", "--no-recurse-submodules", `${site()}/${name}.git`, `+refs/heads/${ref}:${as}`], { token }).then(() => true, (err) => {
  if (/couldn't find remote ref/.test(err.message)) return false;
  throw err;
});

async function commitsIn(dir, to, from) {
  const log = await git(dir, ["log", "--no-show-signature", "--format=%h%x09%an%x09%s", "-n", "100", to, "--not", from]);
  return log ? log.split("\n").map((l) => l.split("\t")).map(([id, by, ...text]) => ({ id, by, text: text.join("\t") })) : [];
}

export async function changes(dir, from, sha) {
  const span = ["--no-renames", "--no-ext-diff", "--no-textconv", "-z", from, sha];
  const kinds = list(await git(dir, ["diff", "--name-status", ...span]));
  const nums = new Map(list(await git(dir, ["diff", "--numstat", ...span])).map((l) => l.split("\t")).map(([plus, minus, name]) => [name, { plus: Number(plus) || 0, minus: Number(minus) || 0 }]));
  const out = [];
  for (let i = 0; i < kinds.length; i += 2) out.push({ path: kinds[i + 1], how: { A: "add", D: "gone" }[kinds[i]] || "edit", ...nums.get(kinds[i + 1]) });
  return out;
}

async function inside(dir, sha, from, files) {
  const log = (...args) => git(dir, ["log", "--no-show-signature", "--format=", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", ...args, sha, "--not", from]).then(list);
  const end = new Map(files.map((f) => [f.path, f]));
  const touched = [...new Set(await log("--name-only", "--diff-merges=combined"))];
  const sums = new Map();
  for (const l of await log("--numstat")) {
    const [plus, minus, ...name] = l.trimStart().split("\t");
    const s = sums.get(name.join("\t")) || { plus: 0, minus: 0, times: 0, bin: false };
    sums.set(name.join("\t"), { plus: s.plus + (Number(plus) || 0), minus: s.minus + (Number(minus) || 0), times: s.times + 1, bin: s.bin || plus === "-" });
  }
  const more = (s, f) => s && (s.bin ? s.times > 1 : s.plus > f.plus || s.minus > f.minus);
  return { touched, past: touched.filter((f) => !end.has(f)), older: files.filter((f) => more(sums.get(f.path), f)).map((f) => f.path) };
}

function titleOf(commits, files) {
  if (commits.length === 1) return commits[0].text;
  const name = path.posix.basename(files[0]?.path || "");
  if (files.length < 2) return `Change ${name}`;
  return files.length === 2 ? `Change ${name} and ${path.posix.basename(files[1].path)}` : `Change ${name} and ${many(files.length - 1, "more file")}`;
}

export async function look(agent, into, said = "") {
  const { repo, base, branch, issue } = agent.git;
  const at = await origin(repo);
  const who = await signed();
  if (!who) return { signin: true, repo: at };
  const { token } = who;
  let me;
  try {
    me = await hub(token, "/user");
  } catch (err) {
    if (err.status !== 401) throw err;
    if (who.saved) return { signin: true, repo: at, why: "GitHub turned down the saved token. It may have expired." };
    return { signin: true, repo: at, why: "GitHub turned down the gh sign-in on this computer. Run gh auth login, or paste a token." };
  }
  const own = await hub(token, `/repos/${at}`).catch(hub404(at));
  if (own.permissions?.push === false) throw new Error(`${me.login} can't push to ${own.full_name}. Fork it on GitHub and point origin at your fork, then try again.`);
  const to = into && into === own.parent?.full_name ? own.parent : own;
  const sha = (await run("git", ["-C", repo, "rev-parse", "--verify", `refs/heads/${branch}`])).stdout.trim();

  const dir = await desk(agent.id, repo);
  const get = fetcher(dir, token);
  await git(dir, ["update-ref", "refs/heads/mine", sha]);
  if (!(await get(to.full_name, base, "refs/base"))) throw new Error(`${to.full_name} has no ${base} branch on GitHub. Push ${base} there first, then try again.`);
  const there = await get(own.full_name, branch, "refs/there");
  if (there && !(await git(dir, ["merge-base", "--is-ancestor", "refs/there", sha]).then(() => true, () => false))) throw new Error(agent.git.pr ? `GitHub has commits on ${branch} that aren't here. Get those first, then try again.` : `GitHub already has a ${branch} branch with other commits on it. Delete or rename it there, then try again.`);
  const pulls = await hub(token, `/repos/${to.full_name}/pulls?state=open&head=${encodeURIComponent(`${own.owner.login}:${branch}`)}`);
  const pr = pulls.find((p) => p.base.ref === base) || pulls[0];

  const from = pr && there ? "refs/there" : "refs/base";
  const count = Number(await git(dir, ["rev-list", "--count", sha, "--not", from]));
  if (!count && !pr) throw new Error(`${to.full_name} already has everything on ${branch}.`);
  const commits = await commitsIn(dir, sha, from);
  const start = await git(dir, ["merge-base", from, sha]);
  const files = await changes(dir, start, sha);
  const { touched, past, older } = await inside(dir, sha, from, files);
  const runs = [...new Set([...files.map((f) => f.path), ...touched])].filter((f) => /^\.github\/(workflows|actions)\//i.test(f));
  const mine = await run("git", ["-C", repo, "rev-parse", "--verify", `refs/heads/${base}`]).then((r) => r.stdout.trim(), () => from);
  const yours = count - Number(await git(dir, ["rev-list", "--count", sha, "--not", from, mine]));

  const spot = { name: to.full_name, open: to.private === false };
  const id = store.newId();
  looks.set(agent.id, { id, spot: agent.spot, token, dir, sha, start, from, files, past, older, branch, base, own: own.full_name, head: to === own ? branch : `${own.owner.login}:${branch}`, to: to.full_name, pr: pr?.number });
  return {
    id, count, commits, files: files.slice(0, 200), total: files.length, past, older, runs, yours, branch,
    loose: await loose(agent),
    base: pr?.base.ref || base,
    to: to.full_name,
    open: spot.open,
    places: [own.full_name, own.parent?.full_name].filter(Boolean),
    login: me.login,
    saved: who.saved,
    pr: pr && { number: pr.number, title: pr.title, url: link(to.full_name, pr.number) },
    title: clean((issue && titled(issue, spot)) || titleOf(commits, files)).slice(0, 200),
    text: [clean(said).trim(), issue && of(issue.source).closes(issue, spot)].filter(Boolean).join("\n\n"),
  };
}

export const link = (repo, number) => `https://github.com/${repo}/pull/${Number(number)}`;

export async function lines(agentId, id, n) {
  const p = looks.get(agentId);
  const f = p?.id === id && p.files[n];
  if (!f) throw new Error("Close this and open it again to see the files.");
  const out = { ...(await both(p, f)), repo: p.spot };
  return p.own ? out : { ...out, file: undefined };
}

export function files(agentId, id) {
  const p = looks.get(agentId);
  if (p?.id !== id) throw new Error(lost);
  return { files: p.files };
}

const none = Buffer.alloc(0);
const rowsOf = (b) => b.toString("utf8").split("\n");

export async function older(agentId, id, kind, n) {
  const p = looks.get(agentId);
  const f = p?.id === id && p[kind]?.[n];
  if (!f) throw new Error(lost);
  const at = (sha) => git(p.dir, ["cat-file", "blob", `${sha}:${f}`], { raw: true }).catch((err) => {
    if (/does not exist|but not in/.test(err.message)) return none;
    throw err;
  });
  try {
    const known = new Set((await Promise.all([p.start, p.sha].map(at))).flatMap(rowsOf));
    const all = await git(p.dir, ["log", "--no-show-signature", "--format=%H", "--full-history", "--reverse", "-n", "200", p.sha, "--not", p.from, "--", `:(literal)${f}`]);
    const out = new Set();
    for (const sha of all.split("\n")) {
      const b = await at(sha);
      if (b.includes(0)) return undo.text(b, b);
      for (const l of rowsOf(b)) if (!known.has(l)) out.add(l);
    }
    return undo.text(none, Buffer.from([...out].join("\n")));
  } catch {
    return { note: "This file is too big to show here." };
  }
}

export async function both(p, f) {
  try {
    const [a, b] = await Promise.all([p.start, p.sha].map((at, i) => (f.how === (i ? "gone" : "add") ? Buffer.alloc(0) : git(p.dir, ["cat-file", "blob", `${at}:${f.path}`], { raw: true }))));
    return { ...undo.text(a, b), file: f.path };
  } catch {
    return { note: "This file is too big to show here." };
  }
}

export async function send(agent, { id, title, text }) {
  const p = looks.get(agent.id);
  if (p?.id !== id || !p.own || p.spot !== agent.spot) throw new Error(lost);
  title = String(title || "").trim();
  if (!p.pr && !title) throw new Error("Give it a title.");
  looks.delete(agent.id);
  try {
    await git(p.dir, ["push", "-q", "--no-follow-tags", "--no-signed", "--recurse-submodules=no", `${site()}/${p.own}.git`, `${p.sha}:refs/heads/${p.branch}`], { token: p.token });
    const number = p.pr || (await create(p, title, String(text || "").trim())).number;
    clear(p.dir);
    return { number, repo: p.to, url: link(p.to, number), sha: p.sha };
  } catch (err) {
    looks.set(agent.id, p);
    throw err;
  }
}

function create(p, title, body) {
  return hub(p.token, `/repos/${p.to}/pulls`, { title, body, head: p.head, base: p.base }).catch((err) => {
    throw new Error(`${p.branch} is on GitHub now, but the pull request didn't open. ${err.message}`);
  });
}

// commits someone else added on GitHub
export async function coming(agent) {
  const { repo, branch } = agent.git;
  const at = await origin(repo);
  const who = await signed();
  if (!who) return { signin: true, repo: at };
  const mine = (await run("git", ["-C", repo, "rev-parse", "--verify", `refs/heads/${branch}`])).stdout.trim();
  const dir = await desk(agent.id, repo);
  if (!(await fetcher(dir, who.token)(at, branch, "refs/there"))) throw new Error(`${branch} isn't on GitHub anymore.`);
  const sha = await git(dir, ["rev-parse", "refs/there"]);
  const count = Number(await git(dir, ["rev-list", "--count", sha, "--not", mine]));
  if (!count) return { count, branch };
  const start = await git(dir, ["merge-base", mine, sha]).catch(() => {
    throw new Error(`${branch} on GitHub has nothing in common with the one here, so mun can't put them together.`);
  });
  const files = await changes(dir, start, sha);
  await git(dir, ["bundle", "create", "-q", path.join(dir, "new.bundle"), "refs/there", "--not", mine]);
  const id = store.newId();
  looks.set(agent.id, { id, spot: agent.spot, dir, sha, start, files });
  return { id, count, branch, commits: await commitsIn(dir, sha, mine), files: files.slice(0, 200), total: files.length };
}

export async function take(agent, id) {
  const p = looks.get(agent.id);
  if (p?.id !== id || p.own || p.spot !== agent.spot) throw new Error(lost);
  await join(agent, path.join(p.dir, "new.bundle"), p.sha);
  forget(agent.id);
}
