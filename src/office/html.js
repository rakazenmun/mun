// a document as plain HTML. Every word is escaped, every number is a number, and nothing in it can run or load
import { unzip } from "./zip.js";
import { esc } from "./xml.js";
import { plain } from "./text.js";
import { look } from "./pics.js";
import { letters, column, nameOf } from "./sums.js";
import { light } from "./parts.js";
import * as word from "./word.js";
import * as sheet from "./sheet.js";
import * as slide from "./slide.js";

const ROWS = 400;
const COLS = 60;
const BLOCKS = 3000;
const PICS = 2e7;
const color = (c) => (/^[\da-f]{6}$/i.test(c || "") ? `#${c}` : "");
const n = (v) => Number((Number(v) || 0).toFixed(3));
const css = (o) => {
  const s = Object.entries(o).filter(([, v]) => v || v === undefined ? v : false).map(([k, v]) => `${k}:${v}`).join(";");
  return s && ` style="${esc(s)}"`;
};
const at = (what) => ` data-at="${esc(what)}"`;

function album(pics) {
  let left = PICS;
  const out = new Map();
  return (src) => {
    if (!out.has(src)) {
      let html = "";
      try {
        const data = pics[src].bytes();
        const pic = look(data);
        if (pic && (left -= data.length) > 0) html = `data:${pic.type};base64,${data.toString("base64")}`;
      } catch {}
      out.set(src, html);
    }
    return out.get(src);
  };
}

const run = (r, size) => {
  if (!r.s) return "";
  const tag = r.code ? "code" : "span";
  const style = css({ "font-weight": r.b === undefined ? "" : r.b ? "bold" : "", "font-style": r.i && "italic", "text-decoration": [r.u && "underline", r.x && "line-through"].filter(Boolean).join(" "), color: color(r.color), "font-size": size?.(r.size) });
  const s = esc(r.s).replace(/\n/g, "<br>").replace(/\t/g, "&emsp;");
  const inner = style || r.code ? `<${tag}${style}>${s}</${tag}>` : s;
  return r.link ? `<span class="link" title="${esc(r.link)}">${inner}</span>` : inner;
};

function wordHtml(got) {
  const pic = album(got.pics);
  const pt = (v) => (v ? `${n(Math.min(200, v) / 11)}em` : "");
  const out = [];
  let open = [];
  const shut = (deep) => {
    while (open.length > deep) out.push(`</li></${open.pop()}>`);
  };
  const list = got.blocks.slice(0, BLOCKS);
  const body = list.map((b, i) => {
    out.length = 0;
    if (b.t !== "li") shut(0);
    const look = css({ "text-align": b.side, color: color(b.look?.color), "font-size": b.t !== "p" && b.t !== "li" ? pt(b.look?.size) : "", "font-weight": b.look?.b && "bold" });
    const inner = (b.runs || []).map((r) => run(r, pt)).join("");
    const where = b.runs && plain(b.runs).trim() ? at(b.t === "h" ? "a heading" : b.t === "li" ? "a list item" : "a paragraph") : "";
    if (b.t === "h") out.push(`<h${Math.min(6, Math.max(1, b.n))}${where}${look}>${inner}</h${Math.min(6, Math.max(1, b.n))}>`);
    else if (b.t === "li") {
      const tag = b.num ? "ol" : "ul";
      if (open.length > b.n + 1 || (open.length === b.n + 1 && open.at(-1) !== tag)) shut(open.length > b.n + 1 && open[b.n] === tag ? b.n + 1 : b.n);
      if (open.length === b.n + 1) out.push("</li>");
      while (open.length < b.n + 1) {
        out.push(`<${tag}>${open.length < b.n ? "<li>" : ""}`);
        open.push(tag);
      }
      out.push(`<li${b.num ? ` value="${n(b.num)}"` : ""}><span${where}${look}>${inner}</span>`);
    } else if (b.t === "quote") out.push(`<blockquote${where}${look}>${inner}</blockquote>`);
    else if (b.t === "code") out.push(`<pre${at("a block of code")}>${esc(b.text)}</pre>`);
    else if (b.t === "hr") out.push("<hr>");
    else if (b.t === "page") out.push(i ? '<div class="cut"></div>' : "");
    else if (b.t === "img") out.push(pic(b.src) ? `<img alt="${esc(b.alt)}" src="${pic(b.src)}"${at("a picture")}${css({ width: b.w ? `${n(b.w)}px` : "" })}>` : `<div class="lost">${esc(b.alt || "Picture")}</div>`);
    else if (b.t === "table") out.push(`<div class="wide"><table class="${b.head ? "head" : ""}">${b.rows.map((r, y) => `<tr>${r.map((c, x) => `<td${at(`row ${y + 1}, column ${x + 1} of a table`)}${css({ "text-align": c.side, background: color(c.fill) })}>${c.map((r) => run(r)).join("")}</td>`).join("")}</tr>`).join("")}</table></div>`);
    else out.push(`<p${where}${look}>${inner || "<br>"}</p>`);
    return out.join("");
  }).join("");
  out.length = 0;
  shut(0);
  return { html: `<article class="paper">${body}${out.join("")}</article>`, more: got.blocks.length > BLOCKS };
}

