import { parse, attr, kid, kids, all, has, esc } from "./xml.js";
import { cells as columns, isTable, table } from "./text.js";
import { work, asArray, refs, toFile, fromFile, letters, column, nameOf, serial, dateOf } from "./sums.js";
import { top, NS, rels, pack, links, theme, pale, deep, COLOR, FONT } from "./parts.js";

const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const ROWS = 1048576;
const COLS = 16384;

// numbers
const money = { $: '"$"', "€": '"€"', "£": '"£"', "¥": '"¥"', "₹": '"₹"', "₫": '"₫"', "₩": '"₩"' };
const amount = /^([-(])?\s*([$€£¥₹₫₩])?\s*(-)?(\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(\.\d+)?\s*([€₫%]|\))?$/;
const date = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?$/;

export function typed(text) {
  const s = text.trim();
  if (!s) return { v: null };
  if (/^'/.test(s)) return { v: s.slice(1) };
  if (/^(true|false)$/i.test(s)) return { v: s.toLowerCase() === "true" };
  const d = date.exec(s);
  if (d) {
    const [y, mo, da, h = 0, mi = 0, se = 0] = d.slice(1).map((n) => (n === undefined ? undefined : Number(n)));
    const at = new Date(Date.UTC(y, mo - 1, da, h, mi, se));
    if (y >= 1901 && at.getUTCMonth() === mo - 1 && at.getUTCDate() === da && h < 24 && mi < 60) return { v: serial(at.getTime()), fmt: d[4] ? "yyyy-mm-dd hh:mm" : "yyyy-mm-dd" };
  }
  const m = amount.exec(s);
  if (!m || (m[1] === "(") !== (m[6] === ")") || (m[1] === "-" && m[3]) || /^0\d/.test(m[4]) || (m[4] + (m[5] || "")).replace(/\D/g, "").length > 15) return { v: text.trim() };
  const n = Number(`${m[4].replaceAll(",", "") || "0"}${m[5] || ""}`) * (m[1] || m[3] ? -1 : 1);
  const digits = m[5] ? `.${"0".repeat(m[5].length - 1)}` : "";
  const base = `${m[4].includes(",") || m[2] || /[€₫]/.test(m[6] || "") ? "#,##0" : "0"}${digits}`;
  if (m[6] === "%") return { v: Number((n / 100).toPrecision(15)), fmt: `0${digits}%` };
  if (m[2]) return { v: n, fmt: m[1] === "(" ? `${money[m[2]]}${base};(${money[m[2]]}${base})` : `${money[m[2]]}${base}` };
  if (m[6] && m[6] !== ")") return { v: n, fmt: `${base} ${money[m[6]]}` };
  if (m[1] === "(") return { v: n, fmt: `${base};(${base})` };
  return { v: n, ...((digits && m[5].endsWith("0")) || m[4].includes(",") ? { fmt: base } : {}) };
}

const built = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: '"$"#,##0', 6: '"$"#,##0', 7: '"$"#,##0.00', 8: '"$"#,##0.00', 9: "0%", 10: "0.00%", 11: "0.00E+00", 14: "yyyy-mm-dd", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "yyyy-mm-dd h:mm", 37: "#,##0;(#,##0)", 38: "#,##0;(#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;(#,##0.00)", 45: "mm:ss", 49: "@" };
const bare = (f) => f.replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, "");
export const isDate = (f) => /[ymdhs]/i.test(bare(f || "")) && !/general/i.test(f);
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function when(v, f) {
  const d = dateOf(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const two = (n) => String(n).padStart(2, "0");
  const half = /am\/pm|a\/p/i.test(f);
  const h = half ? d.getUTCHours() % 12 || 12 : d.getUTCHours();
  let last = "";
  return f.replace(/\[\$[^\]]*\]/g, "").replace(/"([^"]*)"|\\(.)|\[(h+)\]|(am\/pm|a\/p)|(y+|m+|d+|h+|s+)|_.|\*./gi, (m, q, lit, whole, ap, t, at, all) => {
    if (q !== undefined) return q;
    if (lit) return lit;
    if (whole) return (last = "h"), String(Math.floor(v * 24));
    if (ap) return d.getUTCHours() < 12 ? "AM" : "PM";
    if (!t) return "";
    const k = t[0].toLowerCase();
    const minute = k === "m" && (last === "h" || /^[^a-z]*s/i.test(all.slice(at + t.length)));
    last = k;
    if (k === "y") return t.length > 2 ? String(d.getUTCFullYear()) : two(d.getUTCFullYear() % 100);
    if (minute) return t.length > 1 ? two(d.getUTCMinutes()) : String(d.getUTCMinutes());
    if (k === "m") return t.length > 3 ? months[d.getUTCMonth()] : t.length === 3 ? months[d.getUTCMonth()].slice(0, 3) : t.length === 2 ? two(d.getUTCMonth() + 1) : String(d.getUTCMonth() + 1);
    if (k === "d") return t.length > 3 ? days[d.getUTCDay()] : t.length === 3 ? days[d.getUTCDay()].slice(0, 3) : t.length === 2 ? two(d.getUTCDate()) : String(d.getUTCDate());
    if (k === "h") return t.length > 1 ? two(h) : String(h);
    return t.length > 1 ? two(d.getUTCSeconds()) : String(d.getUTCSeconds());
  });
}

