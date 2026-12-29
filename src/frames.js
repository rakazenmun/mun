import fs from "node:fs";
import path from "node:path";
import { real, resolve, grab } from "./tools.js";
import { clean } from "./bus.js";

const MOST = 3;
const frame = /(?:file:\/\/)?((?:[A-Za-z]:)?[^\s'"`(),:]+\.\w{1,5})(?::|", line |\()(\d+)/g;

const TEST = 60;
const LONG = 5000;
const tests = /^\s*(?:(?:test|it|specify|Deno\.test)(?:\.\w+)*\(|(?:async\s+)?def test|func (?:\([^)]*\) )?Test|(?:pub )?(?:async )?fn \w+\(|(?:@Test\b.*)?(?:public |private )?(?:async )?(?:void|Task) \w+\()/;
const deep = (l) => l.search(/\S/);

// the lines around a failed check made agents open the whole test file for the rest of that test
function whole(lines, n) {
  let from = n - 1;
  let least = deep(lines[from]);
  while (!tests.test(lines[from])) {
    do from--;
    while (from >= 0 && (deep(lines[from]) < 0 || deep(lines[from]) >= least));
    if (from < 0) return null;
    least = deep(lines[from]);
  }
  let to = from + 1;
  while (to < lines.length && (deep(lines[to]) < 0 || deep(lines[to]) > least)) to++;
  if (/^\s*[)\]}]/.test(lines[to] || "")) to++;
  while (to > from + 1 && deep(lines[to - 1]) < 0) to--;
  return to - from <= TEST ? [from + 1, to] : null;
}

function code(spot, n) {
  if (fs.lstatSync(spot.full).size > 2e6) return "";
  const lines = clean(grab(spot).toString("utf8")).split("\n");
  if (!lines[n - 1]?.trim()) return "";
  // what a test sets up at the top of its file was the clue, and the agent found it after nine steps
  const one = whole(lines, n);
  const all = one && lines.length <= TEST && lines.join("\n").length < LONG ? [1, lines.at(-1) ? lines.length : lines.length - 1] : one;
  const [from, to] = all || [Math.max(1, n - 2), Math.min(lines.length, n + 1)];
  return { from, to, test: !!all, text: lines.slice(from - 1, to).map((l, i) => `${from + i}: ${l.slice(0, all ? 500 : 200)}`).join("\n") };
}

// the lines a failure points at, so the agent doesn't spend a step on each
// had keeps which tests it saw whole, so they come once
export function pointed(folder, text, shut, name = (p) => p, had = []) {
  const top = real(folder);
  const found = new Map();
  const parts = [];
  for (const line of text.split("\n")) {
    if (/^\s*location:/.test(line)) continue;
    for (const [, p, n] of line.matchAll(frame)) {
      const file = path.resolve(top, p);
      const show = path.relative(top, file).split(path.sep).join("/");
      const id = `${show}:${n}`;
      if (found.has(id) || /(^|\/)(node_modules|\.git)\//.test(show) || shut?.(show)) continue;
      try {
        const spot = resolve(top, file);
        const got = spot.inside && spot.full === file && !parts.some((x) => x.test && x.show === show && x.from <= n && x.to >= n) && code(spot, Number(n));
        found.set(id, true);
        if (got && !had.includes(`${show}:${got.from}`)) parts.push({ ...got, show });
      } catch {}
    }
  }
  const few = parts.length > MOST ? [...parts.slice(0, MOST - 1), parts.at(-1)] : parts;
  let left = LONG;
  const out = few.filter((x, i) => (left -= x.text.length) >= 0 || !i).map((x) => `${name(x.show)}\n${x.text}`);
  for (const x of few) if (x.test) had.push(`${x.show}:${x.from}`);
  const made = where(top, few.filter((x) => x.test), shut, name);
  return [...out, made && `Where the test's calls are made:\n${made}`].filter(Boolean).join("\n");
}

// where the code under test is
const CALLS = 6;
const calls = /(?<![\w$.'"`#])([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?(?=\s*\()/g;
const brings = [/\bimport\s+([^;'"]+?)\s+from\s+["'](\.[^"']+)["']/g, /\b(?:const|let|var)\s+([^=;]+?)\s*=\s*(?:await\s+import|require)\(\s*["'](\.[^"']+)["']/g];
export const isTest = (p) => /(^|\/)(?:tests?|__tests__|spec|e2e)\/|[._-](?:test|spec)\.\w+$|(^|\/)test_[^/]*$/i.test(p);

const makes = (names) => {
  const any = names.map((n) => n.replace(/\$/g, "\\$")).join("|");
  return new RegExp(`^\\s*(?:(?:export|default|public|private|protected|internal|static|final|async|pub(?:\\([^)]*\\))?|override)\\s+)*(?:(?:function\\s*\\*?|def|func(?:\\s*\\([^)]*\\))?|fn|fun|class|struct|trait|interface)\\s+(${any})\\b|(?:const|let|var)\\s+(${any})\\s*=|(?:exports|module\\.exports)\\.(${any})\\s*=)`);
};

function open(top, show) {
  const spot = resolve(top, path.join(top, show));
  if (!spot.inside || fs.lstatSync(spot.full).size > 1e6) return "";
  const text = clean(grab(spot).toString("utf8"));
  return text.includes("\0") ? "" : text;
}

// each name the test file takes from another file, and that file
export function imports(top, show, text) {
  const out = new Map();
  const near = (p) => ["", ".js", ".ts", ".mjs", ".cjs", ".tsx", ".jsx", "/index.js", "/index.ts"].map((x) => path.posix.join(path.posix.dirname(show), p) + x).find((x) => fs.lstatSync(path.join(top, x), { throwIfNoEntry: false })?.isFile());
  for (const re of brings) for (const [, names, from] of text.matchAll(re)) {
    const file = near(from);
    if (!file || isTest(file)) continue;
    const [, inner = ""] = /\{([\s\S]*)\}/.exec(names) || [];
    for (const n of names.replace(/\{[\s\S]*\}/, "").replace(/\*\s*as\s+/, "").split(",")) if (n.trim()) out.set(n.trim(), { file, all: true });
    for (const n of inner.split(",")) {
      const [real, as] = n.split(/\s+as\s+|\s*:\s*/).map((x) => x.trim());
      if (real) out.set(as || real, { file, name: real });
    }
  }
  for (const [, from, names] of text.matchAll(/^from\s+([\w.]+)\s+import\s+([^#\n]+)/gm)) {
    const at = from.replace(/^\.+/, "").replaceAll(".", "/");
    const file = [`${at}.py`, `${at}/__init__.py`, `src/${at}.py`, `src/${at}/__init__.py`].find((x) => fs.lstatSync(path.join(top, x), { throwIfNoEntry: false })?.isFile());
    if (file) for (const n of names.replace(/[()]/g, "").split(",")) out.set(n.trim().split(/\s+as\s+/).at(-1), { file, name: n.trim().split(/\s+as\s+/)[0] });
  }
  return out;
}

function where(top, tests, shut, name) {
  const out = new Map();
  for (const t of tests) {
    let text = "";
    try {
      text = open(top, t.show);
    } catch {}
    const from = imports(top, t.show, text);
    for (const [, a, b] of t.text.matchAll(calls)) {
      const x = from.get(a) || (!b && { file: t.show, name: a, own: true });
      const want = x?.all ? b : x?.name;
      if (!want || out.has(`${x.file} ${want}`) || shut?.(x.file)) continue;
      try {
        const fits = makes([want]);
        const lines = open(top, x.file).split("\n");
        const n = lines.findIndex((l, i) => fits.test(l) && (!x.own || (!/^\s/.test(l) && (i < t.from - 1 || i >= t.to))));
        if (n >= 0) out.set(`${x.file} ${want}`, `${name(x.file)}:${n + 1}: ${lines[n].trim().slice(0, 140)}`);
      } catch {}
    }
  }
  return [...out.values()].slice(0, CALLS).join("\n");
}
