import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { resolve, grab, real, folded } from "./tools.js";
import { clean } from "./bus.js";
import { line, named } from "./trigger.js";
import { showOf } from "./roots.js";

const LIMIT = Number(process.env.MUN_CHECK_LIMIT) || 2000;
const REST = 60000;
const LONG = 400000;
const FILES = 5000;
const AGAIN = 3;
const kinds = /\.(?:[mc]?[jt]s|[jt]sx|jsonc?|code-workspace|py|ya?ml|toml|html?|vue|svelte)$/;
const builders = /^(?:vite|webpack|rollup|rolldown|esbuild|parcel|next|nuxt|astro|tsx|ts-node|tsup|bun|@babel\/.+|@sveltejs\/kit|react-scripts|@angular\/cli|gatsby|snowpack|jest|vitest|electron-vite|@rspack\/.+|browserify)$/;
const magic = /^(?:nuxt|unplugin-auto-import|@nuxt\/.+|wxt|plasmo)$/;
const ends = ["", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".json", ".vue", ".svelte", ".css", "/index.js", "/index.ts", "/index.tsx", "/index.jsx", "/index.mjs", "/index.cjs", "/index.d.ts"];

const broken = new Map();
const slow = new Set();
const jobs = new Map();
let worker = null;
let rest = null;
let count = 0;
let up = false;

// files
function place(folder, shut) {
  const top = real(folder);
  const text = (rel) => {
    try {
      const spot = resolve(top, rel);
      const show = spot.show.split(path.sep).join("/");
      const stat = fs.lstatSync(spot.full, { throwIfNoEntry: false });
      if (!spot.inside || spot.git || shut?.(show) || !stat?.isFile()) return null;
      return stat.size > LONG ? "" : grab(spot).toString("utf8");
    } catch {
      return null;
    }
  };
  const dir = (rel) => {
    try {
      const spot = resolve(top, rel);
      return spot.inside && fs.statSync(spot.full).isDirectory();
    } catch {
      return false;
    }
  };
  const items = (rel) => {
    try {
      const spot = resolve(top, rel);
      return new Set(spot.inside ? fs.readdirSync(spot.full) : []);
    } catch {
      return new Set();
    }
  };
  let all;
  const list = () => {
    if (all) return all;
    all = [];
    const dirs = [""];
    for (let n = 0; dirs.length && n < FILES; ) {
      const at = dirs.shift();
      let items = [];
      try {
        items = fs.readdirSync(path.join(top, at), { withFileTypes: true });
      } catch {}
      for (const it of items) {
        n++;
        const rel = at ? `${at}/${it.name}` : it.name;
        if (it.isDirectory() && !folded(it.name)) dirs.push(rel);
        else if (it.isFile() && !shut?.(rel)) all.push(rel);
      }
    }
    if (dirs.length) all.cut = true;
    return all;
  };
  return { text, dir, items, list };
}

const above = (file) => {
  const out = [];
  for (let at = path.posix.dirname(file); ; at = path.posix.dirname(at)) {
    out.push(at === "." ? "" : `${at}/`);
    if (at === "." || at === "/" || at.startsWith("..")) return out;
  }
};

function pack(at, file) {
  for (const dir of above(file)) {
    const text = at.text(`${dir}package.json`);
    if (!text) continue;
    try {
      const data = JSON.parse(text);
      return { ...data, deps: Object.keys({ ...data.dependencies, ...data.devDependencies }) };
    } catch {
      return null;
    }
  }
  return { deps: [] };
}

const route = (file, to) => path.posix.relative(path.posix.dirname(file), to).replace(/^(?!\.)/, "./");
const stem = (p) => path.posix.basename(p).replace(/(\.d)?\.\w+$/, "");

function near(at, file, want, fits) {
  const found = at.list().filter((f) => f !== file && fits.test(f) && stem(f) === stem(want));
  return found.length === 1 && !at.list().cut ? found[0] : "";
}