const general = (v) => {
  const n = Number(v.toPrecision(11));
  return Math.abs(n) >= 1e15 || (n && Math.abs(n) < 1e-9) ? n.toExponential(5).replace(/\.?0+e/, "e").replace("e", "E") : String(n);
};

export function show(v, fmt) {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v !== "number") return String(v);
  if (!fmt || /^(general|@)$/i.test(fmt) || fmt.length > 200) return general(v);
  if (isDate(fmt)) return when(v, fmt.split(";")[0]);
  const parts = fmt.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  let f = parts[0];
  let n = v;
  if (v < 0 && parts[1]) [f, n] = [parts[1], -v];
  else if (v === 0 && parts[2] !== undefined) f = parts[2];
  f = f.replace(/\[\$([^\]-]*)[^\]]*\]/g, (m, c) => `"${c}"`).replace(/\[[^\]]*\]/g, "").replace(/_.|\*./g, "");
  const holes = /[#0?][#0?,]*(?:\.[#0?]*)?(?:E[+-]0+)?|\.[#0?]+/i;
  const words = [];
  const g = f.replace(/"([^"]*)"|\\(.)/g, (m, a, b) => `\u0001${words.push(a ?? b) - 1}\u0002`);
  const back = (s) => s.replace(/\u0001(\d+)\u0002/g, (_, i) => words[i]);
  const shield = g.replace(/\u0001\d+\u0002/g, (m) => "\u0003".repeat(m.length));
  const m = holes.exec(shield);
  if (!m) return back(g).replace("@", String(v));
  const hole = m[0];
  if (shield.includes("%")) n *= 100;
  const tail = /,+$/.exec(hole.split(".")[0])?.[0].length || 0;
  n /= 1000 ** tail;
  let body;
  if (/e/i.test(hole)) body = n.toExponential((/\.([0#?]*)/.exec(hole)?.[1] || "").length).replace("e", "E").replace(/E([+-])(\d)$/, "E$10$2");
  else {
    const [whole, part = ""] = hole.replace(/,+$/, "").split(".");
    const least = part.replace(/[^0]/g, "").length;
    let [a, b = ""] = Number(Math.abs(n).toPrecision(15)).toFixed(Math.min(20, part.length)).split(".");
    while (b.length > least && b.endsWith("0")) b = b.slice(0, -1);
    a = a.replace(/^0+(?=\d)/, "").padStart(whole.replace(/[^0]/g, "").length, "0");
    if (!/0/.test(whole) && a === "0") a = "";
    if (whole.includes(",")) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    body = `${n < 0 && Number(`${a || 0}.${b || 0}`.replaceAll(",", "")) ? "-" : ""}${a}${b ? `.${b}` : ""}`;
  }
  const out = back(g.slice(0, m.index)) + body + back(g.slice(m.index + hole.length));
  return /-/.test(body) && out.indexOf("-") > 0 && !/e/i.test(hole) ? `-${out.replace("-", "")}` : out;
}

// text
function split(line, by) {
  const out = [""];
  let quote = false;
  let deep = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const cell = out.length - 1;
    if (quote && c === '"' && line[i + 1] === '"') out[cell] += line[++i];
    else if (c === '"' && (quote || !out[cell].trim())) quote = !quote;
    else if (c === '"' && out[cell].trimStart()[0] === "=") {
      const end = line.indexOf('"', i + 1);
      out[cell] += line.slice(i, end < 0 ? line.length : end + 1);
      i = end < 0 ? line.length : end;
    } else if (c === by && !quote && !(deep > 0 && out[cell].trimStart()[0] === "=")) {
      out.push("");
      deep = 0;
    } else {
      if (!quote && c === "(") deep++;
      if (!quote && c === ")") deep--;
      out[cell] += c;
    }
  }
  return out;
}

// a quoted cell can hold line breaks
function lines(text) {
  const out = [];
  for (const l of text.split("\n")) {
    const last = out.at(-1);
    if (last !== undefined && open(last) && last.length < 32000) out[out.length - 1] += `\n${l}`;
    else out.push(l);
  }
  return out;
}
const open = (l) => /(^|[,\t])\s*"/.test(l) && !/^\s*\|/.test(l) && (l.match(/"/g) || []).length % 2 === 1;

