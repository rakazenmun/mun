import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import * as env from "./env.js";
import * as git from "./git.js";
import { runs } from "./checks.js";
import { list, copy, gitty } from "./copies.js";
import { straight } from "./undo.js";
import { hidden } from "./shown.js";
import { eachRepo, roots, showOf } from "./roots.js";
import * as box from "./box.js";
import * as wall from "./wall/wall.js";
import { login, user } from "./wall/places.js";

const run = promisify(execFile);
const MOST = 2000;
const HUGE = 200e6;
const SHOW = 40;
const saved = store.load("ready.json", {});

export const get = (top) => ({ files: [], setup: "", ...saved[store.native(top)] });

export async function set(top, { files, setup }) {
  const now = get(top);
  if (files !== undefined) now.files = [...new Set([].concat(files).map((f) => tidy(top, f)))];
  if (setup !== undefined && String(setup).trim() !== now.setup) {
    now.setup = String(setup).trim();
    if (now.setup.length > 1000) throw new Error("Keep the setup command under 1,000 characters.");
    now.ok = now.setup ? [await print(top, now.setup)] : [];
  }
  saved[store.native(top)] = now;
  store.save("ready.json", saved);
  return now;
}

export async function keep(list) {
  for (const { folder, race, ...want } of Array.isArray(list) ? list : []) await set(race ? await place(full(folder)) : await git.find(folder), want);
}

const full = (folder) => String(folder || "").trim().replace(/^~(?=$|[\\/])/, os.homedir());

