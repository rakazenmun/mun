import { cleaner } from "../bus.js";
import { tidy, veil } from "../shown.js";

const LONG = 100000;
const OUT = 1000;
const MOST = 20000;

export const str = (x) => (typeof x === "string" ? x : "");
const when = (x) => Date.parse(str(x)) || 0;
export const isMap = (x) => !!x && typeof x === "object" && !Array.isArray(x);
export const list = (x) => (typeof x === "string" ? [{ type: "text", text: x }] : Array.isArray(x) ? x.filter(isMap) : []);
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const own = /^\s*\[(?:chat|agents|mun|test|debate)\] /;
const told = /^\s*\[(?:notes|skills)\] /;
const ours = (t) => own.test(t) || (told.test(t) && t.split("\n").some((l) => own.test(l)));

export class Chat {
  constructor(clean = cleaner()) {
    this.wash = (text) => veil(clean(text));
    this.rows = [];
    this.names = {};
    this.calls = new Map();
    this.folder = "";
    this.sid = "";
    this.start = 0;
    this.end = 0;
  }

  put(r, text, at, more) {
    const t = cut(this.wash(str(text).slice(0, LONG + 10000)), LONG).trim();
    if (!t && r !== "tool") return null;
    const row = { r, t, at: at || this.end, ...more };
    this.start ||= row.at;
    this.end = Math.max(this.end, row.at);
    if (r === "user" && ours(t)) this.skip = true;
    if (this.rows.length >= MOST * 1.25) this.rows.splice(0, this.rows.length - MOST);
    this.rows.push(row);
    return row;
  }

  tool(id, name, input, at) {
    const row = this.put("tool", tidy(this.wash(labelOf(input)), 300), at, { k: tidy(this.wash(name || "tool"), 60) });
    if (id) this.calls.set(id, row);
  }

  result(id, text) {
    const row = this.calls.get(id);
    this.calls.delete(id);
    const o = this.wash(cut(str(text).trim(), OUT * 4));
    if (row && o) row.o = cut(o, OUT);
  }

  get title() {
    const { mine, made, sum } = this.names;
    return tidy(this.wash(mine || made || sum || this.rows.find((x) => x.r === "user")?.t || ""), 90);
  }
}

const keys = ["command", "cmd", "file_path", "filePath", "target_file", "targetFile", "relativeWorkspacePath", "relative_workspace_path", "path", "notebook_path", "globPattern", "glob_pattern", "pattern", "searchTerm", "search_term", "query", "url", "target_directory", "targetDirectory", "description", "explanation", "prompt", "skill", "input"];

function labelOf(input) {
  if (typeof input === "string") {
    try {
      const x = JSON.parse(input);
      if (isMap(x)) return labelOf(x);
    } catch {}
    return input.slice(0, 2000);
  }
  if (!isMap(input)) return "";
  const v = keys.map((k) => input[k]).find((x) => (Array.isArray(x) ? x.length : typeof x === "string" && x));
  return Array.isArray(v) ? str(v.at(-1)) : str(v).slice(0, 2000);
}

// claude code
const notes = /<(system-reminder|ide_opened_file|ide_selection|ide_diagnostics)>[\s\S]*?<\/\1>/g;
const inside = (text, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1].trim() || "";

function typed(text) {
  const t = text.replace(notes, "").trim();
  if (/^<(local-command-|bash-std|task-notification|user-memory-input)|^Caveat: The messages below were generated/.test(t)) return "";
  if (/^<command-(name|message)>/.test(t)) return [inside(t, "command-name"), inside(t, "command-args")].filter(Boolean).join(" ");
  if (t.startsWith("<bash-input>")) return `! ${inside(t, "bash-input")}`;
  return t;
}

const pictures = (blocks) => blocks.filter((b) => /image/i.test(str(b.type))).map(() => "[picture]");

export class ClaudeChat extends Chat {
  static wants = /"type":\s?"(?:user|assistant|custom-title|ai-title|summary)"/;
  seen = new Set();

