import { askLine } from "./asks.js";
import { when } from "./left.js";
import { plain } from "./plain.js";

const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);
const cut = (s, most) => (s.length > most ? `${s.slice(0, most).replace(/\s+\S*$/, "")}…` : s);
const stop = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);

// a reply that ends by asking you something isn't a job that's done
export function asksYou(text) {
  const list = plain(text).split(/(?<=[.!?])\s+/);
  const last = list.at(-1);
  if (!/\?["')]*$/.test(last) || /\b(anything|something) else\b/i.test(last)) return "";
  const two = list.slice(-2).join(" ");
  return two.length > 150 ? last : two;
}

// only when it says it did it, since an answer to a question changes no files either
const made = "(fixed|changed|updated|edited|added|created|wrote|written|removed|deleted|renamed|moved|replaced|implemented|refactored|rewrote|rewritten)";
const claim = new RegExp(`(^|[.!:\\n]\\s*)(done|all done|${made})\\b|\\b(i|i've|i have|we|we've|we have) (now |just |also |already |successfully )?${made}\\b|\\b(is|are|has been|have been|should be) (now |all |successfully )?${made}\\b`, "i");
export const claims = (text) => claim.test(plain(text).replace(/’/g, "'"));

const title = (s) => `"${cut(plain(s.replace(/^\(Scheduled\) /, "")).replace(/\.$/, ""), 70)}"`;
const said = (s) => `"${cut(plain(s), 150)}"`;

const words = {
  ask: (r, q) => [askLine(q), `It has waited since ${when(q.at)}.`],
  asks: (r) => [`has a question about ${title(r.job)}`, said(r.asks)],
  plan: (r) => [`has a plan for ${title(r.job)} and waits for your OK`],
  bent: (r) => [`needs you to check ${title(r.job)}`, `${r.line} ${r.note}`],
  race: (r) => ["is over, so pick the copy to keep", title(r.job)],
  pr: (r) => (/^It was \w+$/.test(r.line) ? [`has a ${r.what} that was ${r.line.slice(7)}`] : [`has news on its ${r.what}`, stop(r.line)]),
  error: (r) => [`stopped on ${title(r.job)}`, /^mun closed while/.test(r.line) ? "mun closed while it was working." : stop(r.line || "It hit an error")],
  shut: (r) => [`stopped on ${title(r.job)}`, stop(r.line.replace(`while ${r.name} was`, "while it was"))],
  budget: (r) => [`stopped on ${title(r.job)}`, (r.line || "It's over its budget.").replace(/^Stopped: /, "")],
  limit: (r) => ["is waiting for its limit to reset", r.until ? `It goes on with ${title(r.job)} at ${when(r.until)}.` : ""],
  fail: (r) => [`isn't done with ${title(r.job)}`, r.line],
  long: (r) => [`stopped partway through ${title(r.job)}`, `It used up its ${/\d+ steps/.exec(r.line)?.[0] || "steps"}. Send it a message to keep it going.`],
  loop: (r) => [`got stuck on ${title(r.job)}`, "It did the same thing over and over."],
  silent: (r) => [`stopped on ${title(r.job)} without an answer`],
  debate: (r) => ["is over", [title(r.job), r.line].filter(Boolean).join(". ")],
  pass: (r) => [`finished ${title(r.job)}`, r.line],
  said: (r) => [`wrote back about ${title(r.job)}`, [said(r.said), r.bad ? `Its last command failed: ${cut(r.bad, 60)}` : r.empty ? "No files changed." : r.files.length ? "No test ran on it." : ""].filter(Boolean).join(" ")],
};

const groups = { needs: ["ask", "asks", "plan", "bent", "race"], stuck: ["shut", "error", "budget", "limit", "fail", "long", "loop", "silent"], done: ["pass", "debate"], wrote: ["said"] };
const order = Object.keys(groups);
const good = ["pass", "said", "passed"];

function groupOf(r) {
  if (r.how === "pr") return r.line === "It was merged" ? "done" : "needs";
  return r.missed && good.includes(r.how) ? "stuck" : order.find((g) => groups[g].includes(r.how));
}

// what you dealt with since goes away on its own
function stays(catchup, r, { agents, requests, races = [] }) {
  if (r.how === "debate") return true;
  if (r.how === "race") return races.some((x) => x.id === r.id && x.status === "open");
  if (r.how === "ask") return requests.some((q) => q.id === r.ask);
  const a = agents.find((x) => x.id === r.id);
  return !!a && (["pr", ...good].includes(r.how) || !(a.since > catchup.to));
}

const others = (n) => (n > 1 ? `${n} of its other jobs aren't done.` : n ? "One of its other jobs isn't done." : "");

export function rowsOf(catchup, live) {
  const now = (catchup.rows || []).map((r) => (r.how === "said" && r.asks ? { ...r, how: "asks" } : r)).filter((r) => stays(catchup, r, live));
  const helped = now.filter((r) => good.includes(r.how) && (!r.own || r.how === "passed") && !r.missed);
  const rows = now.filter((r) => words[r.how] && !helped.includes(r)).map((r) => {
    const [text, more = ""] = words[r.how](r, live.requests.find((q) => q.id === r.ask));
    const last = r.jobs > 1 && good.includes(r.how) ? `, the last of ${r.jobs} jobs` : "";
    return { ...r, group: groupOf(r), name: { race: "The race", debate: "The debate" }[r.how] || r.name, text: `${text}${last}.`, more: [more, others(r.missed)].filter(Boolean).join(" ") };
  });
  return {
    rows: rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)),
    busy: now.filter((r) => r.how === "busy" || r.busy).map((r) => r.name),
    helped: helped.map((r) => r.name),
    files: helped.reduce((n, r) => n + r.files.length + r.extra, 0),
  };
}

export const some = (l) => (l.length > 4 ? `${l.slice(0, 3).join(", ")} and ${l.length - 3} more` : both(l));

const verbs = { needs: ["needs you", "need you"], stuck: ["isn't done", "aren't done"], done: ["finished", "finished"], wrote: ["wrote back", "wrote back"] };

export function headline(rows) {
  const parts = order.flatMap((g) => {
    const l = rows.filter((r) => r.group === g).map((r) => r.name);
    return l.length ? [`${l.length > 2 ? l.length : both(l)} ${verbs[g][l.length > 1 ? 1 : 0]}`] : [];
  });
  const n = parts.findIndex((p) => /^\d/.test(p));
  if (n >= 0) parts[n] = parts[n].replace(" ", " agents ");
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}` : parts[0]}.`;
}

export function costLine({ dollars, tokens, plan, guess, most }) {
  if (!tokens) return "";
  if (!dollars) return guess ? "mun doesn't know what it cost." : plan ? "It ran on your plan." : "It was free.";
  return `It cost ${guess ? "about " : ""}${dollars < 0.01 ? "less than $0.01" : `$${dollars.toFixed(2)}`}${most ? `, most of it ${most}` : ""}${plan ? ", and the rest ran on your plan" : ""}.`;
}

export const span = (catchup) => `${when(catchup.from)} to ${when(catchup.to)}`;

export function filesLine({ files, extra }, most = 3) {
  const n = files.length + extra;
  const list = files.slice(0, n > most ? most - 1 : most);
  return `Changed ${list.join(", ")}${n > list.length ? ` and ${n - list.length} more` : ""}`;
}

export { when };
