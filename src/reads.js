import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { holds } from "./env.js";
import { resolve } from "./tools.js";
import { roots } from "./roots.js";
import { git } from "./reads/git.js";
import { parse, spec } from "./reads/flags.js";
import { quote, quoteWin, split, splitWin } from "./reads/words.js";

const win = process.platform === "win32";
const count = /^[+-]?\d+$/;
const list = /^[\d,-]+$/;
// through a linked folder .. leads somewhere else than the path says
const climbs = (p) => {
  const parts = p.split(/[\\/]+/);
  const first = parts.findIndex((x) => !["", ".", ".."].includes(x));
  return first >= 0 && parts.includes("..", first);
};
const size = /^\d+$/;

const specs = {
  ls: { letters: "aAlh1tSrRFdpgsicuGoqxCm", long: "all almost-all human-readable recursive color directory group-directories-first" },
  cat: { letters: "nbsAeEtTv", long: "number number-nonblank squeeze-blank show-all" },
  head: { letters: "qv", withs: "nc", needs: "lines bytes", long: "quiet verbose", num: true, values: count },
  tail: { letters: "qvr", withs: "nc", needs: "lines bytes", long: "quiet verbose", num: true, values: count },
  wc: { letters: "lwcmL", long: "lines words bytes chars max-line-length" },
  cut: { letters: "s", withs: "fcb", withsText: "d", long: "only-delimited", needs: "fields characters bytes", values: list },
  sort: { letters: "nrufhVbdgMs", long: "numeric-sort reverse unique ignore-case human-numeric-sort version-sort" },
  uniq: { letters: "cdui", long: "count repeated unique ignore-case", none: true },
  grep: { letters: "rniIlLcvwxoqEFPHhsab", withs: "ABCm", withsText: "e", long: "recursive line-number ignore-case files-with-matches files-without-match count invert-match word-regexp line-regexp only-matching extended-regexp fixed-strings perl-regexp with-filename no-filename no-messages quiet color colour", needs: "include exclude exclude-dir after-context before-context context max-count", needsText: "regexp", num: true, values: size, pattern: true },
  rg: { letters: "niIlcvwxoqFPHhsSuUN.", withs: "ABCmgtTd", withsText: "e", long: "line-number no-line-number ignore-case smart-case case-sensitive files files-with-matches files-without-match count count-matches invert-match word-regexp line-regexp only-matching fixed-strings pcre2 with-filename no-filename hidden no-ignore no-heading heading multiline color json stats", needs: "after-context before-context context max-count glob iglob type type-not max-depth sort", needsText: "regexp", pattern: true },
};
export const known = Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, spec({ ...s, withs: (s.withs || "") + (s.withsText || ""), needs: `${s.needs || ""} ${s.needsText || ""}` })]));

const tests = new Set("-name -iname -path -ipath -type -maxdepth -mindepth -size -mtime -mmin -newermt".split(" "));
const alone = new Set("-print -print0 -prune -empty -not -o -or -a -and ! ( ) -ls -depth".split(" "));

