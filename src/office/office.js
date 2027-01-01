import path from "node:path";
import { unzip } from "./zip.js";
import { esc, kid } from "./xml.js";
import { blocks, join, mark, plain } from "./text.js";
import { look } from "./pics.js";
import { column, letters } from "./sums.js";
import { ours, COLOR, FONT } from "./parts.js";
import * as word from "./word.js";
import * as sheet from "./sheet.js";
import * as slide from "./slide.js";

const kinds = { ".docx": "Word", ".xlsx": "Excel", ".pptx": "PowerPoint" };
const kindOf = (file) => kinds[path.extname(file).toLowerCase()];

const MOST = 2e6;
const PIC = 1.5e7;

// how it looks, in a few lines at the top
const shades = { red: "DC2626", orange: "EA580C", yellow: "CA8A04", gold: "B45309", green: "15803D", teal: "0F766E", blue: COLOR, navy: "1E3A8A", purple: "7C3AED", pink: "DB2777", brown: "92400E", gray: "4B5563", grey: "4B5563", black: "1F2328" };

// a small model leaves out one of the lines around them, or both
function lookOf(text) {
  const m = /^\s*(?:---[ \t]*\n)?((?:[ \t]*(?:color|colour|font|dark|theme|title)[ \t]*:[^\n]*\n)+)(?:[ \t]*---[ \t]*(?:\n|$)|[ \t]*\n|$|(?=#))/i.exec(text);
  const set = m && Object.fromEntries(m[1].trim().split("\n").map((l) => [l.split(":")[0].trim().toLowerCase().replace("colour", "color"), l.slice(l.indexOf(":") + 1).trim().replace(/^["']|["']$/g, "")]));
  if (!set || !["color", "font", "dark", "theme"].some((k) => k in set)) return { rest: text, set: {} };
  const out = {};
  const c = (set.color || "").replace("#", "").toLowerCase();
  if (/^[\da-f]{6}$/.test(c)) out.color = c.toUpperCase();
  else if (/^[\da-f]{3}$/.test(c)) out.color = [...c].map((x) => x + x).join("").toUpperCase();
  else if (shades[c]) out.color = shades[c];
  if (/^[\w -]{2,40}$/.test(set.font || "")) out.font = set.font;
  if (/^(yes|true|on|dark)$/i.test(set.dark || set.theme || "")) out.dark = true;
  return { rest: text.slice(m[0].length), set: out };
}

function lookIn(parts, kind) {
  const xml = parts[Object.keys(parts).find((n) => /\/theme\/theme1\.xml$/.test(n))]?.() || "";
  const out = { color: /<a:accent1><a:srgbClr val="([\dA-F]{6})"/.exec(xml)?.[1] || COLOR, font: /<a:latin typeface="([^"&<]+)"/.exec(xml)?.[1] || FONT, dark: kind === "PowerPoint" && /<a:dk2><a:srgbClr val="0F172A"/.test(xml) };
  const lines = [out.color !== COLOR && `color: ${out.color.toLowerCase()}`, out.font !== FONT && `font: ${out.font}`, out.dark && "dark: yes"].filter(Boolean);
  return lines.length ? `---\n${lines.join("\n")}\n---\n\n` : "";
}

function open(file, data) {
  const kind = kindOf(file);
  const parts = unzip(data);
  const got = kind === "Word" ? word.read(parts) : kind === "Excel" ? sheet.fresh(sheet.read(parts, 1e6)) : slide.read(parts);
  return { kind, parts, got, mine: ours(parts) };
}

function say({ kind, parts, got, mine }, spots) {
  const pre = mine ? lookIn(parts, kind) : "";
  const text = kind === "Word" ? mark(got.blocks, spots) : kind === "Excel" ? sheet.toText(got.sheets, spots) : slide.toText(got.slides, spots);
  for (const s of spots || []) Object.assign(s, { from: s.from + pre.length, to: s.to + pre.length });
  return pre + text;
}

export const text = (file, data) => say(open(file, data));
export const made = (data) => {
  try {
    return ours(unzip(data));
  } catch {
    return false;
  }
};

const inside = (parts) => (src) => (/^(word|ppt)\/media\/[\w.-]+$/.test(src) && parts[src] ? parts[src].bytes() : null);
export const media = (data) => inside(unzip(data));

// a small model put =SUM(A2:A5) under the names and told the user the right total anyway
function ofWords(s, f) {
  const m = /^SUM\(([A-Z]+)(\d+):\1(\d+)\)$/i.exec(f.replace(/[$\s]/g, ""));
  const cells = m ? s.rows.slice(m[2] - 1, m[3]).map((r) => r[column(m[1])]?.v) : [];
  if (cells.some((v) => typeof v === "number")) return false;
  return cells.some((v) => typeof v === "string" && v) || null;
}

// a column where every formula looks a few rows too low, as if the names on top weren't a row
function below(s) {
  const out = [];
  for (let k = 0; k < Math.max(0, ...s.rows.map((r) => r.length)); k++) {
    const list = s.rows.flatMap((r, i) => (r[k]?.f !== undefined && !/[:!"]/.test(r[k].f) ? [{ i, f: r[k].f, rows: [...r[k].f.matchAll(/(?<![A-Z$\d])[A-Z]{1,3}(\d+)(?![\d(])/gi)].map((m) => m[1] - 1 - i) }] : []));
    const by = list[0]?.rows[0];
    if (list.length < 3 || !(by > 0) || !list.every((x) => x.rows.length && x.rows.every((n) => n === by))) continue;
    const { i, f } = list[0];
    out.push({ at: sheet.at(i, k), row: i + 1, uses: i + 1 + by, own: f.replace(/([A-Z]{1,3})\d+/gi, `$1${i + 1}`) });
  }
  return out;
}

const edges = (list) => list.slice(list.findIndex((b) => b.t !== "hr"), list.findLastIndex((b) => b.t !== "hr") + 1);

// load gets a picture by the name the text gives it
export function make(file, given, load = () => null) {
  const kind = kindOf(file);
  if (given.length > MOST) throw new Error("That's over 2 MB of text, which is too much for one file.");
  const { rest, set } = lookOf(given.replace(/\r\n?/g, "\n").replace(/^\ufeff/, ""));
  if (kind === "Excel") {
    const sheets = sheet.fromText(rest);
    const { wrong, odd } = sheet.finish(sheets);
    const sums = sheets.flatMap((s) => s.rows.flatMap((r, i) => r.flatMap((c, k) => (c.f !== undefined && !c.err && !c.none ? [{ s, at: `${sheets.length > 1 ? `${s.name}!` : ""}${sheet.at(i, k)}`, c }] : []))));
    const notes = [];
    if (sums.length) notes.push(`Its formulas give ${[...sums.slice(0, 3), ...sums.slice(3).slice(-5)].map(({ at, c }) => `${at} = ${sheet.show(c.v, c.fmt)}`).join(", ")}.`);
    if (wrong.length) notes.push(`These come out as errors, so fix them: ${wrong.slice(0, 8).map((w) => `${w.at} =${w.f} gives ${w.code}`).join(", ")}.`);
    for (const { s, at, c } of sums.filter(({ s, c }) => c.v === 0 && ofWords(s, c.f)).slice(0, 5)) {
      const own = c.f.replace(/[A-Z]+(?=\$?\d)/gi, /[A-Z]+(?=\d+$)/.exec(at)[0]);
      notes.push(`${at} =${c.f} adds up words, not numbers.${ofWords(s, own) === false ? ` =${own} has the numbers.` : ""}`);
    }
    const low = sheets.flatMap(below);
    for (const b of low.slice(0, 3)) notes.push(`${b.at} uses row ${b.uses}, not its own row ${b.row}, and so do the ones under it. It needs =${b.own}.`);
    const bare = sheets.flatMap((s) => s.rows.flatMap((r, i) => r.flatMap((c, k) => (typeof c?.v === "string" && c.f === undefined && /^[A-Z]{1,2}\d+(?:[*+/][A-Z]{1,2}\d+)+$/.test(c.v) ? [`${sheet.at(i, k)} ${c.v}`] : []))));
    if (bare.length) notes.push(`${bare[0]} is only words. A formula starts with =.`);
    if (wrong.length || low.length || bare.length) notes.push(...sheets.slice(0, 3).filter((s) => s.rows[0]?.length < 27).map((s) => `Row 1${sheets.length > 1 ? ` of ${s.name}` : ""} is ${s.rows[0].map((c, k) => `${letters(k)} ${sheet.show(c?.v ?? "", c?.fmt)}`).join(", ").slice(0, 300)}.`));
    if (odd.length) notes.push(`mun doesn't know ${odd.slice(0, 5).join(", ")}, so check that Excel does.`);
    const count = sheets.map((s) => `${s.name}, ${s.rows.length} row${s.rows.length === 1 ? "" : "s"}`).join("; ");
    return { data: sheet.write(sheets, set), about: sheets.length > 1 ? `${sheets.length} sheets: ${count}` : `${sheets[0].rows.length} row${sheets[0].rows.length === 1 ? "" : "s"}`, notes };
  }
  const list = kind === "Word" ? edges(blocks(rest)) : slide.fromText(rest);
  const every = kind === "Word" ? list : list.flatMap((s) => s.blocks);
  if (!list.length) throw new Error(`There's nothing to put in ${path.basename(file)}. Write its text as markdown.`);
  const pics = {};
  const lost = new Set();
  for (const b of every.filter((b) => b.t === "img")) {
    if (pics[b.src]) continue;
    const data = load(b.src);
    if (data?.length > PIC) throw new Error(`${b.src} is over 15 MB. Make it smaller first.`);
    if (data && look(data)) pics[b.src] = data;
    else lost.add(b.src);
  }
  // models make up picture names, and turning the file down made them write it all again
  const kept = (all) => all.filter((b) => b.t !== "img" || pics[b.src]);
  const notes = lost.size ? [`Left out ${[...lost].slice(0, 5).join(", ")}, since there's no such PNG, JPEG or GIF picture in your folder.`] : [];
  if (kind === "Word") {
    const words = every.reduce((n, b) => n + (b.rows ? b.rows.flat().map(plain).join(" ") : plain(b.runs || [])).split(/\s+/).filter(Boolean).length, 0);
    return { data: word.write(kept(list), { ...set, pics }), about: `${words} word${words === 1 ? "" : "s"}`, notes };
  }
  const { data, said } = slide.write(list.map((s) => ({ ...s, blocks: kept(s.blocks) })), { ...set, pics });
  if (said.length) notes.push(`${said.slice(0, 6).join(", ").replace(/^s/, "S")}. Cut some or split the slide.`);
  return { data, about: `${list.length} slide${list.length === 1 ? "" : "s"}`, notes };
}

// a file from Word or Excel keeps all it has and only the words that changed go in
export function change(file, data, old, now, every) {
  const at = open(file, data);
  const spots = [];
  const was = say(at, spots);
  const hits = [];
  for (let i = was.indexOf(old); old && i >= 0; i = was.indexOf(old, i + old.length)) hits.push(i);
  if (!hits.length || (hits.length > 1 && !every)) return { was, hits: hits.length };
  if (at.mine) {
    const next = was.split(old).join(now);
    return { was, hits: hits.length, next, own: inside(at.parts) };
  }
  const why = `${path.basename(file)} wasn't made in mun, so mun only changes words in it and leaves the rest of the file alone.`;
  const edits = new Map();
  const cells = [];
  const jobs = new Map();
  for (const i of hits) {
    const spot = spots.find((s) => i >= s.from && i + old.length <= s.to);
    const slide = at.kind === "PowerPoint" && was.slice(was.lastIndexOf("\n\n---\n\n", i) + 1, i + old.length);
    if (!spot && slide && /\n\nNotes: /.test(slide)) throw new Error(`mun can't change the notes of ${path.basename(file)}, since it wasn't made in mun. The words on the slides it can.`);
    if (!spot) throw new Error(`${why} Change one ${at.kind === "Excel" ? "row" : "paragraph or cell"} at a time, with old taken from inside it.`);
    jobs.set(spot, [...(jobs.get(spot) || []), i - spot.from]);
  }
  for (const [spot, list] of jobs) {
    const before = was.slice(spot.from, spot.to);
    let after = before;
    for (const i of list.toReversed()) after = after.slice(0, i) + now + after.slice(i + old.length);
    const part = at.kind === "Word" ? at.got : at.kind === "Excel" ? at.got.sheets[spot.sheet] : spot.file;
    const file = part.file || part.name;
    if (!edits.has(file)) edits.set(file, { xml: part.xml, cuts: [] });
    const put = (from, to, s) => edits.get(file).cuts.push([from, to, s]);
    if (at.kind === "Excel") cells.push(...sheet.patch(part, spot.row, before, after, why));
    else words(spot.node, part.xml, after, put, at.kind === "Word" ? "w" : "a", why);
  }
  if (at.kind === "Excel") {
    for (const { file, from, to, s } of sheet.settle(at.got.sheets, cells)) {
      if (!edits.has(file)) edits.set(file, { xml: at.got.sheets.find((x) => x.file === file).xml, cuts: [] });
      edits.get(file).cuts.push([from, to, s]);
    }
    const xml = at.parts["xl/workbook.xml"]();
    const calc = /<((?:\w+:)?)calcPr\b[^>]*?\/?>/.exec(xml)?.[0];
    if (calc && !/fullCalcOnLoad="1"/.test(calc)) edits.set("xl/workbook.xml", { xml: xml.replace(calc, calc.replace(/ fullCalcOnLoad="[^"]*"/, "").replace(/(calcPr)/, '$1 fullCalcOnLoad="1"')), cuts: [] });
  }
  const files = Object.fromEntries([...edits].map(([name, { xml, cuts }]) => [name, cuts.sort((a, b) => b[0] - a[0]).reduce((s, [from, to, t]) => s.slice(0, from) + t + s.slice(to), xml)]));
  return { was, hits: hits.length, files, parts: at.parts };
}

function words(node, xml, after, put, ns, why) {
  const el = node.el || node.runs?.el;
  if (!el || !node.runs) throw new Error(why);
  const lines = (list) => list.map((r) => ({ ...r, s: r.s.replaceAll("\u2028", "\n") }));
  const want = node.t === "cell" ? [{ runs: lines(blocks(after.replace(/ ?<br> ?/g, "\u2028"))[0]?.runs || []) }] : node.t === "code" ? [{ runs: [{ s: after }] }] : blocks(after);
  const [head, ...rest] = want.length ? want : [{ runs: [] }];
  if (!head.runs || rest.some((b) => !b.runs)) throw new Error(why);
  // the same pieces as before, so each one takes its own change and keeps its look
  const sets = [];
  for (const r of node.runs) sets.length && join([...sets.at(-1), r]).length === 1 ? sets.at(-1).push(r) : sets.push([r]);
  const each = sets.length === head.runs.length ? sets.map((list, i) => [list, head.runs[i].s]) : [[node.runs, plain(head.runs)]];
  for (const [list, now] of each) {
    const old = plain(list);
    if (old === now) continue;
    let a = 0;
    while (a < old.length && a < now.length && old[a] === now[a]) a++;
    let b = 0;
    while (b < old.length - a && b < now.length - a && old.at(-1 - b) === now.at(-1 - b)) b++;
    const to = old.length - b;
    const hits = [];
    let at = 0;
    for (const r of list) {
      const end = at + r.s.length;
      if (end > a && at < to) hits.push({ r, at });
      else if (a === to && r.node && at <= a && end >= a) hits.splice(0, 1, { r, at });
      at = end;
    }
    const first = hits.findIndex((h) => h.r.node);
    if (first < 0 || hits.some((h) => !h.r.node && h.r.s.trim())) throw new Error(why);
    hits.forEach(({ r, at }, i) => {
      if (!r.node) return;
      const s = r.s.slice(0, Math.max(0, a - at)) + (i === first ? now.slice(a, now.length - b) : "") + r.s.slice(Math.max(0, to - at));
      put(r.node.start, r.node.end, `<${ns}:t${ns === "w" ? ' xml:space="preserve"' : ""}>${esc(s)}</${ns}:t>`);
    });
  }
  if (!rest.length) return;
  if (node.t === "cell") throw new Error(why);
  const cut = (k) => (k ? xml.slice(k.start, k.end) : "");
  // what comes after a heading isn't one
  const plainly = (b) => node.t === "h" && b.t !== "h" && ns === "w";
  const like = (b) => (plainly(b) ? ["", ""] : [kid(el, "pPr"), kid(el, "r", "rPr")].map(cut));
  const on = (rpr, r) => {
    if (!(r.b || r.i)) return rpr;
    if (ns === "a") return /^<a:rPr/.test(rpr) ? rpr.replace(/ [bi]="[^"]*"/g, "").replace("<a:rPr", `<a:rPr${r.b ? ' b="1"' : ""}${r.i ? ' i="1"' : ""}`) : `<a:rPr${r.b ? ' b="1"' : ""}${r.i ? ' i="1"' : ""}/>`;
    const more = `${r.b && !/<w:b[ /]/.test(rpr) ? "<w:b/>" : ""}${r.i && !/<w:i[ /]/.test(rpr) ? "<w:i/>" : ""}`;
    const m = /^(<w:rPr[^>/]*>(?:<w:(?:rStyle|rFonts)\b[^>]*\/>)*)([\s\S]*)$/.exec(rpr);
    return m ? m[1] + more + m[2] : `<w:rPr>${more}</w:rPr>`;
  };
  put(el.end, el.end, rest.map((b) => `<${ns}:p>${like(b)[0]}${b.runs.map((r) => `<${ns}:r>${on(like(b)[1], r)}<${ns}:t${ns === "w" ? ' xml:space="preserve"' : ""}>${esc(r.s)}</${ns}:t></${ns}:r>`).join("")}</${ns}:p>`).join(""));
}
