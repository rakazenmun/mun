const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const file = /(^|[\s(])((?:~|\.{1,2})?\/[\w.\/-]*[\w\/]|[\w-]+(?:\/[\w.-]+)*\.(?:c|cc|cpp|h|hpp|py|js|mjs|ts|tsx|jsx|json|md|txt|sh|go|rs|java|rb|html|css|yml|yaml|toml|csv|log|sql|swift|kt|zip|tar|gz|tgz|7z|rar|png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|pptx?|mp[34]|wav))(?=[\s),.;:!?]|$)/g;
const shades = 6;

export function shade(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `c${h % shades}`;
}

const common = new Set("the yes and but you she they this that then now here there our all one two not any new".split(" "));

const short = (name) => name.length <= 2 || common.has(name.toLowerCase());

const letter = "[\\p{L}\\p{M}\\p{N}_]";
const whole = (names, flags) => new RegExp(`(?<!${letter})(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?!${letter})`, `u${flags}`);

export function called(name, before, after, exact = true) {
  if (!short(name)) return true;
  if (/@$/.test(before)) return true;
  if (/(^|[.!?]\s+)$/.test(before) && /^[,:]/.test(after)) return true;
  if (/,\s*$/.test(before) && /^\s*([.!?]|$)/.test(after)) return true;
  return exact && /\b(ask|tell|thanks|thank you|hey|hi|hello|ping|cc)\s+([\p{L}\p{M}\p{N}_]+(,\s*|\s+and\s+))*$/iu.test(before.slice(-80));
}

export function calls(text, name) {
  return [...text.matchAll(whole([name], "gi"))].some((m) => called(name, text.slice(0, m.index), text.slice(m.index + m[0].length), m[0] === name));
}

