const plain = /[\w@%+=:,./^~!-]/;
const quiet = /^(?:2>&1|[12]?>[ \t]?\/dev\/null)(?=$|[\s;|&])/;
const ops = /^(?:&&|\|\||;|\|)(?![&|;])/;

export const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
export const quoteWin = (s) => `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&")}"`;

// null when a shell could read any part of it another way
export function split(line) {
  const all = [{ words: [], quiet: [], op: "" }];
  const s = line.trim();
  let i = 0;
  while (i < s.length) {
    if (/[ \t]/.test(s[i])) {
      i++;
      continue;
    }
    const now = all.at(-1);
    const rest = s.slice(i);
    const hush = quiet.exec(rest)?.[0];
    const op = !hush && ops.exec(rest)?.[0];
    if (hush || op) {
      if (!now.words.length) return null;
      if (hush) now.quiet.push(hush.replace(/[ \t]/, ""));
      else {
        now.op = op;
        all.push({ words: [], quiet: [], op: "" });
      }
      i += (hush || op).length;
      continue;
    }
    if (now.quiet.length || /[~;|&]/.test(s[i])) return null;
    let word = "";
    while (i < s.length && !/[ \t;|&]/.test(s[i])) {
      const c = s[i];
      if (c === "'") {
        const end = s.indexOf("'", i + 1);
        if (end < 0) return null;
        word += s.slice(i + 1, end);
        i = end + 1;
      } else if (c === '"') {
        for (i++; s[i] !== '"'; i++) {
          if (i >= s.length || /[$`]/.test(s[i])) return null;
          if (s[i] === "\\" && /["\\$`\n]/.test(s[i + 1])) i++;
          word += s[i];
        }
        i++;
      } else if (c === "\\") {
        if (!/[^\w\s]/.test(s[i + 1] || "")) return null;
        word += s[i + 1];
        i += 2;
      } else if (plain.test(c) && !(c === "~" && /[:=]$/.test(word))) {
        word += c;
        i++;
      } else return null;
    }
    now.words.push(word);
  }
  return all.at(-1).words.length && all.every((c) => c.words.every((w) => !/[\0-\x08\x0a-\x1f\x7f]/.test(w))) ? all : null;
}

export function splitWin(line) {
  const s = line.trim();
  if (!s || /[%^&|<>()!\0-\x08\x0a-\x1f\x7f]|\\"/.test(s)) return null;
  const words = [];
  for (const [w] of s.matchAll(/(?:"[^"]*"|[^\s"])+/g)) words.push(w.replaceAll('"', ""));
  return (s.match(/"/g) || []).length % 2 ? null : [{ words, quiet: [], op: "" }];
}
