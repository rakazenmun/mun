import yaml from "js-yaml";
import { parse } from "../toml.js";
import { js } from "./js.js";

const lineAt = (text, at) => text.slice(0, at).split("\n").length;
const holes = /(?<!\$)\{\{|\{%|<%|<\?/;

export function json(text, loose) {
  let at = 0;
  const fail = (message, spot = at) => {
    throw Object.assign(new Error(message), { at: spot });
  };
  const gap = () => {
    while (true) {
      const m = /[ \t\r\n]*/y;
      m.lastIndex = at;
      at += m.exec(text)[0].length;
      const note = /\/\/[^\n]*|\/\*[\s\S]*?\*\//y;
      note.lastIndex = at;
      const got = note.exec(text);
      if (!got) return;
      if (!loose) fail("JSON can't have comments");
      at += got[0].length;
    }
  };
  const string = () => {
    const m = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y;
    m.lastIndex = at;
    const got = m.exec(text);
    if (!got) fail("this string isn't written right");
    at += got[0].length;
  };
  const list = (end, item) => {
    const start = at++;
    const open = text[start];
    const lost = () => fail(`the ${open} on line ${lineAt(text, start)} is never closed`);
    gap();
    if (text[at] === end) return at++;
    while (true) {
      if (at >= text.length) lost();
      item();
      gap();
      if (text[at] === end) return at++;
      if (at >= text.length) lost();
      if (text[at] !== ",") fail(`a , or ${end} is missing before ${text[at]}`);
      const comma = at++;
      gap();
      if (text[at] !== end) continue;
      if (!loose) fail(`JSON can't have a , right before ${end}`, comma);
      return at++;
    }
  };
  const pair = () => {
    if (text[at] !== '"') fail("a key needs double quotes");
    string();
    gap();
    if (text[at] !== ":") fail("a : is missing after this key");
    at++;
    value();
  };
  const value = () => {
    gap();
    const c = text[at];
    if (c === "{") return list("}", pair);
    if (c === "[") return list("]", value);
    if (c === '"') return string();
    const m = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])/y;
    m.lastIndex = at;
    const got = m.exec(text);
    if (!got) fail(c === undefined ? "a value is missing here" : c === "'" ? "a string needs double quotes" : `${/\w+|./s.exec(text.slice(at))[0].slice(0, 20)} isn't a JSON value`);
    at += got[0].length;
  };
  try {
    at = text.startsWith("\uFEFF") ? 1 : 0;
    value();
    gap();
    if (at < text.length) fail("there's something after the end of the JSON");
    return { errors: [] };
  } catch (err) {
    if (err.at === undefined) throw err;
    return { errors: [{ line: lineAt(text, err.at), text: err.message }] };
  }
}

export function yml(text) {
  try {
    yaml.loadAll(text);
  } catch (err) {
    if (!err.mark || /tag/.test(err.reason) || holes.test(text)) return null;
    return { errors: [{ line: err.mark.line + 1, text: err.reason }] };
  }
  return { errors: [] };
}

export function toml(text) {
  try {
    parse(text);
  } catch (err) {
    if (!err.line || holes.test(text)) return null;
    return { errors: [{ line: err.line, text: "this isn't valid TOML" }] };
  }
  return { errors: [] };
}

// scripts
function* tags(text) {
  const low = text.toLowerCase();
  const head = /<script(?=[\s>])((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^>"']){0,2000})>/iy;
  for (let at = low.indexOf("<script"); at >= 0; at = low.indexOf("<script", at)) {
    head.lastIndex = at;
    const m = head.exec(text);
    const start = at + (m ? m[0].length : 7);
    const end = m ? low.indexOf("</script", start) : start;
    if (end < 0) return;
    if (m) yield { tag: m[1], start, code: text.slice(start, end) };
    at = end;
  }
}

export function page(text) {
  const errors = [];
  for (const { tag, start, code } of tags(text)) {
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] || "";
    if (/\bsrc\s*=/i.test(tag) || (type && !/^(module|text\/babel|text\/jsx|(text|application)\/(java|ecma)script)$/i.test(type))) continue;
    const lang = /\blang\s*=\s*["']?(\w+)/i.exec(tag)?.[1]?.toLowerCase() || "js";
    if (!["js", "jsx", "ts", "tsx"].includes(lang)) continue;
    const from = lineAt(text, start) - 1;
    const got = js(code, `.${lang}`);
    if (!got || (got.errors.length && holes.test(code))) return null;
    for (const e of got.errors) errors.push({ line: e.line + from, text: e.text, ...(e.more && { more: e.more.replace(/line (\d+)/, (_, n) => `line ${Number(n) + from}`) }) });
    if (errors.length) break;
  }
  return { errors };
}
