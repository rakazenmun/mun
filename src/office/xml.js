const MOST = 3e7;

export const esc = (s) => String(s ?? "").replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const marks = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
export const decode = (s) => (s.includes("&") ? s.replace(/&(?:(lt|gt|quot|apos|amp)|#(x?)([\da-f]+));/gi, (m, name, x, n) => {
  if (name) return marks[name] ?? m;
  const code = parseInt(n, x ? 16 : 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
}) : s);

const bad = () => new Error("This file is damaged.");

function past(text, what, from) {
  const i = text.indexOf(what, from);
  if (i < 0) throw bad();
  return i + what.length;
}

function close(text, from) {
  for (let i = from, q = ""; i < text.length; i++) {
    const c = text[i];
    if (q) q = c === q ? "" : q;
    else if (c === '"' || c === "'") q = c;
    else if (c === ">") return i;
  }
  throw bad();
}

// names lose their prefix, and at and to say where the inside of an element sits in the text so an edit can go right there
export function parse(text) {
  if (text.length > MOST) throw new Error("This file is too big for mun to show.");
  const top = { name: "", raw: "", kids: [], text: "" };
  const open = [top];
  let from = 0;
  for (let i; (i = text.indexOf("<", from)) >= 0; ) {
    const el = open.at(-1);
    if (i > from) el.text += decode(text.slice(from, i));
    const c = text[i + 1];
    if (c === "?") from = past(text, "?>", i);
    else if (c === "!") {
      if (text.startsWith("<!--", i)) from = past(text, "-->", i + 4);
      else if (text.startsWith("<![CDATA[", i)) {
        from = past(text, "]]>", i);
        el.text += text.slice(i + 9, from - 3);
      } else throw bad();
    } else if (c === "/") {
      from = past(text, ">", i);
      if (open.length > 1) Object.assign(open.pop(), { to: i, end: from });
    } else {
      const end = close(text, i + 1);
      const shut = text[end - 1] === "/";
      const inner = text.slice(i + 1, shut ? end - 1 : end);
      const name = /^[^\s]*/.exec(inner)[0];
      from = end + 1;
      const kid = { name: name.slice(name.indexOf(":") + 1), raw: inner.slice(name.length), kids: [], text: "", start: i, at: from, to: from, end: from, shut };
      el.kids.push(kid);
      if (!shut) open.push(kid);
      if (open.length > 400) throw bad();
    }
  }
  return top;
}

// a name with : in front needs a prefix, since a slide has an id and an r:id
export function attr(el, name) {
  if (!el?.raw) return undefined;
  el.attrs ||= Object.fromEntries([...el.raw.matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decode(m[2] ?? m[3])]));
  return el.attrs[name] ?? el.attrs[Object.keys(el.attrs).find((k) => (name[0] === ":" ? k.slice(k.indexOf(":")) : k.replace(/^.*:/, "")) === name)];
}

export const kid = (el, ...names) => names.reduce((at, n) => at?.kids.find((k) => k.name === n), el);
export const kids = (el, name) => (el ? el.kids.filter((k) => k.name === name) : []);

export function* all(el, name) {
  for (const k of el?.kids || []) {
    if (k.name === name) yield k;
    yield* all(k, name);
  }
}

export const has = (el, name) => {
  const k = kid(el, name);
  return !!k && !/^(0|false|none|off)$/.test(attr(k, "val") ?? "");
};
