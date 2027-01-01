const bad = /[\0-\x08\x0b-\x1f\x7f-\x9f]/g;
const hidden = /[\xad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}]/gu;

// what a terminal says by itself when a program asks it something
export const answer = /^(?:\x1b(?:\[[?>=]?[\d;]*\$?[cnRtyu]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|P[^\x1b]*(?:\x1b\\)?))+$/;

export const clean = (text) => String(text ?? "").replace(/\r\n?/g, "\n").replace(bad, "").replace(/\n+$/, "");

export function odd(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(hidden)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ hid: true, text: `U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}` });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

export const together = (text) => clean(text).split("\n").map((l) => l.trimEnd()).join("\n").replace(hidden, "").trim();

export function quote(text, from) {
  const long = text.length > 20000;
  return `From ${from}${long ? ", the last part of it" : ""}:\n\`\`\`\n${text.slice(-20000).replaceAll("```", "'''")}\n\`\`\``;
}
