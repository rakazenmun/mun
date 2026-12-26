import * as azure from "./azure.js";
import * as github from "./github.js";
import { gitlab, gitea } from "./hosts.js";
import * as jira from "./jira.js";
import * as linear from "./linear.js";
import * as plane from "./plane.js";
import * as youtrack from "./youtrack.js";
import { add, added } from "./added.js";
import { title } from "./words.js";

export const sources = [github, gitlab, gitea, linear, plane, jira, azure, youtrack];
const gone = { title, closes: () => "" };
export const more = (def) => add(def, sources);
export const of = (id) => (id ? [...sources, ...added()].find((s) => s.id === id) || gone : github);
export const tag = ({ number, key = String(number), tag }) => tag || (/^\d+$/.test(key) ? `#${key}` : key);
export const called = (issue) => (/^#/.test(tag(issue)) ? `Issue ${tag(issue)}` : tag(issue));
export const shown = (issue) => ({ ...issue, place: issue.place || issue.repo, called: called(issue), url: issue.url || github.link(issue) });
export const titled = (issue, to) => of(issue.source).title?.(issue, to) ?? `Fix ${tag(issue)}: ${issue.title}`;

export function pick(text) {
  let guess = null;
  for (const source of [...sources, ...added()]) {
    const at = source.find(text);
    if (at && !at.guess) return { source, at };
    if (at) guess ||= { source, at };
  }
  return guess;
}

export function find(text) {
  const got = pick(text);
  if (got) return got;
  const names = new Intl.ListFormat("en", { type: "disjunction" }).format([...sources, ...added()].map((s) => s.name));
  throw new Error(`Paste a link to an issue in ${names}, like https://github.com/owner/name/issues/42.`);
}
