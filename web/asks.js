import { md } from "./md.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const hidden = /[\0-\x08\x0b-\x1f\x7f-\x9f\xad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]|[\ufe00-\ufe0f]{2,}|(?<![^\0-\x7f])[\u200c\u200d\ufe00-\ufe0e]|(?<![^\0-\x7f])\ufe0f(?!\u20e3)|(?<![\u1800-\u18af])[\u180b-\u180d\u180f]|[\u200c\u200d](?![^\0-\x7f])/gu;
const swap = (s, show) => s.replace(hidden, (all) => [...all].map((c) => show(c.codePointAt(0).toString(16))).join(""));
export const seen = (s) => swap(String(s ?? "").replace(/\r\n/g, "\n"), (c) => `\\u{${c}}`);
export const isOdd = (s) => s.search(hidden) >= 0;
export const odd = (s) => swap(esc(s), (c) => `<span class="odd" title="Hidden character">U+${c.toUpperCase().padStart(4, "0")}</span>`);
const signs = { add: ["+", "New"], edit: ["~", "Changed"], gone: ["−", "Deleted"], "+": ["+", "Added"], "-": ["-", "Removed"] };
export const sign = (how) => `<span class="sign">${signs[how] ? `<span aria-hidden="true">${signs[how][0]}</span><span class="sr"> ${signs[how][1]} </span>` : how}</span>`;
export const unhide = (r) => ({ ...r, target: seen(r.target), detail: seen(r.detail), reason: seen(r.reason), ...(r.command && { command: seen(r.command) }), ...(r.guide && { guide: { ...r.guide, at: seen(r.guide.at), ...(r.guide.name && { name: seen(r.guide.name) }), ...Object.fromEntries(["files", "far", "left"].filter((k) => r.guide[k]).map((k) => [k, r.guide[k].map(seen)])) } }) });

// the others ask about a command that already ran or that you picked
export const canEdit = (r) => r.kind === "command" && !r.test && (!r.act || r.act === "box not ready");

// a sign-in and anything sent on a site are for the person alone, each time
export const theirs = (r) => ["press", "signin"].includes(r.kind);
export const each = (r) => theirs(r) || r.kind === "boss";

export function askLine(r) {
  if (r.kind === "web") return `wants to reach ${r.target}`;
  if (r.kind === "signin") return `needs you on ${r.target}`;
  if (r.kind === "press") return `wants to ${r.act} on ${r.target}`;
  const at = r.repo ? ` in ${r.repo}` : "";
  if (r.test) return r.repo ? `has a copy of ${r.repo} ready to test` : "has a copy ready to test";
  if (r.act === "setup") return "wants to run your setup command again, because the repo changed what it does";
  if (r.kind === "command") return r.act === "no walls" ? `wants to run a command${at} without the wall` : r.act === "internet" ? `wants internet for a command${at}` : `wants to run a command${at}${r.act ? " on this computer" : ""}`;
  if (r.kind === "plan") return "has a plan for you to check";
  if (r.guide?.skill === "about") return `wants to see ${r.guide.own ? "your" : "this project's"} ${r.guide.news ? "new " : ""}${r.guide.n === 1 ? "skill" : "skills"}`;
  if (r.guide?.skill === "file") return `wants to read a file of ${r.guide.name}`;
  if (r.guide?.skill) return `wants to use /${r.guide.name}`;
  if (r.kind === "guide") return `wants to follow ${r.target}`;
  if (["mcp", "plugin"].includes(r.kind)) return `wants to use ${r.target}`;
  if (r.kind === "server") return `is using ${r.server}, which ${{ reach: `wants to reach ${r.target}`, internet: "wants to use the internet", "no walls": "needs to run without the wall", write: "wants to change this" }[r.act] || "wants to read this"}`;
  if (r.kind === "text") return `wrote a ${r.target} call in its text`;
  if (r.kind === "boss") return { start: `wants to start ${r.target}`, tell: `wants to tell ${r.target} something`, stop: `wants to stop ${r.target}`, wait: `wants the answers of ${r.target}` }[r.act];
  if (r.kind === "helper") return `wants to make a helper called ${r.detail}`;
  if (r.kind === "rule") return `wants to ${r.detail}`;
  if (r.kind === "open") return `wants to open ${r.detail?.split("\n").length === 1 ? "a link" : "links"} in your browser`;
  if (r.git) return "wants to change git's own files";
  if (/^let a command /.test(r.detail)) return `wants to ${r.detail}`;
  return `wants to ${r.detail || "use a path"} outside its folder`;
}