  add(j) {
    if (j.type === "custom-title") this.names.mine = str(j.customTitle);
    if (j.type === "ai-title") this.names.made = str(j.aiTitle);
    if (j.type === "summary") this.names.sum = str(j.summary);
    if (!["user", "assistant"].includes(j.type) || j.isSidechain || j.isMeta) return;
    if (j.uuid && this.seen.has(j.uuid)) return;
    this.seen.add(j.uuid);
    this.folder ||= str(j.cwd);
    this.sid ||= str(j.sessionId);
    const at = when(j.timestamp);
    const blocks = list(j.message?.content);
    const text = blocks.filter((b) => b.type === "text").map((b) => str(b.text));
    if (j.type === "assistant") {
      this.put("agent", text.join("\n\n"), at);
      for (const b of blocks) if (b.type === "tool_use") this.tool(str(b.id), str(b.name), b.input, at);
      return;
    }
    for (const b of blocks) if (b.type === "tool_result") this.result(str(b.tool_use_id), list(b.content).map((x) => str(x.text)).join("\n"));
    if (j.isCompactSummary) return void this.put("note", text.join("\n\n"), at);
    const said = [...text.map(typed), ...pictures(blocks)].filter(Boolean).join("\n\n");
    if (/^\[Request interrupted by user/.test(said)) return;
    this.put("user", said, at);
  }
}

// codex
const setup = /^\s*(?:<(?:environment_context|user_instructions|permissions|turn_aborted|skill|INSTRUCTIONS|user_shell_command|subagent_notification|recommended_plugins|collaboration_mode|multi_agent)|# AGENTS\.md instructions)/;
const asked = /^[\s\S]*## My request for Codex:\s*/;

const printed = (x) => {
  if (Array.isArray(x)) return x.map((b) => str(b?.text)).join("\n");
  if (isMap(x)) return str(x.content) || str(x.output) || printed(x.content_items);
  const s = str(x);
  if (s.startsWith('{"output"')) try {
    return printed(JSON.parse(s));
  } catch {}
  return s.replace(/^Chunk ID: [\s\S]{0,300}?\nOutput:\n/, "");
};

export class CodexChat extends Chat {
  static wants = /"(?:session_meta|response_item|event_msg|compacted|turn_context)"|^\{"(?:id|type)"/;

  both(from, r, text, at) {
    const t = r === "user" ? text.replace(asked, "").trim() : text.trim();
    if (!t) return;
    const twin = this.rows.slice(-8).find((x) => x.r === r && x.raw === t && x.from !== from && x.from !== "both");
    if (twin) return void (twin.from = "both");
    this.put(r, t, at, { from, raw: t });
  }

  add(j) {
    const wrapped = isMap(j.payload);
    const p = wrapped ? j.payload : j;
    const kind = wrapped ? j.type : j.type ? "response_item" : j.id && j.timestamp ? "session_meta" : "";
    const at = when(j.timestamp);
    if (kind === "session_meta") {
      if (this.sid) return;
      this.sid = str(p.id);
      this.folder = str(p.cwd);
      this.start = when(p.timestamp);
      this.end = this.start;
      if (isMap(p.source) || p.thread_source === "subagent") this.skip = true;
    } else if (kind === "turn_context") this.folder ||= str(p.cwd);
    else if (kind === "compacted" && !this.rows.length) this.put("note", p.message, at);
    else if (kind === "event_msg") this.event(p, at);
    else if (kind === "response_item") this.item(p, at);
  }

  event(p, at) {
    if (p.type === "user_message") this.both("event", "user", str(p.message), at);
    if (p.type === "agent_message") this.both("event", "agent", str(p.message), at);
    if (p.type !== "item_completed" || !isMap(p.item)) return;
    const r = { UserMessage: "user", AgentMessage: "agent" }[p.item.type];
    const parts = list(p.item.content);
    if (r) this.both("event", r, [...parts.map((b) => str(b.text)), ...pictures(parts)].filter(Boolean).join("\n\n"), at);
  }

  item(p, at) {
    if (p.type === "message") {
      const kinds = p.internal_chat_message_metadata_passthrough?.content_item_kinds;
      const all = list(p.content);
      const parts = p.role === "user" ? all.filter((b, i) => (str(kinds?.[i]) ? kinds[i].startsWith("user") : !setup.test(str(b.text)))) : all;
      const text = [...parts.map((b) => str(b.text)), ...pictures(parts)].filter(Boolean).join("\n\n");
      if (p.role === "user") this.both("item", "user", text, at);
      if (p.role === "assistant") this.both("item", "agent", text, at);
    } else if (p.type === "function_call") this.tool(str(p.call_id), str(p.name), p.arguments, at);
    else if (p.type === "custom_tool_call") this.tool(str(p.call_id), str(p.name), p.input, at);
    else if (p.type === "local_shell_call") this.tool(str(p.call_id), "shell", p.action, at);
    else if (p.type === "web_search_call") this.tool("", "web_search", p.action, at);
    else if (/_call_output$/.test(str(p.type))) this.result(str(p.call_id), printed(p.output));
  }
}
