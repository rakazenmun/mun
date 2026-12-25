const pairs = new Map([[")", "("], ["]", "["], ["}", "{"]]);
const parts = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?/y;
const regex = /^\/(?![/*])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/;

function* marks(text) {
  const holes = [];
  let last = "";
  let line = 1;
  let at = 0;
  const jump = (to) => {
    for (; at < to; at++) if (text[at] === "\n") line++;
  };
  const words = () => {
    let end = at;
    while (end < text.length && text[end] !== "`" && !text.startsWith("${", end)) end += text[end] === "\\" ? 2 : 1;
    jump(Math.min(end, text.length));
    if (text[at] === "$") holes.push(0);
    at += text[at] === "$" ? 2 : 1;
    last = "`";
  };
  while (at < text.length) {
    const c = text[at];
    parts.lastIndex = at;
    const m = (/["'/]/.test(c) && parts.exec(text)) || (c === "/" && (!last || "(,=:[!&|?{};+>".includes(last)) && regex.exec(text.slice(at, at + 200)));
    if (m) {
      jump(at + m[0].length);
      if (!/^\/[/*]/.test(m[0])) last = "a";
    } else if (c === "`" || (c === "}" && holes.at(-1) === 0)) {
      if (c === "}") holes.pop();
      at++;
      words();
    } else {
      if (holes.length && c === "{") holes[holes.length - 1]++;
      if (holes.length && c === "}") holes[holes.length - 1]--;
      if ("()[]{}".includes(c)) yield { c, line };
      if (c.trim()) last = c;
      jump(at + 1);
    }
  }
}

export function unclosed(text, line) {
  const deep = text.split("\n").map((l) => l.length - l.trimStart().length);
  const first = text.split("\n").map((l) => l.trimStart()[0]);
  const open = [];
  let odd = null;
  let stray = null;
  let lost = null;
  let before = 0;
  for (const m of marks(text)) {
    const starts = m.line !== before && first[m.line - 1] === m.c;
    before = m.line;
    if (!pairs.has(m.c)) {
      open.push(m);
      continue;
    }
    const top = open.at(-1);
    if (!top) {
      stray ||= m;
      return stray.line === line ? "" : `the ${stray.c} on line ${stray.line} has nothing to close`;
    }
    if (top.c !== pairs.get(m.c)) {
      lost ||= odd || top;
      while (open.length && open.at(-1).c !== pairs.get(m.c)) open.pop();
    } else if (starts && deep[m.line - 1] < deep[top.line - 1]) odd ||= top;
    else if (m.c === "}" && starts && deep[m.line - 1] > deep[top.line - 1]) stray ||= m;
    open.pop();
  }
  if (open.length) lost ||= odd || open.at(-1);
  return lost ? `the ${lost.c} on line ${lost.line} is never closed` : "";
}