export function wallNotes(r) {
  if (theirs(r)) return [];
  if (r.kind === "web" && r.command) return ["The command waits while you decide."];
  if (r.kind === "server") return [r.act === "no walls" ? `If you allow this, ${r.server} runs with your full access.` : `If you allow this, ${r.server} starts again and the tool runs once more.`];
  if (r.command) return ["The wall stopped the command here. If you allow this, it runs again."];
  if (r.kind !== "command") return [];
  if (r.act === "internet") return ["If you allow this, it runs again with internet."];
  const box = r.act === "box not ready" && "Its box is still setting up, so this runs on this computer, not in the box.";
  const reach = r.walled ? `${r.walled.wide ? "Its folder is your home folder, so it can change most files there, but not read your keys or browser data." : `It can only change files in ${r.walled.home ? "your agents' folders" : `its folder${r.walled.many ? "s" : ""}`}, and it can't read ${r.walled.home ? "your keys or browser data" : "the rest of your home folder"}.`}${r.walled.repo ? ` It can read the repo ${r.walled.many ? "each" : "its"} folder is in.` : ""} ${{ any: "It can use the internet.", ask: "mun asks before it goes to a new site.", off: "It has no internet." }[r.walled.net]}` : r.act === "no walls" ? "The wall stopped it. If you allow this, it runs again with your access, so it can reach outside the folder." : r.test ? "" : "It runs with your access, so it can reach outside the folder.";
  const read = r.act === "setup" && r.detail;
  const again = r.again === "wall" ? "You always allow this behind the wall, but the wall is off now, so mun asks again." : r.again && "You always allow this, but what it runs in package.json changed since then, so mun asks again.";
  return [box, reach, read, again].filter(Boolean);
}

const some = (all) => (all.length > 4 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0]);

export const guideNotes = ({ guide: g }) => [
  g.changed && (g.by ? `${g.by} changed it since you allowed it.` : "It changed since you allowed it."),
  !g.changed && g.by && (g.skill === "about" ? `${g.by} wrote or changed one of these.` : `${g.by} wrote this file.`),
  g.far?.length > 0 && `${some(g.far)} ${g.far.length > 1 ? "aren't" : "isn't"} in git, so mun reads ${g.far.length > 1 ? "them" : "it"} from your own folder.`,
  g.left?.length > 0 && `Not in here: ${some(g.left)}. Cursor only uses ${g.left.length > 1 ? "them" : "it"} when you mention ${g.left.length > 1 ? "them" : "it"}.`,
  g.more && "The file is longer than this. Agents only get the part you see.",
  g.hid && "It had hidden characters, so mun took them out.",
  g.tools && "It lists tools to use without asking. mun ignores that and asks as usual.",
  g.files?.length > 0 && `Agents can also read its other files: ${g.files.slice(0, 8).join(", ")}${g.files.length > 8 ? ` and ${g.files.length - 8} more` : ""}.`,
].filter(Boolean);

export function freeLine(r) {
  if (r.kind === "web") return ["Read from and send data to", r.target];
  if (r.kind === "command") return [r.walled ? `Run this in ${r.repo || "the folder"}` : `Run this ${r.repo ? `in ${r.repo} ` : ""}on your computer`, r.target];
  if (r.kind === "open") return ["Open links in your browser to", r.target];
  if (r.kind === "helper") return ["Make more agents", ""];
  if (["mcp", "plugin"].includes(r.kind)) return ["Use the tool", r.target];
  return [`Use ${r.kind}`, r.target];
}

export function askParts(e) {
  return {
    line: askLine(e),
    what: ["path", "command", "open", "rule"].includes(e.kind) || (e.kind === "server" && ["read", "write"].includes(e.act)) ? e.target : "",
    plan: e.kind === "plan" ? e.detail : "",
    ...(e.kind === "boss" && { what: e.detail || "" }),
    more: [e.was && `You changed it from: ${e.was}`, e.reason && `Reason: ${e.reason}`, e.why && `${e.kind === "plan" ? "Change" : "Denied because"}: ${e.why}`].filter(Boolean),
    answer: e.answer[0].toUpperCase() + e.answer.slice(1),
    no: ["denied", "not yet", "stopped", "not used", "turned off"].includes(e.answer),
  };
}

export function askHtml(e, name) {
  const p = askParts(e);
  return `<div class="ev-ask${p.no ? " no" : ""}"><div class="line"><span><b>${esc(name)}</b> ${esc(p.line)}</span><span class="r">${esc(p.answer)}</span></div>${p.what ? `<div class="mono">${odd(p.what)}</div>` : ""}${p.plan ? `<div class="md">${md(p.plan)}</div>` : ""}${p.more.map((m) => `<div class="sub">${odd(m)}</div>`).join("")}</div>`;
}
