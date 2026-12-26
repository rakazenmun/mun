import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { genuine } from "../git.js";
import { eachRepo } from "../roots.js";
import { parse, spec } from "./flags.js";

const MOST = 50000;

const diff = {
  letters: "puswbRazWMC",
  withs: "USGl",
  long: "stat shortstat numstat name-only name-status summary patch no-patch raw minimal patience histogram color no-color word-diff color-words check full-index abbrev find-renames find-copies no-renames ignore-all-space ignore-space-change ignore-space-at-eol ignore-blank-lines function-context text no-prefix exit-code quiet compact-summary patch-with-stat pickaxe-all pickaxe-regex no-ext-diff no-textconv",
  needs: "unified diff-filter diff-algorithm inter-hunk-context",
  num: true,
};
const log = {
  letters: `${diff.letters}iEFcqg`,
  withs: `${diff.withs}n`,
  long: `${diff.long} oneline graph decorate no-decorate all branches tags remotes reverse merges no-merges first-parent follow abbrev-commit no-abbrev-commit topo-order date-order author-date-order relative-date left-right cherry-pick no-notes`,
  needs: `${diff.needs} author committer since until after before grep format pretty date max-count skip`,
  num: true,
};

const subs = {
  diff: { ...diff, long: `${diff.long} cached staged merge-base` },
  log,
  show: log,
  status: { letters: "sbz", long: "short branch porcelain long ignored no-renames show-stash ahead-behind no-ahead-behind untracked-files" },
  blame: { letters: "wlsefnctMC", withs: "L", long: "line-porcelain porcelain root show-stats date" },
  branch: { letters: "arvl", long: "all remotes list verbose show-current no-color color" },
  tag: { letters: "l", long: "list" },
  remote: { letters: "v", long: "verbose" },
  "rev-parse": { long: "show-toplevel abbrev-ref short verify is-inside-work-tree show-prefix symbolic-full-name" },
  "ls-files": { letters: "cdmoszt", long: "cached deleted modified others stage exclude-standard full-name error-unmatch" },
  "ls-tree": { letters: "rdtlz", long: "name-only name-status full-tree long abbrev" },
  "merge-base": { letters: "a", long: "all is-ancestor" },
  "cat-file": { letters: "pts" },
  grep: { letters: "niIlLcwvEFPGhHpWoz", withs: "eABCm", long: "line-number ignore-case files-with-matches name-only count word-regexp extended-regexp fixed-strings perl-regexp cached heading break show-function function-context color no-color all-match and or not", needs: "max-depth max-count" },
  version: {},
};
const specs = Object.fromEntries(Object.entries(subs).map(([k, s]) => [k, spec(s)]));
const patches = ["diff", "log", "show"];
const bare = ["branch", "tag", "remote", "version"];

const keys = /^(?:core\.(?:hookspath|fsmonitor|editor|repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|abbrev|longpaths|protecthfs|protectntfs|compression|bigfilethreshold|sparsecheckout|sparsecheckoutcone|fscache|untrackedcache|commitgraph|preloadindex|trustctime|checkstat)|extensions\.(?:objectformat|refstorage)|user\.(?:name|email|signingkey|useconfigonly)|init\.defaultbranch|branch\..+\.(?:remote|merge|rebase|description|pushremote|vscode-merge-base|gh-merge-base|github-pr-owner-number|github-pr-base-branch)|branch\.(?:autosetupmerge|autosetuprebase|sort)|remote\..+\.(?:url|pushurl|fetch|push|tagopt|prune|prunetags|gh-resolved)|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|fetch\.prune(?:tags)?|rebase\.(?:autostash|autosquash|updaterefs)|merge\.(?:ff|conflictstyle)|color\.[a-z.]+|gc\.auto|commit\.gpgsign|tag\.gpgsign|rerere\.enabled)$/;

const run = (file, args, opts) => new Promise((done) => execFile(file, args, { ...opts, windowsHide: true, timeout: 5000, maxBuffer: 5e6, encoding: "utf8" }, (err, out) => done(err ? null : out)));
const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

// a link in here can lead git to files outside the folder
function linked(dir) {
  let n = 0;
  const walk = (at) => fs.readdirSync(at, { withFileTypes: true }).some((it) => ++n > MOST || (it.isDirectory() ? walk(path.join(at, it.name)) : !it.isFile()));
  return walk(dir);
}

const asBare = (dir) => stat(path.join(dir, "HEAD")) && stat(path.join(dir, "objects")) && stat(path.join(dir, "refs"));

