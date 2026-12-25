import { seen } from "../../web/asks.js";

const wide = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;
const thin = /[\p{Mn}\p{Me}\p{Cf}]/u;

const size = (c) => (c >= " " && c <= "~" ? 1 : thin.test(c) ? 0 : wide.test(c) ? 2 : 1);
export const width = (s) => [...s].reduce((n, c) => n + size(c), 0);

export const safe = (s) => seen(s).replace(/\t/g, "  ");
export const flat = (s) => safe(s).replace(/\s*\n\s*/g, " ");

export function cut(s, most) {
  if (width(s) <= most) return s;
  let out = "";
  let n = 1;
  for (const c of s) {
    if ((n += size(c)) > most) break;
    out += c;
  }
  return `${out}…`;
}

export function wrap(line, most) {
  const rows = [];
  let row = "";
  let n = 0;
  const push = () => {
    rows.push(row);
    row = "";
    n = 0;
  };
  for (const word of line.match(/ +|[^ ]+/g) || [""]) {
    const w = width(word);
    if (n + w <= most) {
      row += word;
      n += w;
      continue;
    }
    if (word[0] === " ") {
      push();
      continue;
    }
    if (n && w <= most) push();
    for (const c of word) {
      if (n + size(c) > most) push();
      row += c;
      n += size(c);
    }
  }
  rows.push(row);
  return rows;
}

export const spaced = (s) => s.replace(/ {12,}/g, (x) => ` (${x.length} spaces) `).replace(/\n(?: *\n){3,}/g, (x) => `\n(${x.split("\n").length - 2} empty lines)\n`);

export const inert = (s) => s.replace(/^(\s*):(?=:)/, "$1: ").replace(/#(?=#\w*\[)/g, "# ");

export const json = (x) => JSON.stringify(x).replace(/#(?=#\w*\[)/g, "\\u0023").replace(/[\x7f-\x9f\xad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e0fff}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));

export function money(b) {
  const spent = `${b.known ? "" : "~"}${b.dollars < 0.01 ? "<$0.01" : `$${b.dollars.toFixed(2)}`}`;
  const all = b.input + b.output;
  const tokens = all >= 1e6 ? `${(all / 1e6).toFixed(1)}M` : all >= 1e3 ? `${Math.round(all / 1e3)}k` : String(all);
  return `${{ free: "Free", plan: "In your plan" }[b.pay] || (b.dollars ? spent : b.known ? "$0" : "Price unknown")}, ${tokens} tokens`;
}

export function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}
