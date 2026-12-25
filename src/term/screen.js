import { cut, flat, inert, safe, width, wrap } from "./text.js";

export function screen(out, { live, color }) {
  let foot = "";
  let on = false;
  let due = null;
  const cols = () => Math.max(20, Math.min(out.columns || 80, 400));

  const raw = (x) => (x?.raw !== undefined ? x.raw : flat(x ?? ""));
  const style = (a, b) => (x) => ({ raw: color ? `\x1b[${a}m${raw(x)}\x1b[${b}m` : raw(x) });
  const t = (parts, ...xs) => ({ raw: parts.reduce((s, p, i) => s + raw(xs[i - 1]) + p) });
  const paint = { bold: style(1, 22), dim: style(2, 22), red: style(31, 39), green: style(32, 39), yellow: style(33, 39), blue: style(36, 39) };

  const wipe = () => {
    if (on) out.write("\r\x1b[2K");
    on = false;
  };
  const show = () => {
    due = null;
    wipe();
    if (foot) out.write(foot);
    on = !!foot;
  };
  const later = () => {
    if (live) due ||= setImmediate(show);
  };
  const print = (x = "") => {
    wipe();
    out.write(`${live ? raw(x) : inert(raw(x))}\n`);
    later();
  };
  const bottom = (text, look = (x) => x) => {
    const was = foot;
    foot = text ? `  ${raw(look({ raw: cut(flat(text), cols() - 3) }))}` : "";
    if (foot !== was) later();
  };
  const block = (text, lead = "", look = (x) => x) => {
    const rows = safe(text).split("\n").flatMap((l) => (live ? wrap(l, cols() - width(lead) - 1) : [l]));
    for (const r of rows) print({ raw: `${lead}${raw(look({ raw: r }))}`.trimEnd() });
    return rows.length;
  };
  const item = (mark, text) => {
    const rows = live ? wrap(flat(text), cols() - 5) : [flat(text)];
    rows.forEach((r, i) => print({ raw: i ? `    ${r}` : `  ${raw(mark)} ${r}` }));
  };
  const head = (text, look = (x) => x) => {
    const rows = live ? wrap(flat(text), cols() - 3) : [flat(text)];
    rows.forEach((r, i) => print({ raw: `${i ? "  " : ""}${raw(look({ raw: r }))}` }));
  };
  const close = () => {
    clearImmediate(due);
    foot = "";
    wipe();
  };
  return { t, ...paint, print, bottom, block, item, head, close, cols, rows: () => out.rows || 24, live };
}