export function mentionAt(text, caret) {
  const m = text.slice(0, caret).match(/(^|[\s(])@([\p{L}\p{M}\p{N}_.-]*)$/u);
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

export function fileAt(text, caret) {
  const m = text.slice(0, caret).match(/(^|[\s(])@([^\s@]*)$/u);
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

export function putFile(text, start, caret, file) {
  const after = text.slice(caret).replace(/^\S+/, "");
  const add = `${/\s/.test(file) ? `"${file}"` : file}${/^\s/.test(after) ? "" : " "}`;
  return { text: text.slice(0, start) + add + after, caret: start + add.length };
}

export function commandAt(text, caret) {
  const m = text.slice(0, caret).match(/^\s*(?:@\S+\s+)?\/([^\s/]*)$/u);
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

export function commandList(all, query) {
  const q = query.toLowerCase();
  const rank = (c) => {
    const names = [c.name, ...c.alias].map((n) => n.toLowerCase());
    if (names.includes(q)) return -1;
    if (names.some((n) => n.startsWith(q))) return 0;
    if (names.some((n) => n.includes(q))) return 1;
    return q.length > 2 && c.about.toLowerCase().includes(q) ? 2 : 3;
  };
  return all.map((c) => [rank(c), c]).filter(([n]) => n < 3).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

export function mentionList(names, query) {
  const q = query.toLowerCase();
  const hit = names.filter((n) => n.toLowerCase().includes(q));
  return [...hit.filter((n) => n.toLowerCase().startsWith(q)), ...hit.filter((n) => !n.toLowerCase().startsWith(q))];
}

export function putMention(text, start, caret, name) {
  const after = text.slice(caret).replace(/^[\p{L}\p{M}\p{N}_.-]+/u, "");
  const add = `@${name}${/^\s/.test(after) ? "" : " "}`;
  return { text: text.slice(0, start) + add + after, caret: start + add.length };
}

const scheme = /^(?!sandbox:|file:)[a-z][\w+.-]+:/i;
const aFile = (p) => !scheme.test(p) && !/^(\/\/|#|\?)/.test(p) && /[^/.]\.\w{1,8}$/.test(p);
const target = "\\(\\s*<?([^\\s()<>\\0](?:[^()<>\\n\\0]|\\([^()<>\\n\\0]*\\)){0,1999}?)>?(?:\\s+(?:\"[^\"\\n]*\"|'[^'\\n]*'))?\\s*\\)";
const picture = new RegExp(`!\\[([^[\\]\\n]*)\\]${target}`, "g");
const toFile = new RegExp(`\\[([^[\\]\\n]+)\\]${target}`, "g");

function inline(s, names, own) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  const put = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(picture, (m, alt, to) => (/^https?:\/\/\S+$/i.test(to) || aFile(to) ? hold(own?.pic ? own.pic(alt.replace(/\0\d+\0/g, ""), to) : `<i>${put(esc(alt || to))}</i>`) : m));
  s = s.replace(/\[([^[\]]+)\]\((https?:\/\/[^\s)\0]{1,2000})\)/g, (_, t, url) => hold(`<a href="${esc(url)}" target="_blank" rel="noopener">${put(esc(t))}</a>`));
  s = s.replace(toFile, (m, t, to) => (aFile(to) ? hold(own?.link ? own.link(put(esc(t)), to) : put(esc(t))) : m));
  s = s.replace(/https?:\/\/[^\s<)\0]+[^\s<).,;:!?'"\0]/g, (url) => hold(`<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`));
  s = s.replace(file, (_, pre, path) => pre + hold(`<code>${esc(path)}</code>`));
  s = esc(s);
  if (names?.length) {
    s = s.replace(whole(names, "g"), (n, _, at, all) => (called(n, all.slice(0, at), all.slice(at + n.length)) ? `<span class="chip ${shade(n)}">${n}</span>` : n));
  }
  s = s.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a ?? b}</b>`);
  if (s.length < 5000) s = s.replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)|(^|\W)_(?!\s)(.+?)_(?!\w)/g, (m, p1, a, p2, b) => `${p1 ?? p2}<i>${a ?? b}</i>`);
  s = s.replace(/~~(.+?)~~/g, "<s>$1</s>");
  return put(s);
}

const mark = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
const kind = (m) => (/\d/.test(m[2]) ? "ol" : "ul");
const wide = (l) => l.match(/^\s*/)[0].replace(/\t/g, "    ").length;
const stop = /^(#{1,6}\s|>)/;
const rule = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ticks = { " ": `<span class="tick" role="img" aria-label="Not done"></span>`, x: `<span class="tick on" role="img" aria-label="Done"></span>` };

const tabled = (lines, n) => lines[n].includes("|") && sep.test(lines[n + 1] || "") && lines[n + 1].includes("-");

function list(lines, i, names, own, deep) {
  const first = lines[i].match(mark);
  const items = [];
  let pad = wide(lines[i]);
  let to = pad;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const m = next < lines.length && lines[next].match(mark);
      if (next < lines.length && (wide(lines[next]) >= to || (m && wide(lines[next]) > pad) || (m && wide(lines[next]) === pad && kind(m) === kind(first)))) {
        items.at(-1).rest.push("");
        i = next;
        continue;
      }
      break;
    }
    const m = line.match(mark);
    const at = wide(line);
    if (m && at <= pad + 1) {
      if (kind(m) !== kind(first)) break;
      items.push({ text: m[4], rest: [] });
      pad = at;
      to = at + m[2].length + 1;
    } else if (!m && at < to && (stop.test(line) || rule.test(line))) break;
    else if (!m && !token.test(line) && !items.at(-1).rest.length && !(at >= to && (stop.test(line.trim()) || tabled(lines, i)))) items.at(-1).text += ` ${line.trim()}`;
    else if (!m && at <= pad && items.at(-1).rest.at(-1) === "") break;
    else if (token.test(line) && at <= pad) break;
    else items.at(-1).rest.push(line);
    i++;
  }
  const tag = kind(first);
  const dir = /^[^\p{L}]*[\u0590-\u08ff]/u.test(items[0].text) ? ` dir="rtl"` : "";
  const start = tag === "ol" ? parseInt(first[2], 10) : 1;
  const html = items.map(({ text, rest }) => {
    const box = text.match(/^\[([ xX])\]\s+(.*)$/);
    const cut = Math.min(...rest.filter((l) => l.trim()).map(wide));
    const more = rest.some((l) => l.trim()) ? blocks(rest.map((l) => l.replace(/\t/g, "    ").slice(cut)).join("\n"), names, own, deep + 1) : "";
    return `<li${box ? ` class="todo"` : ""}>${box ? ticks[box[1].toLowerCase()] : ""}${inline(box ? box[2] : text, names, own)}${more}</li>`;
  });
  return [`<${tag}${dir}${start !== 1 ? ` start="${start}"` : ""}>${html.join("")}</${tag}>`, i];
}

const sep = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function cells(line) {
  const out = [""];
  let tick = false;
  const row = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === "\\" && row[i + 1] === "|") { out[out.length - 1] += "|"; i++; continue; }
    if (c === "`") tick = !tick;
    if (c === "|" && !tick) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((c) => c.trim());
}

function table(lines, names, own) {
  const align = cells(lines[1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : ""));
  const td = (tag, c, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ""}>${inline(c, names, own)}</${tag}>`;
  const head = cells(lines[0]);
  const body = lines.slice(2).map((l) => cells(l));
  return `<div class="table"><table><thead><tr>${head.map((c, i) => td("th", c, i)).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${head.map((_, i) => td("td", r[i] ?? "", i)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

const token = /^\s*\0c(\d+)\0$/;

function blocks(text, names, own, deep = 0) {
  const out = [];
  const lines = text.split("\n");
  let i = 0;
  const isList = (l) => mark.test(l);
  const isTable = (n) => tabled(lines, n);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const code = line.match(token);
    if (code) { out.push(own.code[code[1]]); i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push(`<h${Math.min(h[1].length + 2, 6)}>${inline(h[2], names, own)}</h${Math.min(h[1].length + 2, 6)}>`); i++; continue; }
    if (rule.test(line)) { out.push("<hr>"); i++; continue; }
    if (line.startsWith(">")) {
      const q = [];
      while (i < lines.length && lines[i].startsWith(">")) q.push(lines[i++].replace(deep < 20 ? /^>\s?/ : /^[>\s]+/, ""));
      out.push(`<blockquote>${blocks(q.join("\n"), names, own, deep + 1)}</blockquote>`);
      continue;
    }
    if (isTable(i)) {
      const t = [lines[i], lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) t.push(lines[i++]);
      out.push(table(t, names, own));
      continue;
    }
    if (isList(line) && deep < 20) {
      const [html, next] = list(lines, i, names, own, deep);
      out.push(html);
      i = next;
      continue;
    }
    const p = [];
    do p.push(lines[i++]);
    while (i < lines.length && lines[i].trim() && !isList(lines[i]) && !isTable(i) && !stop.test(lines[i]) && !token.test(lines[i]));
    out.push(`<p>${p.map((l) => inline(l, names, own)).join("<br>")}</p>`);
  }
  return out.join("");
}

// colors
const words = new Set("if else elif for while do return function const let var class new this import export from default async await try catch except finally throw raise typeof instanceof in of switch case break continue def lambda pass yield with as not and or is none true false null undefined nil self fn pub mut impl struct enum match use mod trait where type interface extends implements package func defer chan range static void int float double char bool boolean string public private protected final abstract super echo then fi done esac local begin end require include select insert update delete into values create table join on set".split(" "));
const hash = new Set(["py", "python", "sh", "bash", "zsh", "shell", "console", "yaml", "yml", "toml", "rb", "ruby", "r", "perl", "makefile", "dockerfile", "ini", "conf"]);
const dash = new Set(["sql", "lua", "haskell", "hs"]);
const plain = new Set(["", "text", "txt", "plain", "output", "log", "md", "markdown"]);

function paint(code, lang) {
  if (lang === "diff") return code.split("\n").map((l) => `<span class="${/^\+/.test(l) ? "t-add" : /^-/.test(l) ? "t-del" : /^@@/.test(l) ? "t-com" : ""}">${esc(l)}</span>`).join("\n");
  if (plain.has(lang) || code.length > 50000) return esc(code);
  const note = hash.has(lang) ? "#.*" : dash.has(lang) ? "--.*" : "\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/";
  const re = new RegExp(`(${note})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|\\b(0x[\\da-f]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b|([A-Za-z_$][\\w$]*)(\\s*\\()?`, "gi");
  let out = "";
  let at = 0;
  code.replace(re, (m, com, str, num, word, call, i) => {
    out += esc(code.slice(at, i));
    at = i + m.length;
    if (com) out += `<span class="t-com">${esc(com)}</span>`;
    else if (str) out += `<span class="t-str">${esc(str)}</span>`;
    else if (num) out += `<span class="t-num">${num}</span>`;
    else if (words.has(word.toLowerCase())) out += `<span class="t-key">${word}</span>${call || ""}`;
    else if (call) out += `<span class="t-fn">${word}</span>${call}`;
    else out += word;
    return m;
  });
  return out + esc(code.slice(at));
}

export function md(text, names, own) {
  const parts = String(text ?? "").replace(/\r\n?|\u2028|\u2029/g, "\n").replaceAll("\0", "").split(/^([ \t]*```[^\n]*)\n?/m);
  const code = [];
  const lines = parts.map((part, n) => {
    if (n % 4 === 0) return part;
    if (n % 4 !== 2) return "";
    const [, pad, lang] = parts[n - 1].match(/^([ \t]*)```(.*)/);
    const text = part.replace(/\n$/, "").split("\n").map((l) => (l.startsWith(pad) ? l.slice(pad.length) : l.trimStart())).join("\n");
    code.push(`<div class="code"><button class="link copy" data-act="copy">Copy</button><pre><code>${paint(text, lang.trim().split(/\s/)[0].toLowerCase())}</code></pre></div>`);
    return `${pad}\0c${code.length - 1}\0\n`;
  });
  return blocks(lines.join(""), names, { ...own, code });
}
