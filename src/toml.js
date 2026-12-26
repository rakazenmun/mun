const DEEP = 60;
const signs = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" };
const unescape = (s) => s.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|([\s\S]))/g, (_, a, b, c, one) => (one ? signs[one] ?? bad() : String.fromCodePoint(parseInt(a || b || c, 16))));
const table = () => Object.create(null);
const isTable = (x) => x && typeof x === "object" && !Array.isArray(x);

function bad() {
  throw new Error("Bad TOML");
}

export function parse(text) {
  let at = 0;
  const take = (re) => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m) at = re.lastIndex;
    return m;
  };
  const gap = () => take(/[ \t]*/y);
  const blank = () => take(/(?:[ \t\r\n]+|#[^\n]*)*/y);
  const need = (re) => take(re) || bad();

  function key() {
    const path = [];
    do {
      gap();
      const m = need(/([A-Za-z0-9_-]+)|"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)'/y);
      path.push(m[1] ?? (m[2] === undefined ? m[3] : unescape(m[2])));
      gap();
    } while (take(/\./y));
    return path;
  }

  function put(into, path, val) {
    for (const k of path.slice(0, -1)) {
      into[k] ??= table();
      into = Array.isArray(into[k]) ? into[k].at(-1) : into[k];
      if (!isTable(into)) bad();
    }
    if (path.at(-1) in into) bad();
    into[path.at(-1)] = val;
  }

  function open(into, path, many) {
    path.forEach((k, i) => {
      const end = i === path.length - 1;
      if (end && many) (into[k] ??= []).push(table());
      else into[k] ??= table();
      into = Array.isArray(into[k]) ? into[k].at(-1) : into[k];
      if (!isTable(into)) bad();
    });
    return into;
  }

  function value(deep) {
    if (deep > DEEP) bad();
    let m;
    if ((m = take(/"""\r?\n?((?:[^"\\]|\\[\s\S]|"(?!""))*"{0,2})"""/y))) return unescape(m[1].replace(/\\[ \t]*\r?\n\s*/g, ""));
    if ((m = take(/'''\r?\n?((?:[^']|'(?!''))*'{0,2})'''/y))) return m[1];
    if ((m = take(/"((?:[^"\\\n]|\\.)*)"/y))) return unescape(m[1]);
    if ((m = take(/'([^'\n]*)'/y))) return m[1];
    if (take(/\[/y)) {
      const list = [];
      for (blank(); !take(/\]/y); blank()) {
        list.push(value(deep + 1));
        blank();
        if (!take(/,/y) && text[at] !== "]") bad();
      }
      return list;
    }
    if (take(/\{/y)) {
      const into = table();
      for (blank(); !take(/\}/y); blank()) {
        const path = key();
        need(/=/y);
        gap();
        put(into, path, value(deep + 1));
        blank();
        if (!take(/,/y) && text[at] !== "}") bad();
      }
      return into;
    }
    const word = need(/\d{4}-\d\d-\d\d(?:[Tt ][\d:.]+)?(?:[Zz]|[+-]\d\d:\d\d)?|[\w.:+-]+/y)[0];
    if (word === "true" || word === "false") return word === "true";
    const n = Number(word.replace(/(?<=\w)_(?=\w)/g, ""));
    return Number.isNaN(n) ? word : n;
  }

  const root = table();
  let here = root;
  try {
    for (blank(); at < text.length; blank()) {
      const head = take(/\[\[?/y);
      if (head) {
        const path = key();
        need(head[0].length === 2 ? /\]\]/y : /\]/y);
        here = open(root, path, head[0].length === 2);
      } else {
        const path = key();
        need(/=/y);
        gap();
        put(here, path, value(0));
      }
      gap();
      need(/#[^\n]*|\r?\n|$/y);
    }
  } catch {
    throw Object.assign(new Error("Bad TOML"), { line: text.slice(0, at).split("\n").length });
  }
  return root;
}
