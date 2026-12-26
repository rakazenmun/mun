import * as github from "./github.js";

export const sources = [github];
export const of = (id) => sources.find((s) => s.id === id) || github;
export const tag = ({ number, key = String(number) }) => (/^\d+$/.test(key) ? `#${key}` : key);
export const titled = (issue, to) => of(issue.source).title?.(issue, to) ?? `Fix ${tag(issue)}: ${issue.title}`;

export function find(text) {
  for (const source of sources) {
    const at = source.find(text);
    if (at) return { source, at };
  }
  throw new Error("Paste a link to a GitHub issue, like https://github.com/owner/name/issues/42.");
}
