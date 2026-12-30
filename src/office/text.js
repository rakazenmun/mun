// markdown to blocks and back, for Word and slides

const pages = /^\s*(?:\\(?:page|new)break|\\newpage|<!--\s*page ?break\s*-->|<div[^>]*page-break[^>]*>(?:\s*<\/div>)?)\s*$/i;
const rule = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const head = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const item = /^(\s*)(?:([-*+•])|(\d{1,4})[.)])\s+(.*)$/;
const line = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const picture = /^\s*!\[([^\]]*)\]\(\s*<?([^)>]+?)>?(?:\s+"[^"]*")?\s*\)\s*$/;
const LONG = 5000;

export const plain = (runs) => runs.map((r) => r.s).join("");

const flags = ["b", "i", "u", "x", "code", "link"];
const like = (a, b) => flags.every((k) => (a[k] || "") === (b[k] || ""));

export function join(runs) {
  const out = [];
  for (const r of runs) {
    if (!r.s) continue;
    const last = out.at(-1);
    if (last && like(last, r)) last.s += r.s;
    else out.push({ ...r });
  }
  return out;
}

const pairs = [["***", { b: 1, i: 1 }], ["**", { b: 1 }], ["__", { b: 1 }], ["~~", { x: 1 }], ["*", { i: 1 }], ["_", { i: 1 }]];
const word = /[\p{L}\p{N}]/u;

export function runs(s, on = {}) {
  if (s.length > LONG) return [{ s, ...on }];
  const out = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ s: text, ...on });
    text = "";
  };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === "\\" && /[\\`*_{}[\]()#+\-.!|~>$<]/.test(s[i + 1] || "")) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ ...on, s: s.slice(i + 1, end), code: 1 });
        i = end + 1;
        continue;
      }
    }
    if (c === "[") {
      const m = /^\[([^[\]]{1,500})\]\((https?:\/\/[^\s)]{1,2000}|mailto:[^\s)]{1,300})\)/.exec(s.slice(i, i + 2600));
      if (m) {
        flush();
        out.push(...runs(m[1], { ...on, link: m[2] }));
        i += m[0].length;
        continue;
      }
    }
    if (c === "<") {
      const m = /^<(?:(br)\s*\/?|(u|b|i|strong|em)>([^<]{1,2000})<\/\2)>/i.exec(s.slice(i, i + 2100));
      if (m) {
        if (m[1]) text += "\n";
        else {
          flush();
          out.push(...runs(m[3], { ...on, [{ strong: "b", em: "i" }[m[2].toLowerCase()] || m[2].toLowerCase()]: 1 }));
        }
        i += m[0].length;
        continue;
      }
    }
    const pair = pairs.find(([p]) => s.startsWith(p, i));
    if (pair && !/\s/.test(s[i + pair[0].length] || " ") && !(pair[0].includes("_") && word.test(s[i - 1] || ""))) {
      const [p, set] = pair;
      let end = s.indexOf(p, i + p.length);
      while (end > 0 && (/\s/.test(s[end - 1]) || s[end - 1] === "\\" || (p.includes("_") && word.test(s[end + p.length] || "")))) end = s.indexOf(p, end + 1);
      if (p === "**" && end > 0 && s[end + 2] === "*") end++;
      if (end > i + p.length) {
        flush();
        out.push(...runs(s.slice(i + p.length, end), { ...on, ...set }));
        i = end + p.length;
        continue;
      }
      text += p;
      i += p.length;
      continue;
    }
    text += c;
    i++;
  }
  flush();
  return join(out);
}

export function cells(row) {
  const out = [""];
  let tick = false;
  const s = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") out[out.length - 1] += (i++, "|");
    else if (s[i] === "|" && !tick) out.push("");
    else {
      if (s[i] === "`") tick = !tick;
      out[out.length - 1] += s[i];
    }
  }
  return out.map((c) => c.trim());
}

export const isTable = (lines, i) => lines[i].includes("|") && (lines[i + 1] || "").includes("-") && line.test(lines[i + 1]);

export function table(lines, i) {
  const align = cells(lines[i + 1]).map((c) => (/^:.*:$/.test(c) ? "center" : c.endsWith(":") ? "right" : ""));
  const rows = [cells(lines[i])];
  let end = i + 2;
  while (end < lines.length && lines[end].includes("|") && lines[end].trim()) rows.push(cells(lines[end++]));
  return { rows, align, end };
}

