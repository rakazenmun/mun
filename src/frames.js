import fs from "node:fs";
import path from "node:path";
import { real, grab } from "./tools.js";
import { within } from "./store.js";
import { clean } from "./bus.js";

const MOST = 3;
const frame = /(?:file:\/\/)?((?:[A-Za-z]:)?[^\s'"`(),:]+\.\w{1,5})(?::|", line |\()(\d+)/g;

function code(file, show, n) {
  if (fs.lstatSync(file).size > 2e6) return "";
  const lines = clean(grab({ full: file, show }).toString("utf8")).split("\n");
  if (!lines[n - 1]?.trim()) return "";
  const from = Math.max(1, n - 2);
  return lines.slice(from - 1, n + 1).map((l, i) => `${from + i}: ${l.slice(0, 200)}`).join("\n");
}

// the lines a failure points at, so the agent doesn't spend a step on each
export function pointed(folder, text, shut) {
  const top = real(folder);
  const found = new Map();
  for (const line of text.split("\n")) {
    if (/^\s*location:/.test(line)) continue;
    for (const [, p, n] of line.matchAll(frame)) {
      const file = path.resolve(top, p);
      const show = path.relative(top, file).split(path.sep).join("/");
      const id = `${show}:${n}`;
      if (found.has(id) || !within(top, file) || /(^|\/)(node_modules|\.git)\//.test(show) || shut?.(show)) continue;
      try {
        const got = real(file) === file && code(file, show, Number(n));
        if (got) found.set(id, `${show}\n${got}`);
      } catch {}
    }
  }
  const all = [...found.values()];
  return (all.length > MOST ? [...all.slice(0, MOST - 1), all.at(-1)] : all).join("\n");
}
