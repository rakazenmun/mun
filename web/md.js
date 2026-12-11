const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, url) => `<a href="${url}" target="_blank" rel="noopener">${t}</a>`);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g, (_, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
  s = s.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a ?? b}</b>`);
  s = s.replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)|(^|\W)_(?!\s)(.+?)_(?!\w)/g, (m, p1, a, p2, b) => `${p1 ?? p2}<i>${a ?? b}</i>`);
  s = s.replace(/~~(.+?)~~/g, "<s>$1</s>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[i])}</code>`);
}

function list(lines, ordered) {
  const items = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (m) items.push(m[1]);
    else items[items.length - 1] += " " + line.trim();
  }
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items.map((i) => `<li>${inline(i)}</li>`).join("")}</${tag}>`;
}

function blocks(text) {
  const out = [];
  const lines = text.split("\n");
  let i = 0;
  const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push(`<h${Math.min(h[1].length + 2, 6)}>${inline(h[2])}</h${Math.min(h[1].length + 2, 6)}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (line.startsWith(">")) {
      const q = [];
      while (i < lines.length && lines[i].startsWith(">")) q.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${blocks(q.join("\n"))}</blockquote>`);
      continue;
    }
    if (isList(line)) {
      const ordered = /^\s*\d/.test(line);
      const l = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>)/.test(lines[i])) l.push(lines[i++]);
      out.push(list(l, ordered));
      continue;
    }
    const p = [];
    while (i < lines.length && lines[i].trim() && !isList(lines[i]) && !/^(#{1,6}\s|>)/.test(lines[i])) p.push(lines[i++]);
    out.push(`<p>${p.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}

export function md(text) {
  const parts = String(text ?? "").split(/^```[^\n]*\n?/m);
  return parts.map((part, n) => {
    if (n % 2 === 0) return blocks(part);
    const code = part.replace(/\n$/, "");
    return `<div class="code"><button class="link copy" data-act="copy">Copy</button><pre><code>${esc(code)}</code></pre></div>`;
  }).join("");
}
