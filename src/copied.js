import path from "node:path";
import { real, grab } from "./tools.js";

const strings = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
const LEAST = 10;

// a small model made a test pass by writing "20 requests a day" from the test into the code
export function copied(folder, edits, tests) {
  const top = real(folder);
  let text = "";
  for (const t of tests) {
    try {
      text += grab({ full: path.join(top, t), show: t }, 1e6).toString("utf8").replace(/\\(?=[^\w\s])/g, "");
    } catch {}
  }
  if (!text) return "";
  for (const e of edits) {
    if (tests.includes(e.rel ?? e.show)) continue;
    const had = new Set(String(e.was || "").split("\n"));
    const added = String(e.now || "").split("\n").filter((l) => !had.has(l)).join("\n");
    for (const [, a, b, c] of added.matchAll(strings)) {
      for (const part of (a ?? b ?? c).split(/\$\{[^}]*\}/)) {
        const bit = part.replace(/^[\s.,:;!?]+|[\s.,:;!?]+$/g, "");
        if (/\d/.test(bit) && bit.length >= LEAST && !String(e.was || "").includes(bit) && text.includes(bit)) return bit.slice(0, 80);
      }
    }
  }
  return "";
}