export function blocks(text) {
  const out = [];
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    let m;
    if (!l.trim()) i++;
    else if ((m = /^\s*(```+|~~~+)/.exec(l))) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]);
      i++;
      out.push({ t: "code", text: code.join("\n") });
    } else if (pages.test(l)) {
      out.push({ t: "page" });
      i++;
    } else if ((m = head.exec(l))) {
      out.push({ t: "h", n: m[1].length, runs: runs(m[2]) });
      i++;
    } else if (rule.test(l)) {
      out.push({ t: "hr" });
      i++;
    } else if (/^\s*>/.test(l)) {
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push({ t: "quote", runs: runs(q.join("\n").trim()) });
    } else if (isTable(lines, i)) {
      const { rows, align, end } = table(lines, i);
      const wide = Math.max(...rows.map((r) => r.length));
      out.push({ t: "table", align, rows: rows.map((r) => Array.from({ length: wide }, (_, k) => runs(r[k] || ""))) });
      i = end;
    } else if ((m = picture.exec(l))) {
      out.push({ t: "img", alt: m[1], src: m[2].trim() });
      i++;
    } else if ((m = item.exec(l))) {
      const deep = [];
      for (; i < lines.length && lines[i].trim(); i++) {
        m = item.exec(lines[i]);
        if (!m) {
          if (!/^\s/.test(lines[i])) break;
          out.at(-1).runs = join([...out.at(-1).runs, { s: " " }, ...runs(lines[i].trim())]);
          continue;
        }
        const pad = m[1].replace(/\t/g, "    ").length;
        while (deep.length && deep.at(-1) > pad) deep.pop();
        if (deep.at(-1) !== pad) deep.push(pad);
        const box = /^\[([ xX])\]\s+/.exec(m[4]);
        out.push({ t: "li", n: Math.min(deep.length - 1, 4), num: m[3] ? Number(m[3]) || 1 : 0, runs: runs(box ? `${box[1] === " " ? "☐" : "☑"} ${m[4].slice(box[0].length)}` : m[4]) });
      }
    } else {
      const p = [];
      const ends = (at) => !lines[at].trim() || head.test(lines[at]) || item.test(lines[at]) || /^\s*(>|```|~~~)/.test(lines[at]) || rule.test(lines[at]) || pages.test(lines[at]) || picture.test(lines[at]) || isTable(lines, at);
      do p.push(lines[i++].replace(/\\$|\s+$/, ""));
      while (i < lines.length && !ends(i));
      out.push({ t: "p", runs: runs(p.join("\n")) });
    }
  }
  return out;
}

// back to markdown
const guard = (s) => s.replace(/\\(?=[\\`*_{}[\]()#+\-.!|~>$<])|`|\||~~|\[(?=[^[\]]*\]\()|\*(?=\S)|(?<=\S)\*|(?<![\p{L}\p{N}])_(?=\S)|(?<=\S)_(?![\p{L}\p{N}])/gu, (c) => (c === "~~" ? "\\~\\~" : `\\${c}`));

export function said(list, inCell) {
  return join(list).map((r) => {
    const s = inCell ? r.s.replace(/\n/g, "<br>") : r.s;
    if (r.code) return `\`${s}\``;
    const [, a, mid, b] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    if (!mid) return s;
    let t = guard(mid).replace(/\\?<br>/g, "<br>");
    if (r.u && !r.link) t = `<u>${t}</u>`;
    if (r.x) t = `~~${t}~~`;
    if (r.i) t = `*${t}*`;
    if (r.b) t = `**${t}**`;
    if (r.link) t = `[${t}](${r.link})`;
    return a + t + b;
  }).join("");
}

// a paragraph that starts like a list or a heading would turn into one when it's read back
const shy = (s) => s.replace(/^(\s*)(#{1,6}\s|[-+•]\s|>|\d+[.)]\s|---)/gm, (m, a, b) => a + (/^\d/.test(b) ? b.replace(/([.)])/, "\\$1") : `\\${b}`));

// spots gets where each paragraph and cell ended up
export function mark(list, spots) {
  let out = "";
  let last;
  const put = (s, node, pre = "") => {
    spots?.push({ from: out.length + pre.length, to: out.length + pre.length + s.length, node, pre });
    out += pre + s;
  };
  for (const b of list) {
    const tight = last?.t === "li" && b.t === "li" && (b.n > 0 || last.n > 0 || !b.num === !last.num);
    if (last) out += tight ? "\n" : "\n\n";
    if (b.t === "h") put(said(b.runs).replace(/\n/g, " "), b, `${"#".repeat(b.n)} `);
    else if (b.t === "li") put(said(b.runs, true), b, `${"  ".repeat(b.n)}${b.num ? `${b.num}.` : "-"} `);
    else if (b.t === "quote") put(said(b.runs).replace(/\n/g, "\n> "), b, "> ");
    else if (b.t === "code") put(b.text, b, "```\n"), (out += "\n```");
    else if (b.t === "hr") out += "---";
    else if (b.t === "page") out += "\\pagebreak";
    else if (b.t === "img") out += `![${(b.alt || "").replace(/[[\]\n]/g, " ")}](${b.src || "picture"})`;
    else if (b.t === "table") {
      b.rows.forEach((r, n) => {
        if (n) out += "\n";
        r.forEach((c, i) => put(said(c, true), { t: "cell", runs: c, b, r: n, c: i }, i ? " | " : "| "));
        out += " |";
        if (!n) out += `\n|${r.map((_, i) => ({ center: ":-:", right: "--:" }[b.align?.[i]] || "---")).join("|")}|`;
      });
    } else put(shy(said(b.runs)), b);
    last = b;
  }
  return out;
}
