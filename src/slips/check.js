import path from "node:path";
import { isBuiltin } from "node:module";
import { js, isTs } from "./js.js";
import { python } from "./py.js";
import { json, yml, toml, page } from "./data.js";

const MOST = 5;
const LONG = 400000;
const relaxed = /(?:^|\/)(?:[tj]sconfig[^/]*|\.(?:eslint|babel|swc|jshint|markdownlint)rc[^/]*|devcontainer|deno|biome|turbo|nx|wrangler|language-configuration)\.json$|\.jsonc$|\.code-workspace$|\/\.(?:vscode|zed|devcontainer)\/|^\.(?:vscode|zed|devcontainer)\//;
const word = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u;
const scripts = /^\.(?:[mc]?[jt]s|[jt]sx)$/;
const readers = {
  ".json": (text, file) => json(text, relaxed.test(file)),
  ".py": python,
  ".yml": yml,
  ".yaml": yml,
  ".toml": toml,
  ".html": page,
  ".htm": page,
  ".vue": page,
  ".svelte": page,
};
readers[".jsonc"] = readers[".code-workspace"] = readers[".json"];

function read(text, file) {
  if (text.length > LONG || text.includes("\0")) return null;
  const ext = path.extname(file);
  return scripts.test(ext) ? js(text, ext, /\.d\.[mc]?ts$/.test(file)) : readers[ext](text, file);
}

const each = (got) => new Set(got.imports.flatMap((i) => [i.from, ...i.names.map((n) => `${i.from} ${n.name}`)]));

async function scriptImports(now, old, file, look) {
  const had = old ? each(old) : new Set();
  const out = [];
  for (const i of now.imports) {
    const names = i.names.filter((n) => !had.has(`${i.from} ${n.name}`));
    if (had.has(i.from) && !names.length) continue;
    if (i.from.startsWith("node:") && !isBuiltin(i.from)) out.push({ line: i.line, text: `Node has no ${i.from}` });
    if (!/^\.\.?\//.test(i.from) || /[?#!]/.test(i.from)) continue;
    const got = await look({ how: "script", from: i.from, file, esm: i.how === "import" && !isTs(path.extname(file)) });
    if (got?.near) out.push({ line: i.line, text: `there's no ${i.from}, but there is ${got.near}` });
    if (got?.full) out.push({ line: i.line, text: `${i.from} needs its whole file name here, like ${got.full}` });
    if (!got?.text || !names.length || !scripts.test(path.extname(got.file))) continue;
    const there = read(got.text, got.file);
    if (!there?.exports || (i.how === "import" && !there.esm)) continue;
    for (const n of names) {
      if (there.exports.has(n.name)) continue;
      const list = [...there.exports].filter((x) => x !== "default" && word.test(x));
      out.push({ line: n.line, text: n.name === "default" ? `${i.from} has no default export${list.length ? `. It exports ${some(list)}` : ""}` : `${i.from} doesn't export ${n.name}${list.length ? `. It exports ${some(list)}` : ""}` });
    }
  }
  return out;
}

const some = (list) => (list.length > 8 ? `${list.slice(0, 8).join(", ")} and ${list.length - 8} more` : list.join(", "));

async function pyImports(now, old, file, look) {
  const had = new Set(old?.froms.flatMap((f) => [f.from, ...f.names.map((n) => `${f.from} ${n.name}`)]));
  const out = [];
  for (const f of now.froms) {
    const names = f.names.filter((n) => !had.has(`${f.from} ${n.name}`));
    if (!names.length) continue;
    const got = await look({ how: "python", from: f.from, file, names: names.map((n) => n.name) });
    if (got?.near) out.push({ line: f.line, text: `there's no ${f.from} here, but there is ${got.near}` });
    if (!got?.text) continue;
    const there = read(got.text, got.file);
    if (!there?.bound || !there.sure || there.bound.has("__getattr__")) continue;
    for (const n of names) if (!there.bound.has(n.name) && !got.parts.includes(n.name)) out.push({ line: n.line, text: `${got.file} has no ${n.name}` });
  }
  return out;
}

async function missing(now, old, file, look) {
  const fresh = (map, had) => [...(map || [])].filter(([n]) => !had?.has(n));
  const names = fresh(now.names, old?.names);
  const gone = names.filter(([n]) => old?.declared?.has(n) || old?.bound?.has(n));
  const rest = names.filter((x) => !gone.includes(x));
  const py = file.endsWith(".py");
  const known = !py && rest.length ? await look({ how: "names", file, names: rest.map(([n]) => n) }) : [];
  const lost = [...gone, ...rest.filter(([n]) => !known.includes(n))];
  const homes = lost.length ? await look({ how: "homes", file, names: lost.slice(0, MOST).map(([n]) => n) }) : {};
  const out = lost.map(([n, line]) => ({ line, text: `${n} isn't defined or imported in this file${homes?.[n] ? `. ${homes[n]} has it` : ""}` }));
  const old2 = fresh(now.old, old?.old);
  if (old2.length && (await look({ how: "module", file }))) out.push(...old2.map(([n, line]) => ({ line, text: `${n} doesn't exist here, because this file is an ES module` })));
  return out;
}

export async function check({ file, was, now, good, mine }, look) {
  const got = read(now, file);
  if (!got) return { state: "unsure", list: [] };
  const lines = now.split("\n");
  const show = (list) => ({ all: list.length, list: list.sort((a, b) => a.line - b.line).slice(0, MOST).map((e) => ({ ...e, code: lines[e.line - 1]?.trim() ? lines[e.line - 1].trimEnd().slice(0, 160) : "" })) });
  const old = was === null ? null : read(was, file);
  if (was !== null && !old) return { state: "unsure", list: [] };
  if (got.errors.length) {
    if (got.flow && (await look({ how: "flow", file }))) return { state: "unsure", list: [] };
    const code = was?.split("\n");
    const had = new Set(mine ? [] : old?.errors.map((e) => `${e.text} ${code[e.line - 1]}`));
    return { state: "bad", clean: !old?.errors.length, ...show(got.errors.filter((e) => !had.has(`${e.text} ${lines[e.line - 1]}`))) };
  }
  const base = good === undefined ? old : good === null ? null : read(good, file);
  if (base?.errors.length) return { state: "ok", list: [] };
  const list = got.imports ? await scriptImports(got, base, file, look) : got.froms ? await pyImports(got, base, file, look) : [];
  return { state: "ok", ...show([...list, ...(got.names ? await missing(got, base, file, look) : [])]) };
}
