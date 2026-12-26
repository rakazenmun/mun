export const title = ({ key }, to) => (to.open ? `Fix ${key}` : undefined);

const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", copy: "©", trade: "™", rarr: "→", larr: "←" };

function letter(all, name) {
  const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : name[0] === "#" ? parseInt(name.slice(1), 10) : 0;
  return n ? (n < 0x110000 ? String.fromCodePoint(n) : "") : (named[name.toLowerCase()] ?? all);
}

const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x != null) || "";

function mark(tag, links) {
  const end = tag[1] === "/";
  const name = /^<\/?([a-z\d-]+)/i.exec(tag)?.[1].toLowerCase();
  if (name === "img") return `![${attr(tag, "alt")}](${attr(tag, "src")})`;
  if (name === "a") {
    if (!end) return links.push(attr(tag, "href")) && "";
    const to = links.pop();
    return to ? ` (${to})` : "";
  }
  if (name === "li") return end ? "" : "\n- ";
  if (["br", "hr", "tr", "div"].includes(name)) return "\n";
  if (/^h[1-6]$/.test(name)) return end ? "\n\n" : `\n\n${"#".repeat(name[1])} `;
  if (["p", "ul", "ol", "table", "blockquote", "pre"].includes(name)) return "\n\n";
  return /^t[dh]$/.test(name) && end ? " | " : "";
}

export function text(html) {
  const all = String(html ?? "").slice(0, 200000);
  const low = all.toLowerCase();
  const links = [];
  let out = "";
  let at = 0;
  while (at < all.length) {
    const next = all.indexOf("<", at);
    if (next < 0) break;
    out += all.slice(at, next);
    at = next;
    const gone = low.startsWith("<!--", at) ? "-->" : /^<(style|script)\b/.exec(low.slice(at, at + 8))?.[1];
    const close = gone ? low.indexOf(gone === "-->" ? gone : `</${gone}`, at + 4) : -1;
    if (gone && close < 0) return tidy(out);
    if (gone) at = close;
    const end = all.indexOf(">", at);
    if (end < 0) break;
    if (gone || !/[a-z/]/i.test(all[at + 1])) {
      if (!gone) out += "<";
      at = gone ? end + 1 : at + 1;
      continue;
    }
    out += mark(all.slice(at, end + 1), links);
    at = end + 1;
  }
  return tidy(out + all.slice(at));
}

const tidy = (t) => t.replace(/&(#x?[\da-f]{1,10}|[a-z]{2,8});/gi, letter).split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
