import path from "node:path";
import { items } from "./into.js";
import { real, grab, folded, heads, made } from "./tools.js";
import { isTest, imports } from "./frames.js";

const CODE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|swift|cs|php|c|cc|cpp|h|hpp|m|mm|scala|lua|ex|exs|dart|vue|svelte|luau)$/i;
const side = /(?:^|\/)(?:bench|benchmarks?|examples?|docs?|scripts?|fixtures)\//;
const FILES = 3000;
const BYTES = 1e7;
const BIG = 120;
const STEP = 60;
const PLACES = 6;
const dull = new Set("the and for that this with from not are was has have when its into out can but you your new const let return await async function export import true false null assert equal deepequal strictequal test expect get set length name undefined then after before how what still also self def none class public static void string error expected actual values strictly deep testcontext anonymous file tests pass fail stack input match".split(" "));

const stem = (w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s|e)$/, "") : w);

// openLog also counts as open and log
function words(text) {
  const out = [];
  for (const w of text.match(/[A-Za-z_$][\w$]*/g) || []) {
    const parts = w.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[\s_$]+/);
    for (const p of parts.length > 1 ? [w.toLowerCase(), ...parts] : parts) if (p.length > 2 && !dull.has(p)) out.push(stem(p));
  }
  return out;
}

function files(top, shut) {
  const out = [];
  const add = (dir, rel) => {
    let list = [];
    try {
      list = items(dir);
    } catch {}
    for (const it of list) {
      const show = rel ? `${rel}/${it.name}` : it.name;
      if (out.length >= FILES || it.name.startsWith(".") || shut?.(show)) continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) !folded(it.name) && add(full, show);
      else if (it.isFile() && CODE.test(it.name) && !isTest(show) && !/\.min\./.test(it.name)) out.push({ full, show });
    }
  };
  add(top, "");
  return out;
}

const deep = (l) => l.search(/\S/);

// one piece for each function, and a long one is cut where its inner ones start
function pieces(lines) {
  const cuts = (from, to, at) => {
    const some = [];
    let a = from;
    for (let i = from + 1; i < to; i++) {
      const d = deep(lines[i]);
      if (d < 0 || (at === null ? false : d > at) || !(heads.test(lines[i].trim()) || made.test(lines[i].trim()))) continue;
      some.push([a, i]);
      a = i;
    }
    some.push([a, to]);
    return some;
  };
  return cuts(0, lines.length, 0).flatMap(([a, b]) => {
    if (b - a <= BIG) return [[a, b]];
    const next = lines.slice(a + 1, b).map(deep).filter((d) => d > 0);
    const parts = next.length ? cuts(a, b, Math.min(...next)) : [[a, b]];
    return parts.flatMap(([c, d]) => (d - c <= BIG ? [[c, d]] : Array.from({ length: Math.ceil((d - c) / STEP) }, (_, i) => [c + i * STEP, Math.min(d, c + (i + 1) * STEP), c])));
  });
}

// a small model spent ten steps looking for the place to fix, and the words of the job and its test find it more often than not
export async function likely(folder, job, test, tests = [], shut) {
  const top = real(folder);
  const near = new Set(tests.flatMap((t) => [...imports(top, t, grab({ full: path.join(top, t), show: t }, 1e6).toString("utf8")).values()].map((x) => x.file)));
  const want = new Map([...words(test).map((w) => [w, 0.5]), ...words(job).map((w) => [w, 1])]);
  const all = [];
  let left = BYTES;
  for (const [n, f] of files(top, shut).entries()) {
    if (n % 20 === 19) await new Promise((go) => setImmediate(go));
    let text = "";
    try {
      text = grab(f, 1e6).toString("utf8");
    } catch {}
    if ((left -= text.length) < 0) break;
    if (!text || text.includes("\0")) continue;
    const lines = text.split("\n");
    for (const [a, b, c = a] of pieces(lines)) {
      const has = new Map();
      let size = 0;
      for (const w of words(lines.slice(a, b).join("\n"))) {
        size++;
        if (want.has(w)) has.set(w, (has.get(w) || 0) + 1);
      }
      all.push({ show: f.show, from: a + 1, to: b, head: `${c < a ? "in " : ""}${lines[c].trim()}`, has, size });
    }
  }
  const mean = all.reduce((n, x) => n + x.size, 0) / all.length;
  const seen = new Map();
  for (const x of all) for (const w of x.has.keys()) seen.set(w, (seen.get(w) || 0) + 1);
  for (const x of all) {
    x.score = 0;
    for (const [w, n] of x.has) x.score += (want.get(w) * Math.log(1 + (all.length - seen.get(w) + 0.5) / (seen.get(w) + 0.5)) * n * 2.2) / (n + 1.2 * (0.7 + (0.3 * x.size) / mean));
    if (near.has(x.show)) x.score *= 1.4;
    if (side.test(x.show)) x.score /= 2;
  }
  return all.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, PLACES);
}
