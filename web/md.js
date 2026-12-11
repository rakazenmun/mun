const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const file = /(^|[\s(])((?:~|\.{1,2})?\/[\w.\/-]*[\w\/]|[\w-]+(?:\/[\w.-]+)*\.(?:c|cc|cpp|h|hpp|py|js|mjs|ts|tsx|jsx|json|md|txt|sh|go|rs|java|rb|html|css|yml|yaml|toml|csv|log|sql|swift|kt))(?=[\s),.;:!?]|$)/g;
const shades = 6;

export function shade(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `c${h % shades}`;
}

function inline(s, names) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, url) => hold(`<a href="${esc(url)}" target="_blank" rel="noopener">${esc(t)}</a>`));
  s = s.replace(/https?:\/\/[^\s<)]+[^\s<).,;:!?'"]/g, (url) => hold(`<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`));
  s = s.replace(file, (_, pre, path) => pre + hold(`<code>${esc(path)}</code>`));
  s = esc(s);
  if (names?.length) {
    const re = new RegExp(`\\b(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "g");
    s = s.replace(re, (n) => `<span class="chip ${shade(n)}">${n}</span>`);
  }
  s = s.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a ?? b}</b>`);
  s = s.replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)|(^|\W)_(?!\s)(.+?)_(?!\w)/g, (m, p1, a, p2, b) => `${p1 ?? p2}<i>${a ?? b}</i>`);
  s = s.replace(/~~(.+?)~~/g, "<s>$1</s>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
}

function list(lines, ordered, names) {
  const items = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (m) items.push(m[1]);
    else items[items.length - 1] += " " + line.trim();
  }
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items.map((i) => `<li>${inline(i, names)}</li>`).join("")}</${tag}>`;
}

function blocks(text, names) {
  const out = [];
  const lines = text.split("\n");
  let i = 0;
  const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push(`<h${Math.min(h[1].length + 2, 6)}>${inline(h[2], names)}</h${Math.min(h[1].length + 2, 6)}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (line.startsWith(">")) {
      const q = [];
      while (i < lines.length && lines[i].startsWith(">")) q.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${blocks(q.join("\n"), names)}</blockquote>`);
      continue;
    }
    if (isList(line)) {
      const ordered = /^\s*\d/.test(line);
      const l = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>)/.test(lines[i])) l.push(lines[i++]);
      out.push(list(l, ordered, names));
      continue;
    }
    const p = [];
    while (i < lines.length && lines[i].trim() && !isList(lines[i]) && !/^(#{1,6}\s|>)/.test(lines[i])) p.push(lines[i++]);
    out.push(`<p>${p.map((l) => inline(l, names)).join("<br>")}</p>`);
  }
  return out.join("");
}

export function md(text, names) {
  const parts = String(text ?? "").split(/^```[^\n]*\n?/m);
  return parts.map((part, n) => {
    if (n % 2 === 0) return blocks(part, names);
    const code = part.replace(/\n$/, "");
    return `<div class="code"><button class="link copy" data-act="copy">Copy</button><pre><code>${esc(code)}</code></pre></div>`;
  }).join("");
}