// a repo picks what npm ci or ./setup.sh does, so a new version of those files needs a new OK
export async function print(folder, command) {
  const words = [...(/\b(make|just)\b/.test(command) ? ["makefile", "Makefile", "justfile"] : []), ...command.split(/[\s"'=;&|()]+/)].filter(Boolean);
  const named = [...new Set(words.map((w) => path.relative(folder, path.resolve(folder, w)).replaceAll("\\", "/")))].filter((w) => w && !w.startsWith("../") && !path.isAbsolute(w) && fs.statSync(path.join(folder, w), { throwIfNoEntry: false })?.isFile());
  // cp .env.example .env names a file that only one of the copies has
  const ours = named.length ? new Set(await out(folder, "ls-files", "-z", "--", ...named.map((w) => `:(literal)${w}`))) : new Set();
  // git on windows can give the copy other line endings
  const used = named.filter((w) => ours.has(w)).sort().map((w) => [w, crypto.createHash("sha256").update(fs.readFileSync(path.join(folder, w), "latin1").replaceAll("\r\n", "\n")).digest("hex")]);
  return JSON.stringify([command, runs(folder, command), used]);
}

export const sure = async (top, folder, command) => !!get(top).ok?.includes(await print(folder, command));

export const saw = async (top, folder, command) => !!get(top).saw?.includes(await print(folder, command));

export async function allow(top, folder, command, person) {
  const ok = await print(folder, command);
  const now = get(top);
  now.ok = [...(now.ok || []), ok].slice(-10);
  if (person) now.saw = [...(now.saw || []), ok].slice(-10);
  saved[store.native(top)] = now;
  store.save("ready.json", saved);
}

// files
function tidy(top, file) {
  const rel = path.posix.normalize(String(file).trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, ""));
  const bits = rel.split("/");
  if (!rel || rel === "." || bits[0] === ".." || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) throw new Error(`Pick a file inside ${top}, like .env or config/local.json.`);
  if (bits.some(gitty) || bits.includes("node_modules")) throw new Error(`mun can't copy ${rel}. A setup command can make it instead.`);
  return rel;
}

async function out(top, ...args) {
  const got = await run("git", ["-C", top, "-c", "core.fsmonitor=false", ...args], { maxBuffer: 50e6, windowsHide: true }).catch(() => ({ stdout: "" }));
  return got.stdout.split("\0").filter(Boolean);
}

async function ignored(top) {
  const look = (...more) => out(top, "ls-files", "-z", "-o", "-i", "--directory", ...more);
  const all = await look("--exclude-standard");
  const asked = fs.existsSync(path.join(top, ".worktreeinclude")) ? new Set(await look("--exclude-from=.worktreeinclude")) : new Set();
  return all.map((f) => f.replace(/\/$/, "")).filter((f) => !f.split("/").includes("node_modules") && (asked.has(f) || asked.has(`${f}/`) || (env.likely(f) && !all.includes(`${f}/`)))).slice(0, SHOW);
}

const read = (top, file) => {
  try {
    return fs.readFileSync(path.join(top, file), "utf8");
  } catch {
    return "";
  }
};

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

const win = process.platform === "win32";
const locks = [
  ["pnpm-lock.yaml", "pnpm install --frozen-lockfile"],
  ["yarn.lock", "yarn install"],
  ["bun.lock", "bun install"],
  ["bun.lockb", "bun install"],
  ["package-lock.json", "npm ci"],
  ["uv.lock", "uv sync"],
  ["poetry.lock", "poetry install"],
  ["requirements.txt", win ? "python -m venv .venv && .venv\\Scripts\\pip install -r requirements.txt" : "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"],
  ["Gemfile.lock", "bundle install"],
  ["composer.lock", "composer install"],
  ["go.sum", "go mod download"],
];

// other apps keep a setup command in the repo
const theirs = [
  ["conductor.json", (x) => x.scripts?.setup],
  [".cursor/worktrees.json", (x) => x[win ? "setup-worktree-windows" : "setup-worktree-unix"] ?? x["setup-worktree"]],
  [".superset/config.json", (x) => x.setup],
  [".devcontainer/devcontainer.json", (x) => x.postCreateCommand],
];

export function offers(top) {
  const own = theirs.flatMap(([from, pick]) => {
    const got = pick(parse(read(top, from)) || {});
    const command = (Array.isArray(got) ? got.join(" && ") : typeof got === "string" ? got : "").trim();
    return command && command.length <= 1000 && !/[\r\n]/.test(command) && !hidden(command) && !/_(ROOT|WORKTREE)?_?PATH\b/.test(command) ? [{ command, from }] : [];
  });
  const found = locks.filter(([f]) => fs.existsSync(path.join(top, f))).map(([from, command]) => ({ command, from }));
  return [...own, ...found].filter((o, i, all) => all.findIndex((x) => x.command === o.command) === i).slice(0, 4);
}

// form
export function reads(command) {
  const files = box.on() || !wall.up() ? [] : login(command).files.map((f) => path.relative(user, f)).map((f) => (f.startsWith("..") ? path.join(user, f) : f));
  return files.length ? `It can read your ${files.join(" and ")}.` : "";
}

export async function look({ folder, name, branch, race, setup }) {
  const dir = full(folder);
  const top = race ? await place(dir) : await git.find(dir);
  const now = get(top);
  const read = reads(setup ?? now.setup);
  if (race) return { repo: top, setup: now.setup, reads: read, offers: offers(dir) };
  const typed = String(branch || "").trim();
  const want = typed ? await git.named(typed).catch((err) => ({ why: err.message })) : git.branchFor(name || "agent");
  const names = [...new Set([...now.files, ...(await ignored(top))])];
  return {
    repo: top,
    setup: now.setup,
    reads: read,
    offers: offers(top),
    files: names.map((f) => ({ path: f, on: now.files.includes(f), gone: !fs.existsSync(path.join(top, f)) })),
    ...(want.why ? { why: want.why } : { branch: await git.free(top, want, !typed), want, typed }),
  };
}

// a race can start from a repo, an agent's own copy of one, or any folder
export async function place(folder) {
  const dir = store.native(folder);
  const own = store.listAgents().flatMap(eachRepo).find((a) => a.git && store.sameDir(a.folder, dir));
  if (own) return own.git.repo;
  const top = await git.find(dir).catch(() => dir);
  return store.sameDir(top, dir) ? top : dir;
}

// bring
async function one(top, folder, rel) {
  const from = path.join(top, rel);
  const to = path.join(folder, rel);
  if (!fs.existsSync(from)) return "it's gone from your repo";
  if (!store.within(fs.realpathSync(top), fs.realpathSync(from))) return "it's a link to somewhere outside your repo";
  if (fs.lstatSync(to, { throwIfNoEntry: false })) return "the branch already has a file there";
  if (!straight(to)) return "a folder on the way to it is a link";
  if (fs.statSync(from).isFile()) {
    if (fs.statSync(from).size > HUGE) return "it's over 200 MB";
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(fs.realpathSync(from), to, fs.constants.COPYFILE_EXCL);
    return "";
  }
  const items = await list(fs.realpathSync(from), undefined, MOST).catch((err) => {
    if (err.code === "MANY") return null;
    throw err;
  });
  if (!items) return `it has more than ${MOST.toLocaleString("en-US")} files`;
  if ([...items.values()].reduce((n, x) => n + x.size, 0) > HUGE) return "it's over 200 MB";
  await copy(fs.realpathSync(from), to, { items: new Map([...items].filter(([, x]) => x.kind !== "other")) });
  return "";
}

function secrets(folder, files) {
  const spots = files.map((f) => path.join(folder, f)).filter((f) => fs.existsSync(f));
  const isDir = (f) => fs.statSync(f).isDirectory();
  const folders = spots.filter(isDir);
  const inner = folders.flatMap((d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((it) => it.isFile()).map((it) => path.join(it.parentPath, it.name))).slice(0, MOST);
  env.watch([...spots.filter((f) => !isDir(f)), ...inner], folders);
}

export async function bring({ folder, git: { repo } }) {
  const { files } = get(repo);
  const got = [];
  const missed = [];
  for (const f of files) {
    const why = await one(repo, folder, f).catch((err) => (err.code === "EACCES" ? "mun isn't allowed to read it" : err.message));
    if (why) missed.push({ path: f, why });
    else got.push(f);
  }
  secrets(repo, files);
  secrets(folder, got);
  return { files: got, missed };
}

export function boot() {
  for (const [top, { files }] of Object.entries(saved)) if (fs.existsSync(top)) secrets(top, files || []);
  for (const a of store.listAgents()) for (const x of a.ready || []) secrets(x.folder, x.files);
}

export const hush = secrets;

export async function found(folder, top, files) {
  const some = files.filter((f) => !f.split("/").includes("node_modules") && (env.likely(f) || get(top).files.includes(f)));
  if (!some.length) return [];
  const tracked = new Set(await out(folder, "ls-files", "-z", "--", ...some.slice(0, 200).map((f) => `:(literal)${f}`)));
  return some.filter((f) => !tracked.has(f)).slice(0, SHOW);
}

export function note(a) {
  const spots = (a.ready || []).flatMap((x) => {
    const at = roots(a).find((r) => r.folder === x.folder);
    return at ? [{ ...x, name: at.name }] : [];
  });
  const files = spots.flatMap((x) => x.files.map((f) => `\`${showOf(x, f)}\``));
  const ran = spots.filter((x) => x.setup && x.state === "ok").map((x) => `\`${x.setup}\`${x.name ? ` in ${x.name}` : ""}`);
  return [
    files.length && `mun copied ${files.join(", ")} from the user's own copy. ${files.length > 1 ? "They hold" : "It holds"} secrets, so you see [key hidden] where the values are, but your commands and the app get the real ones. Don't print, send or commit them.`,
    ran.length && `mun already ran ${ran.join(" and ")}, so you don't have to install anything first.`,
  ].filter(Boolean).join(" ");
}