function finds(args, inside) {
  let i = 0;
  while (i < args.length && !/^[-!(]/.test(args[i])) if (!inside(args[i++])) return false;
  for (; i < args.length; i++) {
    if (tests.has(args[i])) {
      if (++i >= args.length) return false;
    } else if (!alone.has(args[i])) return false;
  }
  return true;
}

const seds = (args, inside) => args[0] === "-n" && /^(?:\d+|\$)(?:,(?:\d+|\$))?p$/.test(args[1] || "") && args.slice(2).every((a) => a[0] !== "-" && inside(a));

function reads(name, args, inside, piped) {
  if (["pwd", "true"].includes(name)) return !args.length;
  if (name === "echo") return true;
  if (name === "find") return finds(args, inside);
  if (name === "sed") return seds(args, inside);
  const s = specs[name];
  const got = parse(args, known[name]);
  if (!got) return false;
  const text = [...(s.withsText || ""), s.needsText];
  const asked = got.opts.some(([k]) => text.includes(k)) || got.opts.some(([k]) => k === "files");
  const free = [...got.free, ...got.rest];
  const files = s.pattern && !asked ? free.slice(1) : free;
  if (s.none && files.length) return false;
  const deep = got.opts.some(([k]) => ["r", "recursive"].includes(k));
  if (s.pattern && !files.length && (deep || !piped) && !inside(".")) return false;
  const values = got.opts.filter(([k, v]) => v !== undefined && !text.includes(k)).map(([, v]) => v);
  return files.every((f) => inside(f)) && values.every((v) => (s.values?.test(v) && !v.startsWith("/")) || inside(v));
}

// programs
const kits = ["busybox", "coreutils"];

function native(file) {
  if (win) return true;
  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(2);
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  return head.toString() !== "#!";
}

const within = (dir, p) => store.under(fs.realpathSync.native(dir), p);

// no agent can change it without your OK
export function own(file) {
  const dirs = [store.home, ...store.listAgents().flatMap(roots).map((r) => r.folder)].filter((d) => fs.existsSync(d));
  const writes = store.listAgents().flatMap((a) => store.rulesFor(a.id)).filter((r) => r.kind === "path" && ["write", "delete"].includes(r.act)).map((r) => r.target).filter((d) => fs.existsSync(d));
  return ![...dirs, ...writes].some((d) => within(d, file));
}

function program(name, bins) {
  for (const dir of bins) {
    if (!path.isAbsolute(dir)) return null;
    const file = path.join(dir, win ? `${name}.exe` : name);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const real = fs.realpathSync.native(file);
    const base = path.basename(real).toLowerCase().replace(/\.exe$/, "");
    return (base === name || kits.includes(base)) && own(real) && own(file) && native(real) ? file : null;
  }
  return null;
}

// null when mun can't prove that it only reads inside the agent's folder
export async function safe(agent, command, { bins = process.env.PATH, shut, stops } = {}) {
  try {
    return await look(agent, String(command), String(bins || ""), shut, stops);
  } catch {
    return null;
  }
}

async function look(agent, command, bins, shut, stops) {
  if (shut || command.length > 2000 || store.settings().askReads) return null;
  const folder = fs.realpathSync.native(agent.folder);
  const mine = roots(agent).map((r) => fs.realpathSync.native(r.folder));
  if (mine.some((d) => store.under(d, fs.realpathSync.native(store.home)))) return null;
  const all = (win ? splitWin : split)(command);
  if (!all || all.length > 8) return null;
  const dirs = bins.split(path.delimiter).filter(Boolean);
  const base = { PATH: dirs.filter((d) => path.isAbsolute(d) && fs.existsSync(d) && own(fs.realpathSync.native(d))).join(path.delimiter), LANG: process.env.LANG || "en_US.UTF-8", TERM: "dumb", ...(win && { SystemRoot: process.env.SystemRoot }) };
  let cwd = folder;
  const inside = (p, there) => {
    if (!p || p !== p.trim() || p.includes("\n") || climbs(p)) return false;
    const at = path.resolve(cwd, p);
    return mine.some((d) => resolve(d, at).inside) && (!there || fs.existsSync(at));
  };
  // part of a key gets past what hides the whole one
  const open = (p) => inside(p) && !holds(resolve(folder, path.resolve(cwd, p)).full);
  const out = [];
  let env = { ...base, HOME: folder };
  let gits = "";
  for (const [i, c] of all.entries()) {
    const [name, ...args] = c.words;
    if (name === "cd") {
      if (args.length !== 1 || args[0][0] === "-" || c.op !== "&&" || c.quiet.length || out.some((x) => x[0] !== "cd") || !inside(args[0], true)) return null;
      cwd = fs.realpathSync.native(path.resolve(cwd, args[0]));
      if (!fs.statSync(cwd).isDirectory()) return null;
      out.push(["cd", `cd ${quote(cwd)} ${c.op}`]);
      continue;
    }
    if (name !== "git" && (win || !(Object.hasOwn(specs, name) || ["pwd", "true", "echo", "find", "sed"].includes(name)))) return null;
    let words = args;
    let said = [name, ...args].join(" ");
    let run = name;
    if (!["pwd", "true", "echo"].includes(name)) {
      run = program(name, dirs);
      if (!run) return null;
    }
    if (name === "git") {
      const g = await git(agent, run, c.words, { cwd, root: mine.find((d) => store.within(d, cwd)), inside, base });
      const mark = g && JSON.stringify([g.env, run]);
      if (!g || (gits && gits !== mark)) return null;
      gits = mark;
      [words, said] = [g.args, g.text];
      env = { ...env, ...g.env };
      if (win) return stops?.(said) ? null : { file: run, args: words, env, cwd, line: { exact: [run, ...words].map(quoteWin).join(" ") } };
    } else if (!reads(name, args, ["find", "ls"].includes(name) ? inside : open, all[i - 1]?.op === "|")) return null;
    if (stops?.(said)) return null;
    out.push([name, [run === name ? name : quote(run), ...words.map(quote), ...c.quiet, c.op].filter(Boolean).join(" ")]);
    if (i === all.length - 1 && c.op) return null;
  }
  const line = out.map(([, t]) => t).join(" ");
  return out.some(([name]) => !["cd", "echo", "true"].includes(name)) ? { file: "/bin/sh", args: ["-c", line], env, cwd: folder, line } : null;
}
