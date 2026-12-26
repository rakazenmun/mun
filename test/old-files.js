import fs from "node:fs";
import path from "node:path";

const jsonl = (list) => `${list.map((x) => JSON.stringify(x)).join("\n")}\n`;
const iso = (at, n) => new Date(at + n * 1000).toISOString();

export function put(file, text, at) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (at) fs.utimesSync(file, new Date(at), new Date(at));
  return file;
}

export const ids = (n) => `${String(n).padStart(8, "0")}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;

export function claude({ id = ids(1), at = Date.parse("2026-03-02T10:00:00Z"), cwd = "/work/shop", talk = [], more = [] }) {
  let n = 0;
  const base = () => ({ uuid: `${id}-${n}`, sessionId: id, cwd, version: "2.1.358", isSidechain: false, userType: "external", timestamp: iso(at, n++) });
  const rows = talk.flatMap((x) => {
    if (x.you) return [{ parentUuid: null, type: "user", message: { role: "user", content: x.you }, ...base() }];
    if (x.it) return [{ type: "assistant", message: { id: `msg_${n}`, role: "assistant", content: [{ type: "text", text: x.it }] }, ...base() }];
    if (x.tool) return [
      { type: "assistant", message: { id: `msg_${n}`, role: "assistant", content: [{ type: "tool_use", id: `toolu_${n}`, name: x.tool, input: x.input }] }, ...base() },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n - 1}`, content: x.out }] }, toolUseResult: { stdout: x.out }, ...base() },
    ];
    return [{ ...base(), ...x }];
  });
  return jsonl([
    { type: "api-request-route", provider: "firstParty", sessionId: id },
    { type: "queue-operation", operation: "enqueue", timestamp: iso(at, 0), sessionId: id },
    { type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: ["You are an agent."] }, ...base() },
    ...rows,
    ...more,
  ]);
}

export function codex({ id = ids(2), at = Date.parse("2026-04-05T10:00:00Z"), cwd = "/work/api", talk = [], more = [], source = "cli" }) {
  let n = 0;
  const line = (type, payload) => ({ timestamp: iso(at, n), ordinal: n++, type, payload });
  const said = (role, text) => ({ type: "message", id: `msg_${n}`, role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] });
  return jsonl([
    line("session_meta", { id, timestamp: iso(at, 0), cwd, originator: "codex_cli_rs", cli_version: "0.180.0", source, model_provider: "openai" }),
    line("response_item", said("developer", "You are Codex.")),
    line("response_item", said("user", `<environment_context>\n  <cwd>${cwd}</cwd>\n</environment_context>`)),
    line("turn_context", { cwd, model: "gpt-6.2-sol" }),
    ...talk.flatMap((x) => {
      if (x.you) return [line("response_item", said("user", x.you)), line("event_msg", { type: "item_completed", item: { type: "UserMessage", id: "u", content: [{ type: "text", text: x.you }] } })];
      if (x.it) return [line("event_msg", { type: "item_completed", item: { type: "AgentMessage", id: "a", content: [{ type: "Text", text: x.it }] } }), line("response_item", said("assistant", x.it))];
      const call = `call_${n}`;
      return [line("response_item", { type: "function_call", name: x.tool, call_id: call, arguments: JSON.stringify(x.input) }), line("response_item", { type: "function_call_output", call_id: call, output: `Chunk ID: 37ed9e\nWall time: 0.0001 seconds\nProcess exited with code 0\nOutput:\n${x.out}` })];
    }),
    ...more,
  ]);
}

export const claudeAt = (home, id, folder = "-work-shop") => path.join(home, ".claude", "projects", folder, `${id}.jsonl`);
export const codexAt = (home, id, end = "") => path.join(home, ".codex", "sessions", "2026", "04", "05", `rollout-2026-04-05T10-00-00-${id}.jsonl${end}`);
