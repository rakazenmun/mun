import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";
import { inside } from "./langs.js";

const need = createRequire(import.meta.url);
const hl = need("highlight.js/lib/core");

const kinds = {
  key: ["keyword", "literal", "variable.language_", "selector-tag", "name"],
  str: ["string", "regexp", "char.escape_", "link", "code", "addition"],
  num: ["number", "symbol", "bullet"],
  com: ["comment", "quote", "doctag", "deletion"],
  fn: ["title", "title.function_", "title.class_", "title.class_.inherited__", "title.function_.invoke__", "built_in", "type", "attr", "attribute", "property", "section", "meta", "selector-id", "selector-class", "selector-attr", "selector-pseudo", "template-variable"],
};
const kindOf = new Map(Object.entries(kinds).flatMap(([k, all]) => all.map((c) => [`hljs-${c.replaceAll(".", " ")}`, k])));
const chars = { "&amp;": 1, "&lt;": 1, "&gt;": 1, "&quot;": 1, "&#x27;": 1 };

function ready(lang) {
  for (const l of [lang, ...(inside[lang] || [])]) if (!hl.getLanguage(l)) hl.registerLanguage(l, need(`highlight.js/lib/languages/${l}`));
}

export function spots(html) {
  const out = [];
  const open = [];
  let row = [];
  let at = 0;
  const put = (len) => {
    const kind = open.at(-1);
    if (kind && len) row.at(-1) === kind && row.at(-2) === at ? (row[row.length - 2] = at + len) : row.push(at, at + len, kind);
    at += len;
  };
  for (const [m, tag, , char] of html.matchAll(/<(span class="([^"]*)"|\/span)>|(&[#\w]+;)|\n|[^<&\n]+/g)) {
    if (tag === "/span") open.pop();
    else if (tag) {
      const cls = tag.slice(12, -1);
      open.push(cls === "hljs-subst" ? "" : kindOf.get(cls) ?? open.at(-1) ?? "");
    } else if (m === "\n") {
      out.push(row);
      row = [];
      at = 0;
    } else put(char ? chars[char] : m.length);
  }
  out.push(row);
  return out;
}

parentPort?.on("message", ({ id, lang, text }) => {
  let rows = null;
  try {
    ready(lang);
    rows = spots(hl.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {}
  parentPort.postMessage({ id, rows });
});
