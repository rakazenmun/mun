import { apps } from "./list.js";
import { acp } from "./acp.js";

const made = new Map();
const own = "mun_";
const acts = ["read", "edit", "delete", "move", "search", "execute", "fetch"];

const words = (x) => (typeof x === "string" ? [x] : Object.values(x || {}).flatMap(words));

// names come as mcp__mun__mun_read_file, mun_read_file(path: a) and so on, and a title can change on the way
function allows(s, { toolCallId: id, title = "", kind, _meta }) {
  const was = s.seen.get(id) || {};
  const now = { kind: kind || was.kind, ours: was.ours };
  const named = (text, loose) => {
    const at = /^[\w.:/-]*?mun_([a-z_]+)(?=$|[ (:])/.exec(text);
    return !!at && s.tools.some((t) => t.name === at[1]) && (loose || at[0] === text);
  };
  if (named(title, now.kind) || words(_meta).some((x) => named(x))) now.ours = true;
  s.seen.set(id, now);
  return !!now.ours && !acts.includes(now.kind);
}

function lead(s) {
  const note = s.tools.length ? `Your tools are the ones whose names have ${own} in them. They are called read_file, write_file and so on below. mun turns down every other tool, so don't use your own.` : "You have no tools. Answer in plain text.";
  return `[mun] Your instructions:\n\n${[s.system, note].filter(Boolean).join("\n\n")}\n\n[mun] The chat starts here.`;
}

export function plug(id) {
  if (!made.has(id)) made.set(id, acp({
    id,
    prefix: own,
    lead,
    allows,
    bad: (s, u) => acts.includes(s.seen.get(u.toolCallId).kind),
    run: () => ({ args: apps[id].args, env: { GEMINI_CLI_TRUST_WORKSPACE: "true" } }),
    servers: (s, { url, headers }) => (s.tools.length ? [{ type: "http", name: "mun", url, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) }] : []),
    plan: () => !!apps[id].paid,
    tally: (s, u) => ({ input: u.inputTokens || 0, cached: u.cachedReadTokens || 0, written: u.cachedWriteTokens || 0, output: u.outputTokens || 0 }),
  }));
  return made.get(id)();
}

export const unplug = (id) => made.delete(id);