const cellOf = (text) => {
  let s = text;
  let bold;
  const m = /^\s*\*\*([^*]+)\*\*\s*$/.exec(s);
  if (m) [s, bold] = [m[1], true];
  s = s.replace(/^\s*`([^`]+)`\s*$/, "$1");
  const f = /^\s*=([\s\S]+?)\s*$/.exec(s)?.[1].replace(/\s+→[\s\S]*$/, "");
  return { ...(f ? { f } : typed(s)), ...(bold && { bold }) };
};

export const tidy = (name, used) => {
  const base = name.replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
  let out = base;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base.slice(0, 31 - ` ${n}`.length)} ${n}`;
  used.add(out.toLowerCase());
  return out;
};

export function fromText(text) {
  const sheets = [];
  const used = new Set();
  const all = lines(String(text).replace(/\r\n?/g, "\n").replace(/^\s*```\w*[ \t]*$/gm, ""));
  const spaced = !all.some((l) => /[,\t;|]/.test(l)) && all.filter((l) => /\S {2,}\S/.test(l)).length > 1;
  const by = spaced ? " " : all.some((l) => l.includes("\t") && !/^\s*\|/.test(l)) ? "\t" : all.some((l) => l.includes(",")) || !all.some((l) => l.includes(";")) ? "," : ";";
  const start = (name) => (sheets.push({ name: tidy(name, used), rows: [] }), sheets.at(-1));
  for (let i = 0; i < all.length; i++) {
    const l = all[i];
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(l);
    if (h) {
      start(h[1].replace(/^sheet\s*\d*\s*[:–-]\s*/i, "").replace(/[*`]/g, ""));
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(l)) continue;
    const at = sheets.at(-1) || (l.trim() && start("Sheet1"));
    if (!at || (!l.trim() && !at.rows.length)) continue;
    if (/^\s*\|/.test(l) && isTable(all, i)) {
      const t = table(all, i);
      at.rows.push(...t.rows.map((r) => r.map((c) => cellOf(c.replace(/<br\s*\/?>/gi, "\n")))));
      i = t.end - 1;
    } else at.rows.push(l.trim() ? (/^\s*\|/.test(l) ? columns(l) : spaced ? l.trim().split(/ {2,}/) : split(l, by)).map(cellOf) : []);
  }
  for (const s of sheets) {
    while (s.rows.length && s.rows.at(-1).every((c) => c.v === null && c.f === undefined)) s.rows.pop();
    for (const r of s.rows) while (r.length && r.at(-1).v === null && r.at(-1).f === undefined) r.pop();
  }
  const full = sheets.filter((s) => s.rows.length);
  if (!full.length) throw new Error("There's nothing to put in this sheet. Write its rows as CSV, one line each, with a first row of column names.");
  return full;
}