async function repo(agent, cwd, root) {
  let top = cwd;
  while (!stat(path.join(top, ".git"))) {
    if (asBare(top) || top === root || path.dirname(top) === top) return null;
    top = path.dirname(top);
  }
  const dot = path.join(top, ".git");
  if (asBare(top) || top.includes(path.delimiter) || stat(path.join(top, ".gitmodules"))) return null;
  if (stat(dot).isDirectory()) {
    if (["modules", "lfs", "commondir", "objects/info/alternates", "objects/info/http-alternates"].some((f) => stat(path.join(dot, f))) || linked(dot)) return null;
    return { top, dir: dot, config: path.join(dot, "config") };
  }
  const own = eachRepo(agent).find((a) => fs.realpathSync.native(a.folder) === top);
  if (!own?.git) return null;
  await genuine(own);
  const dir = fs.realpathSync.native(/^gitdir: (.+)$/m.exec(fs.readFileSync(dot, "utf8"))[1].trim());
  const main = path.resolve(dir, "../..");
  if (stat(path.join(main, "modules")) || stat(path.join(main, "lfs"))) return null;
  return { top, dir, config: path.join(main, "config"), own: [own.git.base, own.git.branch] };
}

const outside = (bin) => path.join(bin, "none");
export const env = (bin, top) => ({
  HOME: outside(bin),
  XDG_CONFIG_HOME: outside(bin),
  GIT_CONFIG_GLOBAL: outside(bin),
  GIT_CEILING_DIRECTORIES: path.dirname(top),
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "none",
  GIT_TERMINAL_PROMPT: "0",
  GIT_PAGER: "cat",
});

const over = (bin) => ["core.fsmonitor=false", `core.hooksPath=${outside(bin)}`, "safe.bareRepository=explicit"];
const flags = (list) => ["--no-pager", ...list.flatMap((c) => ["-c", c])];

async function settings(bin, cwd, at, base) {
  const text = fs.readFileSync(at.config, "utf8");
  if (/include/i.test(text)) return null;
  const opts = { cwd, env: { ...base, ...env(bin, at.top) } };
  const [list, dir] = await Promise.all([
    run(bin, [...flags(over(bin)), "config", "--list", "--no-includes", "--show-scope", "-z"], opts),
    run(bin, [...flags(over(bin)), "rev-parse", "--absolute-git-dir"], opts),
  ]);
  if (!list || !dir || fs.realpathSync.native(dir.trim()) !== fs.realpathSync.native(at.dir)) return null;
  const out = over(bin);
  const parts = list.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [scope, line] = [parts[i], parts[i + 1]];
    const key = line.split("\n")[0];
    if (scope === "command") continue;
    if (scope !== "system") {
      if (!keys.test(key) || (key === "core.bare" && !/\nfalse$/.test(line))) return null;
    } else if (/^filter\./.test(key)) out.push(key.endsWith(".required") ? `${key}=false` : `${key}=`);
  }
  return out;
}

const named = (word, own) => word.split(/\.{2,3}/).every((r) => {
  const name = /^\^?([^~^:]*)[~^\d]*(?::[^:]*)?$/.exec(r)?.[1];
  return name !== undefined && ["", "HEAD", "@", ...own].includes(name);
});

function fits(sub, args, at, inside) {
  const got = parse(args, specs[sub]);
  if (!got) return null;
  const { free, rest, opts } = got;
  if (opts.some(([k, v]) => ["format", "pretty"].includes(k) && /%G/.test(v))) return null;
  if (bare.includes(sub) && (free.length || rest.length)) return null;
  const words = sub === "grep" && !opts.some(([k]) => k === "e") ? free.slice(1) : free;
  if (![...words, ...rest].every((w) => inside(w))) return null;
  if (at.own) {
    const refs = opts.some(([k]) => ["all", "branches", "tags", "remotes", "a", "r"].includes(k));
    const files = !args.includes("--") && !["ls-tree", "rev-parse", "merge-base"].includes(sub);
    if (refs || ["tag", "cat-file", "branch"].includes(sub) || !words.every((w) => named(w, at.own) || (files && inside(w, true)))) return null;
  }
  return true;
}

export async function git(agent, bin, words, { cwd, root, inside, base }) {
  const args = words.slice(1);
  if (args[0] === "--no-pager") args.shift();
  const sub = args[0] === "--version" ? "version" : args[0];
  if (!Object.hasOwn(specs, sub)) return null;
  const at = await repo(agent, cwd, root);
  if (!at || !fits(sub, args.slice(1), at, inside)) return null;
  const set = await settings(bin, cwd, at, base);
  if (!set) return null;
  const more = patches.includes(sub) ? ["--no-ext-diff", "--no-textconv", "--ignore-submodules=all"] : sub === "status" ? ["--ignore-submodules=all"] : ["blame", "grep"].includes(sub) ? ["--no-textconv"] : [];
  return { args: [...flags(set), sub, ...more, ...args.slice(1)], env: env(bin, at.top), text: [`git ${sub}`, ...args.slice(1)].join(" ") };
}