const lookers = {
  script(at, { from, file, esm }) {
    const want = path.posix.normalize(path.posix.join(path.posix.dirname(file), from));
    if (want.startsWith("..")) return null;
    const swap = want.replace(/\.([mc]?)js(x?)$/, ".$1ts$2");
    const tries = [...ends.map((e) => want + e), ...(swap === want ? [] : [swap, swap.replace(/\.ts$/, ".tsx"), swap.replace(/\.([mc]?)ts$/, ".d.$1ts")])];
    const hit = tries.find((f) => at.text(f) !== null);
    if (!hit) {
      const other = at.dir(want) ? "" : near(at, file, want, /\.(?:[mc]?[jt]s|[jt]sx|json|vue|svelte)$/);
      return other ? { near: named(route(file, other)) } : null;
    }
    if (esm && hit !== want && hit.startsWith(want) && /\.[mc]?js$/.test(hit)) {
      const p = pack(at, file);
      if (p && (file.endsWith(".mjs") || p.type === "module") && !p.deps.some((d) => builders.test(d))) return { full: from.replace(/\/$/, "") + hit.slice(want.replace(/\/$/, "").length) };
    }
    return { file: hit, text: at.text(hit) };
  },
  python(at, { from, file, names }) {
    const dots = /^\.*/.exec(from)[0].length;
    const rest = from.slice(dots).split(".").filter(Boolean);
    const here = above(file);
    const spots = dots ? [here[dots - 1]].filter((x) => x !== undefined) : [...new Set([here[0], "", "src/"])];
    for (const dir of spots) {
      const base = dir + rest.join("/");
      const inside = base.replace(/\/$/, "");
      const there = at.items(inside || ".");
      const parts = names.filter((n) => there.has(`${n}.py`) || there.has(n));
      for (const f of [`${base}.py`, `${inside && `${inside}/`}__init__.py`]) {
        const text = rest.length || f.endsWith("__init__.py") ? at.text(f) : null;
        if (text !== null) return { file: f, text, parts };
      }
      if (inside && at.dir(inside)) return null;
    }
    if (!dots && !spots.some((dir) => at.dir(dir + rest[0]))) return null;
    const other = rest.length ? near(at, file, rest.at(-1), /\.py$/) : "";
    return other ? { near: named(other) } : null;
  },
  module(at, { file }) {
    return file.endsWith(".mjs") || (/\.js$/.test(file) && pack(at, file)?.type === "module");
  },
  homes(at, { file, names }) {
    const py = file.endsWith(".py");
    const found = Object.fromEntries(names.map((n) => [n, new Set()]));
    const files = at.list().filter((f) => f !== file && (py ? /\.py$/ : /(?<!\.d)\.(?:[mc]?[jt]s|[jt]sx)$/).test(f));
    const end = Date.now() + 100;
    for (const f of files) {
      if (Date.now() > end) return {};
      const text = at.text(f) || "";
      for (const n of names) {
        if (!text.includes(n)) continue;
        const word = `${n.replace(/\$/g, "\\$")}(?![\\w$])`;
        if (new RegExp(py ? `^(?:(?:async\\s+)?def|class)\\s+${word}|^${word}\\s*=` : `^export\\s+(?:async\\s+)?(?:function\\*?|class|const|let|var|enum)\\s+${word}`, "m").test(text)) found[n].add(f);
      }
    }
    return Object.fromEntries(names.filter((n) => found[n].size === 1).map((n) => [n, named(py ? [...found[n]][0] : route(file, [...found[n]][0]))]));
  },
  flow(at, { file }) {
    return above(file).some((dir) => at.text(`${dir}.flowconfig`) !== null) || pack(at, file)?.deps.some((d) => /^(?:flow-bin|react-native|@babel\/preset-flow)$/.test(d));
  },
  names(at, { file, names }) {
    const p = pack(at, file);
    if (!p || p.deps.some((d) => magic.test(d))) return names;
    const dirs = above(file);
    const pages = at.list().filter((f) => /\.html?$/.test(f) && dirs.includes(f.includes("/") ? `${path.posix.dirname(f)}/` : ""));
    const hints = at.list().filter((f) => /\.d\.[mc]?ts$|(?:^|\/)(?:\.eslintrc[^/]*|eslint\.config\.\w+|[^/]*(?:globals?|setup)[^/]*\.\w+)$/i.test(f)).slice(0, 40);
    const end = Date.now() + 200;
    for (const f of pages) {
      const tags = (at.text(f) || "").match(/<script\b[^<>]*/gi) || [];
      if (Date.now() > end || tags.some((t) => /\bsrc\s*=/i.test(t) && !/type\s*=\s*["']?module/i.test(t))) return names;
    }
    const known = new Set();
    for (const f of hints) {
      if (Date.now() > end) return names;
      for (const w of (at.text(f) || "").match(/[\p{ID_Continue}$]+/gu) || []) known.add(w);
    }
    return names.filter((n) => known.has(n));
  },
};

// worker
function end() {
  worker?.terminate();
  worker = null;
  up = false;
  for (const j of jobs.values()) j.done(null);
  jobs.clear();
}

function open() {
  if (worker) return worker;
  const mine = (worker = new Worker(new URL("./slips/worker.js", import.meta.url), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 256 } }));
  mine.on("message", (m) => {
    const j = jobs.get(m.id);
    if (!j) return;
    if (!m.ask) return j.done(m.done);
    let got = null;
    try {
      if (!path.isAbsolute(m.ask.file)) got = lookers[m.ask.how](j.at, m.ask);
    } catch {}
    mine.postMessage({ answer: m.n, got });
  });
  mine.on("online", () => mine === worker && (up = true));
  mine.on("error", () => mine === worker && end());
  return mine;
}

function send(job, at) {
  clearTimeout(rest);
  const id = ++count;
  return new Promise((go) => {
    const late = setTimeout(() => {
      if (up && jobs.keys().next().value === id) slow.add(job.full);
      end();
    }, LIMIT);
    const done = (got) => {
      clearTimeout(late);
      jobs.delete(id);
      if (!jobs.size && worker) {
        worker.unref();
        rest = setTimeout(() => !jobs.size && end(), REST).unref();
      }
      go(got);
    };
    jobs.set(id, { at, done });
    open().ref();
    worker.postMessage({ id, job });
  });
}

// check
export const wrong = (agent, full) => broken.has(`${agent.id} ${full}`);

const said = (e) => `Line ${e.line}: ${line(e.text)}.${e.more ? ` It looks like ${e.more}.` : ""}${e.code ? `\n${e.line}: ${e.code}` : ""}`;

export async function tell(agent, edits, results, shut) {
  const files = new Map();
  for (const e of edits) files.set(e.full, { ...e, was: files.has(e.full) ? files.get(e.full).was : e.was });
  for (const e of files.values()) {
    const file = (e.rel || e.show).split(path.sep).join("/");
    if (e.was === undefined || e.was === e.now || slow.has(e.full) || !kinds.test(file)) continue;
    const id = `${agent.id} ${e.full}`;
    const mine = broken.get(id);
    const got = await send({ full: e.full, file, was: e.was, now: e.now, good: mine?.good, mine: !!mine }, place(e.repo?.name ? e.repo.folder : agent.folder, e.repo?.name && shut ? (p) => shut(showOf(e.repo, p)) : shut));
    if (!got) continue;
    if (!got.list.length) {
      if (got.state === "ok") broken.delete(id);
      continue;
    }
    const now = mine || { good: got.clean === false ? undefined : e.was, times: 0 };
    const same = got.state === "ok" && got.list.map((x) => x.text).join();
    now.times = same && same === now.same ? now.times + 1 : 1;
    now.same = same;
    broken.set(id, now);
    if (broken.size > 200) broken.delete(broken.keys().next().value);
    if (now.times > AGAIN) continue;
    const n = `${got.all} error${got.all === 1 ? "" : "s"}`;
    const text = `\n${named(e.show.split(path.sep).join("/"))} ${now.times > 1 ? "still has" : "has"} ${n}${now.times > 1 ? "" : " now"}${got.all > got.list.length ? `, and these are the first ${got.list.length}` : ""}:\n${got.list.map(said).join("\n")}`;
    results.find((x) => x.id === e.id).output += text;
    e.tool.output += clean(text);
    e.tool.note += ` · ${n}`;
    e.tool.slip = true;
  }
  return edits.filter((e) => e.tool.slip).map((e) => e.tool);
}