function sheetHtml(got) {
  const list = got.sheets.filter((s) => !s.hidden).slice(0, 60);
  let more = false;
  const html = list.map((s, k) => {
    const rows = s.rows.slice(0, ROWS);
    const wide = Math.min(COLS, Math.max(6, ...rows.map((r) => r.length)));
    const tall = Math.max(rows.length, 12);
    more ||= s.rows.length > ROWS || !!s.cut || s.rows.some((r) => r.length > COLS);
    const gone = new Set();
    const big = new Map();
    for (const m of s.merges) {
      const [a, b] = m.split(":").map((x) => /^([A-Z]+)(\d+)$/.exec(x)).map((x) => [Number(x[2]) - 1, column(x[1])]);
      if (a[0] >= tall || a[1] >= wide) continue;
      const [r, c] = [Math.min(b[0], tall - 1), Math.min(b[1], wide - 1)];
      big.set(`${a[0]} ${a[1]}`, ` rowspan="${r - a[0] + 1}" colspan="${c - a[1] + 1}"`);
      for (let y = a[0]; y <= r; y++) for (let x = a[1]; x <= c; x++) if (y !== a[0] || x !== a[1]) gone.add(`${y} ${x}`);
    }
    const size = (c) => Math.max(24, Math.min(480, Math.round((s.cols.find((x) => c >= x.from && c <= x.to)?.w || 10) * 7.2 + 6)));
    const cell = (r, c) => {
      if (gone.has(`${r} ${c}`)) return "";
      const x = rows[r]?.[c];
      const span = big.get(`${r} ${c}`) || "";
      const where = at(`${list.length > 1 ? `${s.name}, ` : ""}${nameOf(r, c)}`);
      if (!x) return `<td${span}${where}></td>`;
      const l = x.look || {};
      const num = typeof x.v === "number";
      const text = x.err || (x.v === null || x.v === undefined ? (x.f ? `=${x.f}` : "") : sheet.show(x.v, x.fmt));
      const red = num && x.v < 0 && /\[red\]/i.test(x.fmt || "");
      return `<td${span}${where}${x.f ? ` title="${esc(`=${x.f}`)}"` : ""}${x.err ? ' class="err"' : ""}${css({ "text-align": l.side || (num ? "right" : typeof x.v === "boolean" || x.err ? "center" : ""), "font-weight": l.b && "bold", "font-style": l.i && "italic", color: red ? "#dc2626" : color(l.color), background: color(l.fill), "font-size": l.size && Math.abs(l.size - 11) > 0.6 ? `${n(Math.min(40, l.size) / 11)}em` : "", "white-space": l.wrap ? "pre-wrap" : "", "border-top": l.line?.includes("top") && "1px solid #8c959f", "border-bottom": l.line?.includes("bottom") && "1px solid #8c959f" })}>${esc(text)}</td>`;
    };
    const cols = Array.from({ length: wide }, (_, c) => c);
    return `<section class="sheet" id="s${k}"${k ? " hidden" : ""}><table style="width:${46 + cols.reduce((a, c) => a + size(c), 0)}px"><colgroup><col style="width:46px">${cols.map((c) => `<col style="width:${size(c)}px">`).join("")}</colgroup><thead><tr><th></th>${cols.map((c) => `<th>${letters(c)}</th>`).join("")}</tr></thead><tbody>${Array.from({ length: tall }, (_, r) => `<tr><th>${r + 1}</th>${cols.map((c) => cell(r, c)).join("")}</tr>`).join("")}</tbody></table></section>`;
  }).join("");
  return { html, tabs: list.map((s) => s.name), more };
}

