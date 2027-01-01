import fs from "node:fs";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as undo from "./undo.js";
import { clean } from "./bus.js";
import * as env from "./env.js";
import { clear } from "./copies.js";
import { safe, loose, join, mirror, tip } from "./git.js";
import { gather, goOn } from "./land.js";
import * as split from "./split.js";
import { saidOf } from "./words.js";
import { setGit } from "./roots.js";
import * as hosts from "./hosts/list.js";
import * as github from "./hosts/github.js";
import { of } from "./sources/list.js";

export { hub, signed, signIn } from "./hosts/github.js";

const run = promisify(execFile);
const root = path.join(store.home, "pulls");
const looks = new Map();
const desks = new Map();
const lost = "mun lost track of this one. Close it and open it again.";
const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

export function boot() {
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) clear(path.join(root, d));
}

export function signOut(url) {
  if (url) hosts.signOut(url);
  else github.signOut();
  for (const id of desks.keys()) forget(id);
}

function forget(id) {
  if (desks.has(id)) clear(desks.get(id));
  desks.delete(id);
  looks.delete(id);
}

// git
const place = ({ kind, url }) => (kind === "github" ? github.site() : url);

export async function git(dir, args, { who, raw } = {}) {
  const { token, server } = who || {};
  const asked = token ? ["-c", "credential.helper=", "-c", `credential.${place(server)}.helper=!f() { echo username=${hosts.host(server).as}; echo "password=$MUN_GH"; }; f`, ...(server.kind === "github" ? [] : ["-c", "http.followRedirects=false"])] : [];
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", ...(token && { MUN_GH: token }) };
  try {
    const { stdout } = await run("git", ["--git-dir", dir, ...safe(), "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...asked, ...args], { env, maxBuffer: undo.BIG, timeout: 180000, windowsHide: true, encoding: raw ? "buffer" : "utf8" });
    return raw ? stdout : stdout.trim();
  } catch (err) {
    throw new Error(trouble(String(err.stderr || ""), err, server));
  }
}

function trouble(text, err, server = hosts.hub) {
  const { name } = server;
  const no = /\[remote rejected\].*\((.+)\)/.exec(text)?.[1];
  if (no) return `${name} refused the branch: ${no}.`;
  if (/non-fast-forward|fetch first/.test(text)) return `The branch on ${name} changed since you looked. Close this and open it again.`;
  if (/Authentication failed|could not read Username|returned error: 40[13]|Permission .*denied|Permission denied/i.test(text)) return hosts.host(server).needs(name);
  if (/Could not resolve host|Failed to connect|unable to access/i.test(text)) return `Couldn't reach ${name}. Check your internet, then try again.`;
  if (err.killed) return `${name} took too long to answer. Try again.`;
  return text.trim().split("\n").pop() || "Git didn't work.";
}

const list = (text) => text.split("\0").filter(Boolean);
const none404 = (server, name) => (err) => {
  throw err.status === 404 ? new Error(`${server.name} can't find ${name} with this sign-in.`) : err;
};

const spot = (url, only) => {
  const name = github.nameIn(url);
  return name ? { server: hosts.hub, name } : hosts.place(url, only);
};

// the repo's names on one server, on GitHub when there's no url
export async function remotes(repo, url = hosts.hub.url) {
  const out = await run("git", ["-C", repo, "remote", "-v"]).then((r) => r.stdout, () => "");
  const all = out.split("\n").map((l) => spot(l.split("\t")[1]?.replace(/ \(\w+\).*$/, ""), url));
  return [...new Set(all.filter((p) => p?.server?.url === url).map((p) => p.name))];
}

export async function origin(repo) {
  const ask = (...args) => run("git", ["-C", repo, ...args]).then((r) => r.stdout.trim(), () => "");
  const names = (await ask("remote")).split("\n").filter(Boolean);
  const name = (await ask("config", "remote.pushDefault")) || (names.includes("origin") ? "origin" : names[0]);
  if (!name) throw new Error("This repo has no remote yet. Add one first, then try again.");
  const url = await ask("remote", "get-url", "--push", name);
  const at = spot(url);
  if (!at) throw new Error(`This repo's ${name} remote isn't a web or ssh address, so mun can't open a pull request for it.`);
  return at;
}

// what the page calls it before anyone looks, also on a server mun doesn't know yet
export const where = (repo) => origin(repo).then((p) => (p.server ? hosts.site(p.server) : { site: { name: p.away, pull: "pull request", mark: "#" } }), () => ({}));

async function desk(id, repo) {
  forget(id);
  const dir = path.join(root, store.newId());
  desks.set(id, dir);
  fs.mkdirSync(root, { recursive: true });
  return mirror(repo, dir);
}

const fetcher = (dir, who) => (name, ref, as) => git(dir, ["fetch", "-q", "--no-tags", "--no-recurse-submodules", `${place(who.server)}/${name}.git`, `+refs/heads/${ref}:${as}`], { who }).then(() => true, (err) => {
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
  const nums = new Map(list(await git(dir, ["diff", "--numstat", ...span])).map((l) => l.split("\t")).map(([plus, minus, ...name]) => [name.join("\t"), { plus: Number(plus) || 0, minus: Number(minus) || 0, ...(plus === "-" && { binary: true }) }]));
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

async function carries(dir, sha, from) {
  const keys = env.list();
  if (!keys.length) return false;
  const most = Math.max(...keys.map((k) => k.length));
  const log = spawn("git", ["--git-dir", dir, ...safe(), "log", "-p", "-m", "--no-show-signature", "--format=%B", "--unified=0", "--no-ext-diff", "--no-textconv", sha, "--not", from], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  let left = "";
  for await (const d of log.stdout.setEncoding("utf8")) {
    left += d;
    if (keys.some((k) => left.includes(k))) return log.kill(), true;
    left = left.slice(-most);
  }
  return false;
}

const forms = /^(?:\.github\/|docs\/|\.gitea\/)?pull_request_template\.(?:md|txt)$|^\.gitlab\/merge_request_templates\/default\.md$/i;

// the repo's own form, with what changed under its first heading
export function fillForm(form, text) {
  const lines = form.replace(/\r/g, "").trim().split("\n");
  const at = lines.findIndex((l) => /^#{1,6} |^\*\*.+\*\*:?$/.test(l)) + 1;
  let end = at;
  while (end < lines.length && !lines[end].trim()) end++;
  if (/^<!--/.test(lines[end] || "")) {
    while (end < lines.length && !lines[end].includes("-->")) end++;
    end++;
  }
  return [...lines.slice(0, at), ...(at && !lines[at]?.trim() ? [""] : []), text, "", ...lines.slice(end).join("\n").replace(/^\n+/, "").split("\n")].join("\n").trim();
}

async function formIn(repo, base) {
  const ask = (...args) => run("git", ["-C", repo, ...args]).then((r) => r.stdout, () => "");
  const name = list(await ask("ls-tree", "-r", "--name-only", "-z", `refs/heads/${base}`, "--", ".github", "docs", ".gitea", ".gitlab", "pull_request_template.md", "PULL_REQUEST_TEMPLATE.md")).find((n) => forms.test(n));
  return name ? (await ask("cat-file", "blob", `refs/heads/${base}:${name}`)).slice(0, 8000) : "";
}

// the commits that go out, in your name. what was undone, and what you leave out, isn't in them
async function build(p, { title, text, titles, skip }) {
  const { repo, from, mode, jobs, real } = p;
  const tree = (sha) => run("git", ["-C", repo, "rev-parse", `${sha}^{tree}`]).then((r) => r.stdout.trim());
  const all = mode === "jobs" ? split.steps(jobs, titles) : [{ title, text, tree: await tree(real) }];
  const steps = [];
  for (const g of all) steps.push({ ...g, tree: await split.without(repo, g.tree, from, skip) });
  return split.chain(repo, from, steps);
}

export async function look(agent, into, { all, said = "", asks = [], say }) {
  const { repo, base, branch, issue } = agent.git;
  const { server, name: at, away } = await origin(repo);
  if (!server) return { signin: true, repo: away, ...hosts.unknown(away) };
  const who = await hosts.session(server);
  const { name } = server;
  const again = { signin: true, repo: at, ...hosts.service(server) };
  if (!who) return again;
  const host = hosts.host(server);
  let me;
  try {
    me = await host.user(who);
  } catch (err) {
    if (err.status !== 401) throw err;
    return { ...again, why: who.saved ? `${name} turned down the saved token. It may have expired.` : "GitHub turned down the gh sign-in on this computer. Run gh auth login, or paste a token." };
  }
  const own = await host.repo(who, at).catch(none404(server, at));
  if (!host.named(own.name)) throw new Error(`${name} sent back a repo name mun can't use.`);
  if (!own.push) throw new Error(`${me} can't push to ${own.name}. Fork it on ${name} and point origin at your fork, then try again.`);
  const to = into && into === own.parent ? own.up || (await host.repo(who, into).catch(none404(server, into))) : own;
  const real = await tip(repo, branch);
  let sha = real;

  const dir = await desk(agent.id, repo);
  const get = fetcher(dir, who);
  await git(dir, ["update-ref", "refs/heads/mine", sha]);
  if (!(await get(to.name, base, "refs/base"))) throw new Error(`${to.name} has no ${base} branch on ${name}. Push ${base} there first, then try again.`);
  const there = await get(own.name, branch, "refs/there");
  if (there && !(await git(dir, ["merge-base", "--is-ancestor", "refs/there", sha]).then(() => true, () => false))) throw new Error(agent.git.pr ? `${name} has commits on ${branch} that aren't here. Get those first, then try again.` : `${name} already has a ${branch} branch with other commits on it. Delete or rename it there, then try again.`);
  const pr = await host.openFor(who, to, own, branch, base);

  const from = pr && there ? "refs/there" : "refs/base";
  const here = { name: to.name, open: to.open, host: server.url };
  const got = await gather(agent, asks, { to: here, ...(pr && there && { from: await git(dir, ["rev-parse", "refs/there"]) }) });
  const { jobs, files: own1 } = got.change;
  const words = say(got);
  const off = own1.filter((f) => !f.on).map((f) => f.path);
  // a branch that's already there can only grow, and a merge in it has to stay a merge
  const fixed = (there && !pr) || (there && !jobs) || (all && !jobs) || !own1.length;
  const mode = fixed ? "" : all && words.jobs ? "jobs" : "one";
  const lone = jobs?.length === 1 && jobs[0].title && !off.length;
  const plan = { repo, from: got.change.from, mode, jobs, real };
  let nobody = "";
  if (mode && !lone && off.length < own1.length) {
    sha = await build(plan, { title: words.title, titles: words.jobs?.map((g) => g.title), skip: off }).catch((err) => {
      if (!err.nobody) throw err;
      return (nobody = err.message), real;
    });
    await git(dir, ["update-ref", "refs/heads/mine", sha]);
  }
  const count = Number(await git(dir, ["rev-list", "--count", sha, "--not", from]));
  if (!count && !pr) throw new Error(`${to.name} already has everything on ${branch}.`);
  const commits = await commitsIn(dir, sha, from);
  const start = await git(dir, ["merge-base", from, sha]);
  const known = new Map(own1.map((f) => [f.path, f]));
  const files = (await changes(dir, start, real)).map((f) => ({ ...f, on: known.get(f.path)?.on ?? true, ...(mode && !nobody && known.has(f.path) && { sha: known.get(f.path).sha, why: known.get(f.path).why, pick: true }) }));
  const sent = files.filter((f) => f.on || !f.pick);
  if (await carries(dir, sha, from)) throw new Error(`A commit on ${branch} has a value from your .env or another hidden file in it, so mun won't send it to ${name}. Take it out of the commits first.`);
  const { touched, past, older } = await inside(dir, sha, from, sent);
  const runs = [...new Set([...sent.map((f) => f.path), ...touched])].filter((f) => host.ci.test(f));
  const mine = await run("git", ["-C", repo, "rev-parse", "--verify", `refs/heads/${base}`]).then((r) => r.stdout.trim(), () => from);
  const yours = count - Number(await git(dir, ["rev-list", "--count", sha, "--not", from, mine]));

  const id = store.newId();
  const form = pr ? "" : await formIn(repo, base);
  const more = issue ? of(issue.source).closes(issue, here) : "";
  const fit = (text) => [form ? fillForm(form, text) : text, more].filter(Boolean).join("\n\n");
  const full = (text) => fit((host.tame || String)(text || saidOf(said)));
  looks.set(agent.id, { id, spot: agent.spot, who, dir, sha: real, start, from, files, past, older, branch, base, own, to, pr: pr?.number, git: agent.git, plan: nobody ? { ...plan, mode: "" } : plan, lone, form: !!form, body: got.change.wordy, fit: full });
  return {
    id, count, mode: nobody ? "" : mode, jobs: words.jobs, by: words.by, cost: words.cost, wait: words.wait, nobody, commits, files: files.slice(0, 200).map(({ sha, ...f }) => f), total: files.length, off: files.filter((f) => f.pick && !f.on).map((f) => f.path), past, older, runs, yours, branch,
    loose: await loose(agent),
    base: pr?.base || base,
    to: to.name,
    open: to.open,
    places: [own.name, own.parent].filter(Boolean),
    login: me,
    saved: who.saved,
    pr: pr && { number: pr.number, title: pr.title, url: host.link(server, to.name, pr.number) },
    title: words.title.slice(0, 200),
    text: full(words.full),
    ...hosts.site(server),
  };
}

export async function lines(agentId, id, n, near) {
  const p = looks.get(agentId);
  const f = p?.id === id && p.files[n];
  if (!f) throw new Error("Close this and open it again to see the files.");
  const out = { ...(await both(p, f, near)), repo: p.spot };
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

export async function both(p, f, near) {
  try {
    const [a, b] = await Promise.all([p.start, p.sha].map((at, i) => (f.how === (i ? "gone" : "add") ? Buffer.alloc(0) : git(p.dir, ["cat-file", "blob", `${at}:${f.path}`], { raw: true }))));
    return { ...undo.text(a, b, near), file: f.path };
  } catch {
    return { note: "This file is too big to show here." };
  }
}

export async function send(agent, { id, title, text, titles = [], skip = [] }) {
  const p = looks.get(agent.id);
  if (p?.id !== id || !p.own || p.spot !== agent.spot) throw new Error(lost);
  title = clean(title).trim();
  text = clean(text).trim();
  const { real, repo, mode, jobs } = p.plan;
  if (!title && (!p.pr || (mode === "one" && !p.lone && !p.done))) throw new Error("Give it a title.");
  if (!p.done && (await tip(repo, p.branch)) !== real) throw new Error(`${p.branch} changed since you looked. Close this and open it again.`);
  const can = new Set(p.files.filter((f) => f.pick).map((f) => f.path));
  skip = skip.filter((f) => can.has(f));
  looks.delete(agent.id);
  const { server } = p.who;
  try {
    if (!p.done) {
      let now = real;
      if (mode && (skip.length || !p.lone)) now = await build(p.plan, { title: title || jobs[0].title, text: p.form || !p.body ? "" : text, titles: titles.map((t) => clean(t)), skip });
      if (now !== real && (await carries(p.dir, now, p.from))) throw new Error(`A commit on ${p.branch} has a value from your .env or another hidden file in it, so mun won't send it to ${server.name}. Leave that file out first.`);
      await git(p.dir, ["push", "-q", "--no-follow-tags", "--no-signed", "--recurse-submodules=no", `${place(server)}/${p.own.name}.git`, `${now}:refs/heads/${p.branch}`], { who: p.who });
      p.done = now;
      const left = now === real ? real : await goOn(agent, real, now, skip);
      if (mode) setGit(agent, agent.extra, { ...agent.git, ticks: { ...agent.git.ticks, ...split.ticksOf(p.files.filter((f) => f.pick), skip) }, rest: { sha: left, out: skip } });
    }
    const number = p.pr || (await create(p, title, text));
    clear(p.dir);
    return { number, repo: p.to.name, ...(server.kind !== "github" && { host: server.url }), url: hosts.host(server).link(server, p.to.name, number), sha: p.done };
  } catch (err) {
    looks.set(agent.id, p);
    throw err;
  }
}

export const fitted = (agentId, text) => looks.get(agentId)?.fit?.(text) ?? text;

function create({ who, to, own, branch, base }, title, body) {
  const { name } = who.server;
  const host = hosts.host(who.server);
  return host.create(who, { to, own, branch, base, title, body }).catch((err) => {
    throw new Error(`${branch} is on ${name} now, but the ${host.pull} didn't open. ${err.message}`);
  });
}

// what a merge needs from the server, into a repo of its own
export async function bring(agent, dir, what, on) {
  const { repo, base, branch, pr } = agent.git;
  const { server, name: at, away } = await origin(repo);
  if (!server) return { signin: true, repo: away, ...hosts.unknown(away) };
  const who = await hosts.session(server);
  if (!who) return { signin: true, repo: at, ...hosts.service(server) };
  const from = what === "get" ? at : pr?.repo || at;
  const ref = what === "get" ? branch : on || base;
  if (!(await fetcher(dir, who)(from, ref, "refs/theirs"))) throw new Error(`${from} has no ${ref} branch on ${server.name} anymore.`);
  return { sha: await git(dir, ["rev-parse", "refs/theirs"]), base: ref, name: server.name };
}

// commits someone else added
export async function coming(agent) {
  const { repo, branch } = agent.git;
  const { server, name: at, away } = await origin(repo);
  if (!server) return { signin: true, repo: away, ...hosts.unknown(away) };
  const who = await hosts.session(server);
  if (!who) return { signin: true, repo: at, ...hosts.service(server) };
  const mine = (await run("git", ["-C", repo, "rev-parse", "--verify", `refs/heads/${branch}`])).stdout.trim();
  const dir = await desk(agent.id, repo);
  if (!(await fetcher(dir, who)(at, branch, "refs/there"))) throw new Error(`${branch} isn't on ${server.name} anymore.`);
  const sha = await git(dir, ["rev-parse", "refs/there"]);
  const count = Number(await git(dir, ["rev-list", "--count", sha, "--not", mine]));
  if (!count) return { count, branch, ...hosts.site(server) };
  const start = await git(dir, ["merge-base", mine, sha]).catch(() => {
    throw new Error(`${branch} on ${server.name} has nothing in common with the one here, so mun can't put them together.`);
  });
  const files = await changes(dir, start, sha);
  await git(dir, ["bundle", "create", "-q", path.join(dir, "new.bundle"), "refs/there", "--not", mine]);
  const id = store.newId();
  looks.set(agent.id, { id, spot: agent.spot, dir, sha, start, files, from: server.name });
  return { id, count, branch, commits: await commitsIn(dir, sha, mine), files: files.slice(0, 200), total: files.length, ...hosts.site(server) };
}

export async function take(agent, id) {
  const p = looks.get(agent.id);
  if (p?.id !== id || p.own || p.spot !== agent.spot) throw new Error(lost);
  await join(agent, path.join(p.dir, "new.bundle"), p.sha, p.from);
  forget(agent.id);
}
