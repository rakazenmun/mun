import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { put } from "./old-files.js";

export const uid = (n) => `${String(n).padStart(8, "0")}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;

function table(file, wal) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (wal) db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
  db.exec("CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB); CREATE TABLE IF NOT EXISTS cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
  return { db, set: (t, key, v) => db.prepare(`INSERT INTO ${t} VALUES (?, ?)`).run(key, typeof v === "string" ? v : JSON.stringify(v)) };
}

const bubble = (x, at) => {
  const base = { _v: 3, bubbleId: "", createdAt: new Date(at).toISOString(), richText: "", codeBlocks: [], context: { fileSelections: [] }, tokenCount: { inputTokens: 0, outputTokens: 0 } };
  if (x.you !== undefined) return { ...base, type: 1, text: x.you, ...x.more };
  if (x.it !== undefined) return { ...base, type: 2, text: x.it, ...x.more };
  if (x.hm) return { ...base, type: 2, text: "", capabilityType: 30, thinking: { text: x.hm } };
  return { ...base, type: 2, text: "", capabilityType: 15, toolFormerData: { tool: 15, name: x.tool, status: "completed", toolCallId: `call_${x.tool}_${at}`, rawArgs: JSON.stringify(x.input), params: JSON.stringify(x.params || x.input), result: JSON.stringify(x.out) } };
};

// kinds: rows is one row per message, inline is the older form with all in one
export function addChat(kv, { id, name, folder, at = Date.parse("2026-05-02T10:00:00Z"), talk, kind = "rows", more = {} }) {
  const all = talk.map((x, i) => ({ ...bubble(x, at + i * 1000), bubbleId: `${id.slice(0, 8)}-${i}` }));
  const head = { _v: 13, composerId: id, ...(name && { name }), createdAt: at, lastUpdatedAt: at + all.length * 1000, status: "completed", unifiedMode: "agent", isAgentic: true };
  if (folder) head.workspaceIdentifier = { id: "ws", uri: { fsPath: folder, external: pathToFileURL(folder).href, path: folder, scheme: "file" } };
  if (kind === "inline") kv("cursorDiskKV", `composerData:${id}`, { ...head, _v: 1, conversation: all, ...more });
  else {
    kv("cursorDiskKV", `composerData:${id}`, { ...head, conversationMap: {}, fullConversationHeadersOnly: all.map((b) => ({ bubbleId: b.bubbleId, type: b.type })), ...more });
    for (const b of all) kv("cursorDiskKV", `bubbleId:${id}:${b.bubbleId}`, b);
  }
}

export const mainDb = (user) => path.join(user, "globalStorage", "state.vscdb");

export function cursor(user, { chats = [], items = {}, spaces = {}, wal = false, keep = false } = {}) {
  const main = table(mainDb(user), wal);
  for (const c of chats) addChat(main.set, c);
  main.set("ItemTable", "cursorAuth/accessToken", "cursor-sign-in-0123456789abcdef");
  for (const [k, v] of Object.entries(items)) main.set("ItemTable", k, v);
  for (const [id, { folder, items: mine = {} }] of Object.entries(spaces)) {
    const dir = path.join(user, "workspaceStorage", id);
    put(path.join(dir, "workspace.json"), JSON.stringify({ folder: pathToFileURL(folder).href }));
    const one = table(path.join(dir, "state.vscdb"));
    for (const [k, v] of Object.entries(mine)) one.set("ItemTable", k, v);
    one.db.close();
  }
  if (keep) return main;
  main.db.close();
}

export const logOf = (talk) => `${talk.map((x) => JSON.stringify(x.you ? { role: "user", message: { content: [{ type: "text", text: `<timestamp>Monday</timestamp>\n<user_query>\n${x.you}\n</user_query>` }] } } : x.it ? { role: "assistant", message: { content: [{ type: "text", text: x.it }] } } : x.tool ? { role: "assistant", message: { content: [{ type: "tool_use", name: x.tool, input: x.input }] } } : x)).join("\n")}\n`;
export const logAt = (home, project, id) => path.join(home, ".cursor", "projects", project, "agent-transcripts", id, `${id}.jsonl`);
