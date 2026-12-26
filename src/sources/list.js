import * as azure from "./azure.js";
import * as github from "./github.js";
import * as jira from "./jira.js";
import * as linear from "./linear.js";
import * as plane from "./plane.js";
import * as youtrack from "./youtrack.js";

export const sources = [github, linear, plane, jira, azure, youtrack];
export const of = (id) => sources.find((s) => s.id === id) || github;
export const tag = ({ number, key = String(number) }) => (/^\d+$/.test(key) ? `#${key}` : key);
export const called = (issue) => (/^#/.test(tag(issue)) ? `Issue ${tag(issue)}` : tag(issue));
export const shown = (issue) => ({ ...issue, place: issue.place || issue.repo, called: called(issue), url: issue.url || github.link(issue) });
export const titled = (issue, to) => of(issue.source).title?.(issue, to) ?? `Fix ${tag(issue)}: ${issue.title}`;

export function pick(text) {
  for (const source of sources) {
    const at = source.find(text);
    if (at) return { source, at };
  }
  return null;
}

export function find(text) {
  const got = pick(text);
  if (got) return got;
  const names = new Intl.ListFormat("en", { type: "disjunction" }).format(sources.map((s) => s.name));
  throw new Error(`Paste a link to an issue in ${names}, like https://github.com/owner/name/issues/42.`);
}
