import fs from "node:fs";
import path from "node:path";
import * as rules from "../rules.js";
import { folded, grab, real, resolve } from "../tools.js";
import { eachRepo, showOf } from "../roots.js";

const code = /\.(html?|jsx?|tsx?|mjs|vue|svelte|astro|php|erb|ejs|hbs|liquid|njk|twig|py|rb|go|rs|java|cs|cshtml|mdx?)$/i;
const FILES = 1500;
const BIG = 400000;
const NEAR = 4;
const flat = (s) => s.replace(/\s+/g, " ").trim();
const safe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function clues({ attrs, own }) {
  const out = [];
  const has = (k, n) => attrs[k] && out.push({ re: new RegExp(`\\b${k}(Name)?\\s*[=:]\\s*[{"'\`]+${safe(attrs[k])}["'\`]`), n });
  has("id", 3);
  has("data-testid", 3);
  has("class", 2);
  for (const k of ["placeholder", "alt", "href", "name", "aria-label", "title"]) has(k, 2);
  if (attrs.src) out.push({ re: new RegExp(safe(attrs.src.split(/[?#]/)[0].split("/").pop() || attrs.src)), n: 2 });
  const words = flat(own || "").slice(0, 60);
  if (words.length > 2) out.push({ re: new RegExp(safe(words).replace(/ /g, "\\s+")), n: 3 });
  return out;
}

function* walk(repo) {
  const top = real(repo.folder);
  const shut = rules.shut(repo);
  const dirs = [""];
  for (let n = 0; dirs.length && n < FILES; ) {
    const dir = dirs.shift();
    let items = [];
    try {
      items = fs.readdirSync(path.join(top, dir), { withFileTypes: true });
    } catch {}
    for (const it of items) {
      const rel = path.join(dir, it.name);
      if (it.name.startsWith(".") || shut?.(rel)) continue;
      if (it.isDirectory() && !folded(it.name)) dirs.push(rel);
      else if (it.isFile() && code.test(it.name) && !/\.min\.|\.(test|spec)\./.test(it.name)) n++, yield rel;
    }
  }
}

function read(repo, rel) {
  try {
    const at = resolve(repo.folder, `./${rel}`);
    const text = at.inside && fs.statSync(at.full).size < BIG ? grab(at).toString("utf8") : "";
    return text.includes("\0") ? "" : text;
  } catch {
    return "";
  }
}

const show = (repo, rel, line) => `${showOf({ name: repo.spot }, rel.split(path.sep).join("/"))}${line ? `:${line}` : ""}`;

export function part(agent, name) {
  const re = new RegExp(`\\b(function|class|const|let|var)\\s+${safe(name)}\\b`);
  for (const repo of eachRepo(agent)) {
    for (const rel of walk(repo)) {
      const text = read(repo, rel);
      const at = text.search(re);
      if (at >= 0) return show(repo, rel, text.slice(0, at).split("\n").length);
    }
  }
  return "";
}

function* spots(agent, f) {
  const [, name, line] = /^(.*?)(?::(\d+))?$/.exec(f.replace(/^\/@fs/, "").replace(/\?.*$/, ""));
  const bits = name.split(/[\\/]/).filter((b) => b && b !== "." && b !== "..");
  for (const repo of eachRepo(agent)) {
    for (let i = 0; i < bits.length; i++) {
      const at = resolve(repo.folder, `./${bits.slice(i).join("/")}`);
      if (!at.inside || at.git || rules.shut(repo)?.(at.show) || /node_modules/.test(at.show) || !fs.statSync(at.full, { throwIfNoEntry: false })?.isFile()) continue;
      yield { repo, rel: at.show, line };
      break;
    }
  }
}

export const given = (agent, files) => [...new Set(files.flatMap((f) => [...spots(agent, f)].map(({ repo, rel, line }) => show(repo, rel, line))))].slice(0, 2);

export function styled(agent, rule, from) {
  const [at] = spots(agent, from);
  if (!at) return {};
  const text = read(at.repo, at.rel);
  const i = text.search(new RegExp(`(^|[\\s,}/])${safe(rule).replace(/\s+/g, "\\s*")}\\s*[,{]`));
  if (i < 0) return { at: show(at.repo, at.rel) };
  const rest = text.slice(i).replace(/^[\s,}/]+/, "");
  const [own = ""] = /^[^{}]*\{[^{}]*\}/.exec(rest) || [];
  return { at: show(at.repo, at.rel, text.slice(0, text.length - rest.length).split("\n").length), own: own.length < 600 ? own : "" };
}

export function locate(agent, pick, page) {
  const list = clues(pick);
  if (!list.length) return [];
  let best = [];
  let top = 2;
  for (const repo of eachRepo(agent)) {
    for (const rel of walk(repo)) {
      const text = read(repo, rel);
      const hits = [];
      for (const { re, n } of list) for (const m of text.matchAll(new RegExp(re, "g"))) {
        hits.push({ line: text.slice(0, m.index).split("\n").length, n, re });
        if (hits.length > 200) break;
      }
      const own = page && show(repo, rel) === page ? 1 : 0;
      for (const h of hits) {
        const near = new Map(hits.filter((x) => x.line >= h.line && x.line < h.line + NEAR).map((x) => [x.re, x.n]));
        const score = [...near.values()].reduce((a, b) => a + b, 0) + own;
        if (score < top || (score === top && score === 2 + own)) continue;
        if (score > top) best = [];
        top = score;
        best.push(show(repo, rel, h.line));
      }
    }
  }
  best = [...new Set(best)];
  return best.length > 3 ? [] : best;
}