function slideHtml(got) {
  const pic = album(got.pics);
  const { w, h } = got;
  const x = (v) => `${n((v / w) * 100)}%`;
  const y = (v) => `${n((v / h) * 100)}%`;
  const q = (v) => `${n((v / w) * 100)}cqw`;
  const pt = (v) => q((v || 18) * 12700);
  const text = (list, ink) => list.map((p) => {
    const size = Math.max(0, ...p.runs.map((r) => r.size || 0)) || 18;
    const pad = p.bullet ? q(292608 * (p.n + 1)) : "";
    const mark = p.bullet ? `<i${css({ color: color(p.runs[0]?.color), left: q(292608 * p.n) })}>${esc(p.num ? `${p.num}.` : p.bullet.replace(/[\uf000-\uf0ff]/g, "•"))}</i>` : "";
    return `<p${css({ "font-size": pt(size), "text-align": p.side, "padding-left": pad, "margin-top": p.gap ? pt(p.gap) : "" })}>${mark}${p.runs.map((r) => run(r.color ? r : { ...r, color: ink }, (s) => (s && s !== size ? pt(s) : ""))).join("") || "<br>"}</p>`;
  }).join("");
  const shape = (s, name, ink) => {
    const box = { left: x(s.x), top: y(s.y), width: x(s.w), height: y(s.h), transform: s.turn ? `rotate(${n(s.turn)}deg)` : "" };
    if (s.what) return `<div class="box lost"${css(box)}>${esc(s.what)}</div>`;
    if (s.pic) {
      const src = pic(s.src);
      if (!src) return `<div class="box lost"${css(box)}>${esc(s.alt || "Picture")}</div>`;
      const [l, t, r, b] = s.cut || [0, 0, 0, 0];
      const [cw, ch] = [Math.max(0.01, 1 - l - r), Math.max(0.01, 1 - t - b)];
      return `<div class="box"${css(box)}${at(`the picture on ${name}`)}><img alt="${esc(s.alt)}" src="${src}"${css({ width: `${n(100 / cw)}%`, height: `${n(100 / ch)}%`, left: `${n((-l / cw) * 100)}%`, top: `${n((-t / ch) * 100)}%` })}></div>`;
    }
    if (s.rows) {
      const sum = s.cols.reduce((a, b) => a + b, 0) || 1;
      return `<div class="box"${css({ ...box, height: "" })}><table><colgroup>${s.cols.map((c) => `<col style="width:${n((c / sum) * 100)}%">`).join("")}</colgroup>${s.rows.slice(0, 200).map((r, k) => `<tr${css({ height: q(r.h) })}>${r.cells.map((c, i) => (c.gone ? "" : `<td${c.span > 1 ? ` colspan="${n(c.span)}"` : ""}${c.deep > 1 ? ` rowspan="${n(c.deep)}"` : ""}${at(`row ${k + 1}, column ${i + 1} of the table on ${name}`)}${css({ background: color(c.fill), "border-bottom": color(c.under) && `1px solid ${color(c.under)}`, padding: `${q(60000)} ${q(100000)}` })}>${text(c.paras, ink)}</td>`)).join("")}</tr>`).join("")}</table></div>`;
    }
    const some = s.paras?.some((p) => p.runs.length);
    if (!some && !s.fill && !s.line) return "";
    const [l, t, r, b] = (s.pad || [0, 0, 0, 0]).map((v) => q(v));
    return `<div class="box text"${some ? at(`${["title", "ctrTitle"].includes(s.type) ? "the title" : "the text"} on ${name}`) : ""}${css({ ...box, background: color(s.fill), border: color(s.line) && `1px solid ${color(s.line)}`, "border-radius": s.geo === "ellipse" ? "50%" : s.geo === "roundRect" ? q(120000) : "", "justify-content": { ctr: "center", b: "flex-end" }[s.mid], padding: `${t} ${r} ${b} ${l}` })}>${some ? text(s.paras, ink) : ""}</div>`;
  };
  const html = got.slides.map((s, i) => {
    const name = `slide ${i + 1}`;
    const ink = /^[\da-f]{6}$/i.test(s.ink) && light(s.ink) !== light(s.bg) ? s.ink : light(s.bg) ? "1f2328" : "ffffff";
    return `<figure><div class="slide"${css({ background: color(s.bg), "aspect-ratio": `${n(w / 12700)}/${n(h / 12700)}` })}>${s.shapes.map((x) => shape(x, name, ink)).join("")}</div><figcaption>${i + 1}${s.hidden ? " · Hidden" : ""}${s.notes ? `<span${at(`the notes of ${name}`)}>${esc(s.notes).replace(/\n/g, "<br>")}</span>` : ""}</figcaption></figure>`;
  }).join("");
  return { html, more: false };
}

export function draw(kind, data) {
  const parts = unzip(data);
  if (kind === "Word") return wordHtml(word.read(parts));
  if (kind === "PowerPoint") return slideHtml(slide.read(parts));
  return sheetHtml(sheet.fresh(sheet.read(parts, 5000)));
}