const quoted = (s) => (/[",\n\t]|^\s|\s$|^#|^```|^\|/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

function plainOf(c) {
  if (!c || c.v === "") return "";
  if (c.err && c.f === undefined) return c.err;
  if (c.f !== undefined) {
    const v = c.err || (c.v === undefined || c.v === null ? "" : show(c.v, isDate(c.fmt) ? c.fmt : ""));
    return `=${c.f}${v === "" ? "" : ` → ${String(v).replace(/\s+/g, " ").slice(0, 60)}`}`;
  }
  if (typeof c.v === "string") return typed(c.v).v === c.v && !/^=/.test(c.v) ? c.v : `'${c.v}`;
  const s = show(c.v, c.fmt);
  if (typeof c.v !== "number") return s;
  const back = typed(s).v;
  // Excel keeps a time to a tiny part of a second, so it never comes back the same
  return back === c.v || (isDate(c.fmt) && Math.abs(back - c.v) < 1e-6) ? s : String(c.v);
}

export function toText(sheets, spots) {
  let out = "";
  sheets.forEach((s, n) => {
    if (n) out += "\n\n";
    out += `# ${s.name}`;
    s.rows.forEach((r, i) => {
      out += "\n";
      const from = out.length;
      out += Array.from({ length: r.length }, (_, k) => quoted(plainOf(r[k]))).join(",");
      spots?.push({ from, to: out.length, sheet: n, row: i });
    });
    if (s.cut) out += `\n(${s.cut.toLocaleString("en-US")} more rows)`;
    if (s.gone) out += `\n(${s.gone.toLocaleString("en-US")} more columns)`;
  });
  return out;
}

// what a formula shows takes after the money or percent cells it's made from
function dress(sheets) {
  const by = new Map(sheets.map((s) => [s.name.toLowerCase(), s]));
  for (let turn = 0; turn < 3; turn++) for (const s of sheets) for (const r of s.rows) for (const c of r) {
    if (c?.f === undefined || c.fmt || /^\s*(COUNT|MATCH|ROWS|LEN|YEAR|MONTH|DAY|WEEKDAY|RANK)/i.test(c.f)) continue;
    const from = refs(c.f).slice(0, 8).map((k) => {
      const [, a, b] = /^([A-Z]+)(\d+)?/.exec(k.v);
      const rows = (k.sheet ? by.get(k.sheet.toLowerCase()) : s)?.rows || [];
      const spot = b ? rows[Number(b) - 1]?.[column(a)] : rows.map((x) => x[column(a)]).find((x) => typeof x?.v === "number");
      return spot?.fmt;
    }).filter(Boolean);
    const cash = from.find((f) => /"[^"]"/.test(f));
    const only = from.length && from.every((f) => f === from[0]) && from[0];
    if (/^\s*(DATE|TODAY|EDATE|EOMONTH)\(/i.test(c.f)) c.fmt = "yyyy-mm-dd";
    else if (/^\s*NOW\(/i.test(c.f)) c.fmt = "yyyy-mm-dd hh:mm";
    else if (cash && /\//.test(c.f) && from.length > 1 && only) c.fmt = undefined;
    else if (cash) c.fmt = /AVERAGE|\/|%/i.test(c.f) && !cash.includes(".") ? cash.replace(/#,##0/g, "#,##0.00") : cash;
    else if (only && !/[*/]/.test(c.f) && !(isDate(only) && /-/.test(c.f))) c.fmt = only;
  }
}

const text = (c) => typeof c?.v === "string" && c.f === undefined;
const full = (c) => !!c && (c.f !== undefined || (c.v !== null && c.v !== undefined));

// which rows are the title, the column names and the total
function shape(rows) {
  const head = rows.slice(0, 6).findIndex((r, i) => r.filter(full).length > 1 && r.filter(full).every(text) && rows[i + 1]?.some(full));
  const titles = head > 0 ? rows.slice(0, head).flatMap((r, i) => (r.filter(full).length === 1 && text(r[0]) ? [i] : [])) : [];
  const last = rows.length - 1;
  const totals = rows.flatMap((r, i) => (i > head && /^\s*((grand|sub|net)[ -]?)?(total|sum)\b/i.test(text(r[0]) ? r[0].v : "") && r.slice(1).some(full) ? [i] : []));
  return { head, titles, totals: totals.length ? totals : last > head + 1 && /average|balance/i.test(text(rows[last][0]) ? rows[last][0].v : "") ? [last] : [] };
}

export function finish(sheets) {
  for (const s of sheets) if (s.rows.length > ROWS || s.rows.some((r) => r.length > COLS)) throw new Error(`An Excel sheet holds up to ${ROWS.toLocaleString("en-US")} rows and ${COLS.toLocaleString("en-US")} columns.`);
  dress(sheets);
  const { wrong, odd } = work(sheets);
  const broken = wrong.filter((w) => w.code === "#ERROR!");
  if (broken.length) throw new Error(`Excel can't read ${broken.length === 1 ? "this formula" : "these formulas"}, so nothing was written: ${broken.slice(0, 5).map((w) => `${w.at} =${w.f}`).join(", ")}. Formulas need the English names and commas, like =SUM(B2:B9).`);
  return { wrong, odd };
}

export function write(sheets, { color = COLOR, font = FONT } = {}) {
  const fmts = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const style = (font, fill, border, fmt, align) => {
    let n = 0;
    if (fmt) n = fmts.includes(fmt) ? fmts.indexOf(fmt) + 164 : fmts.push(fmt) + 163;
    const xf = `<xf numFmtId="${n}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${n ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : "/>"}`;
    const at = xfs.indexOf(xf);
    return at < 0 ? xfs.push(xf) - 1 : at;
  };
  const files = {};
  const names = [];
  sheets.forEach((s, n) => {
    const { head, titles, totals } = shape(s.rows);
    const wide = s.rows.reduce((k, r) => Math.max(k, r.length), 1);
    const right = Array.from({ length: wide }, (_, c) => s.rows.slice(head + 1, head + 60).some((r) => full(r[c])) && s.rows.slice(head + 1, head + 60).every((r) => !full(r[c]) || r[c].f !== undefined || typeof r[c].v === "number"));
    const size = Array.from({ length: wide }, (_, c) => {
      let k = 0;
      s.rows.forEach((r, i) => {
        if (!full(r[c]) || titles.includes(i)) return;
        const t = r[c].err || show(r[c].v, r[c].fmt) || (r[c].none ? "00000000" : "");
        k = Math.max(k, ...t.split("\n").map((x) => x.length * (i === head || totals.includes(i) ? 1.12 : 1)));
      });
      return Math.max(9, Math.min(56, k * 1.08 + 2.5));
    });
    const rows = s.rows.map((r, i) => {
      const cells = r.map((c, k) => {
        if (!full(c) && i !== head && !totals.includes(i)) return "";
        const at = nameOf(i, k);
        const long = typeof c.v === "string" && (c.v.includes("\n") || c.v.length > 54) && !titles.includes(i);
        const st = titles.includes(i) ? style(2, 0, 0) : i === head ? style(3, 2, 1, "", `vertical="center"${right[k] ? ' horizontal="right"' : ""}${long ? ' wrapText="1"' : ""}`) : totals.includes(i) ? style(1, 0, 2, c.fmt) : style(c.bold ? 1 : 0, 0, 0, c.fmt, long ? 'vertical="top" wrapText="1"' : isDate(c.fmt) ? 'horizontal="left"' : "");
        const a = `<c r="${at}"${st ? ` s="${st}"` : ""}`;
        const f = c.f === undefined ? "" : fXml(c.f, at);
        if (c.err) return `${a} t="e">${f}<v>${c.err === "#LOOP!" ? "#REF!" : c.err}</v></c>`;
        if (typeof c.v === "string") return f ? `${a} t="str">${f}<v>${esc(c.v)}</v></c>` : `${a} t="inlineStr"><is><t xml:space="preserve">${esc(c.v.slice(0, 32767))}</t></is></c>`;
        if (typeof c.v === "boolean") return `${a} t="b">${f}<v>${c.v ? 1 : 0}</v></c>`;
        if (typeof c.v === "number") return `${a}>${f}<v>${c.v}</v></c>`;
        return f ? `${a}>${f}</c>` : `${a}/>`;
      }).join("");
      const tall = titles.includes(i) ? ' ht="24" customHeight="1"' : i === head ? ' ht="20" customHeight="1"' : "";
      return cells ? `<row r="${i + 1}"${tall}>${cells}</row>` : "";
    }).join("");
    const freeze = head >= 0 && s.rows.length > head + 2;
    files[`xl/worksheets/sheet${n + 1}.xml`] = `${top}<worksheet xmlns="${S}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${nameOf(Math.max(0, s.rows.length - 1), wide - 1)}"/><sheetViews><sheetView${n ? "" : ' tabSelected="1"'} workbookViewId="0">${freeze ? `<pane ySplit="${head + 1}" topLeftCell="A${head + 2}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>` : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>${size.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData><pageMargins left="0.6" right="0.6" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="${size.reduce((a, b) => a + b, 0) > 95 ? "landscape" : "portrait"}" fitToHeight="0"/></worksheet>`;
    names.push(s.name);
  });
  const face = (sz, more = "", c = "1F2328") => `<font>${more}<sz val="${sz}"/><color rgb="FF${c}"/><name val="${esc(font)}"/><family val="2"/></font>`;
  const ink = deep(color, 0.25);
  files["xl/styles.xml"] = `${top}<styleSheet xmlns="${S}">${fmts.length ? `<numFmts count="${fmts.length}">${fmts.map((f, i) => `<numFmt numFmtId="${i + 164}" formatCode="${esc(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="4">${face(11)}${face(11, "<b/>")}${face(15, "<b/>")}${face(11, "<b/>", ink)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${pale(color)}"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF${pale(color, 0.3)}"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF8C959F"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  files["xl/theme/theme1.xml"] = theme(color, font);
  files["xl/workbook.xml"] = `${top}<workbook xmlns="${S}" xmlns:r="${NS.r}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = rels([...names.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]), [`rId${names.length + 1}`, "styles", "styles.xml"], [`rId${names.length + 2}`, "theme", "theme/theme1.xml"]]);
  return pack("xl/workbook.xml", files, names[0]);
}

// reading
const hex = (c) => {
  const v = attr(c, "rgb");
  return /^[\da-f]{8}$/i.test(v || "") ? v.slice(2) : undefined;
};

function looks(parts) {
  if (!parts["xl/styles.xml"]) return [];
  const st = kid(parse(parts["xl/styles.xml"]()), "styleSheet");
  const own = Object.fromEntries(kids(kid(st, "numFmts"), "numFmt").map((f) => [attr(f, "numFmtId"), attr(f, "formatCode")]));
  const fonts = kids(kid(st, "fonts"), "font").map((f) => ({ b: has(f, "b"), i: has(f, "i"), color: hex(kid(f, "color")), size: Number(attr(kid(f, "sz"), "val")) || 11 }));
  const fills = kids(kid(st, "fills"), "fill").map((f) => attr(kid(f, "patternFill"), "patternType") === "solid" && hex(kid(f, "patternFill", "fgColor")));
  const lines = kids(kid(st, "borders"), "border").map((b) => ["top", "bottom"].filter((k) => attr(kid(b, k), "style")));
  return kids(kid(st, "cellXfs"), "xf").map((x) => {
    const id = attr(x, "numFmtId");
    const side = attr(kid(x, "alignment"), "horizontal");
    return { fmt: own[id] ?? built[id], ...fonts[attr(x, "fontId")], fill: fills[attr(x, "fillId")] || undefined, line: lines[attr(x, "borderId")], side: ["center", "right", "left"].includes(side) ? side : undefined, wrap: attr(kid(x, "alignment"), "wrapText") === "1" };
  });
}

const MOST = 20000;

export function read(parts, most = MOST) {
  const book = parts["xl/workbook.xml"] && kid(parse(parts["xl/workbook.xml"]()), "workbook");
  const loose = book ? [] : Object.keys(parts).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!book && !loose.length) throw new Error("This file is damaged.");
  const rel = links(parts, "xl/workbook.xml");
  const shared = parts["xl/sharedStrings.xml"] ? kids(kid(parse(parts["xl/sharedStrings.xml"]()), "sst"), "si").map(words) : [];
  const xfs = looks(parts);
  const early = ["1", "true"].includes(attr(kid(book, "workbookPr"), "date1904"));
  const listed = book ? kids(kid(book, "sheets"), "sheet").map((s) => ({ title: attr(s, "name"), name: rel[attr(s, ":id")]?.to, state: attr(s, "state") })) : loose.map((name, i) => ({ title: `Sheet ${i + 1}`, name }));
  const sheets = listed.flatMap(({ title, name, state }) => {
    if (!parts[name]) return [];
    const xml = parts[name]();
    const data = kid(parse(xml), "worksheet");
    const lines = kids(kid(data, "sheetData"), "row");
    const rows = [];
    const base = {};
    let gone = 0;
    for (const row of lines) {
      const at = Math.max(rows.length, (Number(attr(row, "r")) || rows.length + 1) - 1);
      if (at >= most) break;
      while (rows.length <= at) rows.push([]);
      const out = rows[at];
      out.el = row;
      for (const c of kids(row, "c")) {
        const k = /^([A-Z]{1,3})\d+$/.exec(attr(c, "r") || "")?.[1];
        const col = k ? column(k) : out.length;
        if (col >= 1000) {
          gone = Math.max(gone, col - 999);
          continue;
        }
        const type = attr(c, "t");
        const v = kid(c, "v")?.text;
        const cell = { el: c, look: xfs[attr(c, "s")] };
        cell.fmt = cell.look?.fmt;
        const f = kid(c, "f");
        if (type === "s") cell.v = shared[Number(v)] ?? "";
        else if (type === "inlineStr") cell.v = words(kid(c, "is"));
        else if (type === "str") cell.v = v ?? "";
        else if (type === "b") cell.v = v === "1";
        else if (type === "e") cell.err = v;
        else cell.v = v === undefined || v === "" ? null : Number(v) + (early && isDate(cell.fmt) ? 1462 : 0);
        if (typeof cell.v === "number" && Number.isNaN(cell.v)) cell.v = v;
        if (f) {
          const id = attr(f, "t") === "shared" && attr(f, "si");
          if (f.text && id) base[id] = { f: f.text, r: at, c: col };
          cell.f = fromFile(f.text || (base[id] ? shift(base[id].f, at - base[id].r, col - base[id].c) : ""));
          if (!cell.f) delete cell.f;
        }
        while (out.length <= col) out.push(null);
        out[col] = cell;
      }
      while (out.length && !full(out.at(-1)) && !out.at(-1)?.err) out.pop();
    }
    const last = lines.length ? Number(attr(lines.at(-1), "r")) || lines.length : 0;
    while (rows.length && !rows.at(-1).length) rows.pop();
    const cols = kids(kid(data, "cols"), "col").map((c) => ({ from: Number(attr(c, "min")) - 1, to: Number(attr(c, "max")) - 1, w: Number(attr(c, "width")) }));
    const merges = [...all(kid(data, "mergeCells"), "mergeCell")].map((m) => attr(m, "ref")).filter((r) => /^[A-Z]{1,3}\d+:[A-Z]{1,3}\d+$/.test(r || "")).slice(0, 2000);
    return [{ name: title || "Sheet", rows, cols, merges, file: name, xml, last, hidden: ["hidden", "veryHidden"].includes(state), ...(last > most && lines.length > most && { cut: last - most }), ...(gone && { gone }) }];
  });
  return { kind: "sheet", sheets };
}

const words = (el) => (el ? [...el.kids.filter((k) => k.name === "t").map((k) => k.text), ...kids(el, "r").map((r) => kid(r, "t")?.text || "")].join("") : "");

function shift(f, dr, dc) {
  return f.split(/("(?:[^"]|"")*")/).map((s, i) => (i % 2 ? s : s.replace(/(?<![\w.$])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w(])/g, (m, a, c, b, r) => `${a}${a ? c : letters(Math.max(0, column(c) + dc))}${b}${b ? r : Math.max(1, Number(r) + dr)}`))).join("");
}

export const at = nameOf;
const twin = (sheets) => sheets.map((s) => ({ name: s.name, rows: s.rows.map((r) => Array.from(r, (c) => c && { v: c.v, f: c.f })) }));

// a script that writes a sheet leaves its formulas without a value
export function fresh(got) {
  const lost = (c) => c?.f !== undefined && !c.err && (c.v === null || c.v === undefined);
  if (!got.sheets.some((s) => s.rows.some((r) => r.some(lost)))) return got;
  const copy = twin(got.sheets);
  work(copy);
  got.sheets.forEach((s, n) => s.rows.forEach((r, i) => r.forEach((c, k) => lost(c) && Object.assign(c, { v: copy[n].rows[i][k].v, late: true }))));
  return got;
}

// edits to a sheet from Excel, cell by cell
export function patch(s, row, before, after, why) {
  const by = ",";
  const rows = lines(after).map((l) => (l.trim() ? split(l, by).map(cellOf) : []));
  const old = split(before, by);
  const now = split(lines(after)[0], by);
  const out = [];
  for (let c = 0; c < Math.max(old.length, now.length); c++) if ((old[c] ?? "") !== (now[c] ?? "")) out.push({ s, r: row, c, cell: rows[0][c] || { v: null } });
  if (rows.length > 1 && row !== s.rows.length - 1) throw new Error(`${why} Rows can only go in at the end of a sheet, so put them after its last row.`);
  rows.slice(1).forEach((r, i) => r.forEach((cell, c) => full(cell) && out.push({ s, r: Math.max(s.rows.length, s.last) + i, c, cell, like: s.rows.at(-1)[c], fresh: true })));
  return out;
}

const fXml = (f, at) => `<f${asArray(f) ? ` t="array" ref="${at}"` : ""}>${esc(toFile(f))}</f>`;

function cellXml(r, c, cell, el) {
  const head = `<c r="${nameOf(r, c)}"${el && attr(el, "s") ? ` s="${esc(attr(el, "s"))}"` : ""}`;
  const f = cell.f === undefined ? "" : fXml(cell.f, nameOf(r, c));
  if (f) return typeof cell.v === "string" ? `${head} t="str">${f}<v>${esc(cell.v)}</v></c>` : typeof cell.v === "boolean" ? `${head} t="b">${f}<v>${cell.v ? 1 : 0}</v></c>` : `${head}>${f}${typeof cell.v === "number" ? `<v>${cell.v}</v>` : ""}</c>`;
  if (cell.v === null || cell.v === undefined) return `${head}/>`;
  if (typeof cell.v === "string") return `${head} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
  return typeof cell.v === "boolean" ? `${head} t="b"><v>${cell.v ? 1 : 0}</v></c>` : `${head}><v>${cell.v}</v></c>`;
}

// numbers that mun worked out the same way as Excel before the edit get their new value too
export function settle(sheets, edits) {
  const copy = twin(sheets);
  work(copy);
  const close = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= Math.abs(b) * 1e-9);
  const known = [];
  sheets.forEach((s, n) => s.rows.forEach((r, i) => r.forEach((c, k) => c?.f !== undefined && kid(c.el, "f") && close(copy[n].rows[i][k].v, c.v) && known.push([n, i, k]))));
  for (const e of edits) {
    const rows = copy[sheets.indexOf(e.s)].rows;
    while (rows.length <= e.r) rows.push([]);
    rows[e.r][e.c] = { v: e.cell.v, f: e.cell.f };
  }
  const { wrong } = work(copy);
  const bad = wrong.filter((w) => w.code === "#ERROR!" && edits.some((e) => e.s.name === w.sheet && nameOf(e.r, e.c) === w.at));
  if (bad.length) throw new Error(`Excel can't read this formula, so nothing was written: ${bad[0].at} =${bad[0].f}. Formulas need the English names and commas, like =SUM(B2:B9).`);
  const out = [];
  const put = (s, from, to, text) => out.push({ file: s.file, from, to, s: text });
  const news = new Map();
  for (const e of edits) {
    const { s, r, c } = e;
    const now = copy[sheets.indexOf(s)].rows[r][c];
    const old = s.rows[r]?.[c];
    if (old?.el) {
      if (attr(kid(old.el, "f"), "t")) throw new Error(`${nameOf(r, c)} shares its formula with other cells, so mun can't change it alone. Do it in Excel, or with a script.`);
      put(s, old.el.start, old.el.end, cellXml(r, c, now, old.el));
    } else {
      const key = `${s.file}:${r}`;
      if (!news.has(key)) news.set(key, { s, r, cells: [] });
      news.get(key).cells.push([c, cellXml(r, c, now, e.like?.el)]);
    }
  }
  const lines = [...news.values()].sort((a, b) => a.r - b.r);
  for (const { s, r, cells } of lines) {
    const row = s.rows[r]?.el;
    cells.sort((a, b) => a[0] - b[0]);
    if (row && !row.shut) {
      for (const [c, xml] of cells) {
        const next = s.rows[r].find((x, i) => i > c && x?.el);
        const to = next ? next.el.start : row.to;
        put(s, to, to, xml);
      }
    } else if (r >= s.last) {
      const data = kid(kid(parse(s.xml), "worksheet"), "sheetData");
      const xml = `<row r="${r + 1}">${cells.map((c) => c[1]).join("")}</row>`;
      if (data.shut) put(s, data.start, data.end, `<sheetData>${xml}</sheetData>`);
      else put(s, data.to, data.to, xml);
    } else throw new Error(`Row ${r + 1} is empty in this sheet, so mun can't write there. Do it with a script.`);
  }
  for (const [n, i, k] of known) {
    const [c, now] = [sheets[n].rows[i][k], copy[n].rows[i][k]];
    const v = kid(c.el, "v");
    if (edits.some((e) => e.s === sheets[n] && e.r === i && e.c === k) || !v || typeof now.v !== typeof c.v || close(now.v, c.v)) continue;
    put(sheets[n], v.at, v.to, esc(typeof now.v === "boolean" ? Number(now.v) : now.v));
  }
  return out;
}

export { shape, full };
