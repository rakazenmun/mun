import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Chat, isMap, list, str } from "./apps.js";
import { borrow, sizeText } from "./copy.js";
import { cursorHome, inside, isDir, isFile, json, pathOf, userDir, workspaces } from "./homes.js";
import * as logs from "./files.js";

const KV = "cursorDiskKV";
const ITEMS = "ItemTable";
const TABS = "workbench.panel.aichat.view.aichat.chatdata";
const RULES = "aicontext.personalContext";
const FAT = 2e9;
const breathe = () => new Promise((r) => setImmediate(r));

const parse = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return undefined;
  }
};

export function time(x) {
  const n = typeof x === "number" ? x : /^\d+$/.test(str(x)) ? Number(x) : Date.parse(str(x));
  return n > 1e12 && n < 1e13 ? n : 0;
}

// words
const boxes = /<(attached_files|open_and_recently_viewed_files|system[_-]reminder|timestamp|user_info|project_layout|rules|always_applied_workspace_rules|agent_transcripts|agent_skills|cursor_rules_context|additional_data|git_status|image_files|external_links|manually_attached_skills|user_rules)>[\s\S]*?<\/\1>/g;

export function asked(text) {
  const own = [...text.matchAll(/<user_query>([\s\S]*?)<\/user_query>/g)].map((m) => m[1].trim());
  return (own.length ? own.join("\n\n") : text.replace(boxes, "")).trim();
}

const shows = ["output", "contents", "content", "stdout", "text", "result", "error"];

function came(raw) {
  const x = typeof raw === "string" ? parse(raw) ?? raw : raw;
  if (typeof x === "string") return x;
  if (!isMap(x)) return Array.isArray(x) ? list(x).map((b) => str(b.text)).join("\n") : "";
  const hit = shows.map((k) => x[k]).find((v) => (typeof v === "string" ? v : isMap(v) || Array.isArray(v)));
  return hit === undefined ? "" : came(hit);
}

// one chat from the database
export class CursorChat extends Chat {
  constructor(clean, about = {}) {
    super(clean);
    this.sid = about.id || "";
    this.folder = about.folder || "";
    this.names.mine = about.name;
  }

  bubble(b, at) {
    if (!isMap(b)) return;
    const t = b.timingInfo || {};
    const when = [b.createdAt, t.clientRpcSendTime, t.clientStartTime, t.clientSettleTime, t.clientEndTime].map(time).find(Boolean) || this.end || at;
    if (b.type === 1) {
      const pics = (Array.isArray(b.images) ? b.images : []).slice(0, 20).map(() => "[picture]");
      return void this.put("user", [asked(str(b.text) || str(b.content)), ...pics].filter(Boolean).join("\n\n"), when);
    }
    if (b.type !== 2) return;
    this.put("agent", str(b.text) || str(b.content), when);
    const tool = b.toolFormerData;
    if (!isMap(tool) || !str(tool.name)) return;
    const id = str(tool.toolCallId) || `${this.rows.length}`;
    this.tool(id, str(tool.name), [tool.params, tool.rawArgs].map((x) => (typeof x === "string" ? parse(x) : x)).find((x) => isMap(x) && Object.keys(x).length) || str(tool.rawArgs), when);
    this.result(id, came(tool.result));
  }
}

// a log of the agent window or the terminal app
export class CursorLog extends Chat {
  static wants = /"role":\s?"(?:user|assistant)"/;

  add(j) {
    if (!["user", "assistant"].includes(j.role) || j.isSidechain) return;
    const at = time(j.timestamp);
    const blocks = list(j.message?.content);
    const text = blocks.filter((b) => b.type === "text").map((b) => str(b.text)).join("\n\n");
    if (j.role === "user") return void this.put("user", [asked(text), ...blocks.filter((b) => /image/i.test(str(b.type))).map(() => "[picture]")].filter(Boolean).join("\n\n"), at);
    this.put("agent", text, at);
    for (const b of blocks) if (["tool_use", "tool-call"].includes(b.type)) this.tool("", str(b.name) || str(b.toolName), b.input ?? b.args, at);
  }
}

// folders
const uriOf = (x) => (isMap(x) ? pathOf(str(x.fsPath) || str(x.external) || str(x.path)) : pathOf(str(x)));
const folderOf = (d, known) => (isMap(d.workspaceIdentifier) && (uriOf(d.workspaceIdentifier.uri) || known.get(d.workspaceIdentifier.id))) || uriOf(d.workspaceUri);

const nameIn = (dir) => dir.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (m, d) => d.toLowerCase()).replace(/^\/+|\/+$/g, "").replace(/[^A-Za-z0-9]+/g, "-");

// chats in the main database
const heads = (d) => [d.fullConversationHeadersOnly, d.conversation].map((x) => (Array.isArray(x) ? x.filter((h) => isMap(h) && (h.type === 1 || h.type === 2)) : [])).find((x) => x.length) || [];
const helper = (id, d) => /^task[-_]/.test(id) || isMap(d.subagentInfo) || d.isBestOfNSubcomposer === true;

function whole(db, id, n) {
  const d = parse(db.get(KV, `composerData:${id}`));
  if (!isMap(d)) throw new Error("broken");
  const inline = new Map((Array.isArray(d.conversation) ? d.conversation : []).filter(isMap).map((b) => [b.bubbleId, b]));
  const map = isMap(d.conversationMap) ? d.conversationMap : {};
  let left = n || Infinity;
  return function* () {
    for (const h of heads(d)) {
      if (n && h.type !== 1) continue;
      const b = parse(db.get(KV, `bubbleId:${id}:${h.bubbleId}`)) || (Object.hasOwn(map, h.bubbleId) && map[h.bubbleId]) || inline.get(h.bubbleId) || (h.text !== undefined && h);
      if (!isMap(b)) continue;
      yield { ...b, type: h.type };
      if (--left <= 0) return;
    }
  };
}

async function composers(db, known, hints) {
  const out = [];
  let big = 0;
  let odd = 0;
  let n = 0;
  for (const key of db.keys(KV, "composerData")) {
    if (++n % 20 === 0) await breathe();
    const id = key.slice(13);
    const raw = db.get(KV, key);
    if (raw === null) {
      big++;
      continue;
    }
    const d = parse(raw);
    if (!isMap(d)) {
      if (raw) odd++;
      continue;
    }
    const all = heads(d);
    if (!id || !all.length || helper(id, d)) continue;
    const hint = hints.get(id) || {};
    const made = time(d.createdAt);
    const at = time(d.lastUpdatedAt) || time(hint.at) || made;
    out.push({ kind: "db", id, name: str(d.name) || str(hint.name), folder: folderOf(d, known) || hint.folder || "", made, at, mark: `${all.length} ${at}` });
  }
  return { out, big, odd };
}

function hintsFrom(raw, folder, known, into) {
  const d = parse(raw);
  const all = Array.isArray(d) ? d : isMap(d) ? d.allComposers : null;
  for (const c of Array.isArray(all) ? all : []) {
    if (!isMap(c) || !str(c.composerId)) continue;
    const was = into.get(c.composerId) || {};
    into.set(c.composerId, { name: str(c.name) || was.name, at: c.lastUpdatedAt || was.at, folder: folder || folderOf(c, known) || was.folder });
  }
}

// chats from before 2025
function tabsFrom(raw, folder) {
  const d = parse(raw);
  return (isMap(d) && Array.isArray(d.tabs) ? d.tabs : []).filter((t) => isMap(t) && str(t.tabId)).flatMap((t) => {
    const all = (Array.isArray(t.bubbles) ? t.bubbles : []).filter(isMap).map((b) => ({ type: b.type === "user" ? 1 : 2, text: b.type === "user" ? str(b.text) || str(b.rawText) || str(b.initText) : str(b.rawText) || str(b.text), createdAt: b.createdAt }));
    const at = time(t.lastSendTime);
    return all.some((b) => b.type === 1) ? [{ kind: "tab", id: t.tabId, name: str(t.chatTitle), folder, made: at, at, mark: `${all.length} ${at}`, all }] : [];
  });
}

// logs
function sessions(where) {
  const root = cursorHome(where);
  const meta = new Map();
  for (const top of [root, path.join(path.dirname(root), ".config", "cursor")]) for (const h of inside(path.join(top, "chats"))) for (const s of inside(path.join(top, "chats", h.name))) {
    const dir = path.join(top, "chats", h.name, s.name);
    if (!isDir(dir)) continue;
    const m = json(path.join(dir, "meta.json"));
    meta.set(s.name, { name: str(m.title), folder: pathOf(str(m.cwd)), hash: h.name, store: isFile(path.join(dir, "store.db")) });
  }
  return meta;
}

function transcripts(where) {
  const root = path.join(cursorHome(where), "projects");
  const out = new Map();
  for (const p of inside(root)) {
    const dir = path.join(root, p.name, "agent-transcripts");
    const found = inside(dir).flatMap((it) => (it.name.endsWith(".jsonl") ? [[it.name.slice(0, -6), path.join(dir, it.name)]] : it.isFile() ? [] : [[it.name, path.join(dir, it.name, `${it.name}.jsonl`)]]));
    for (const [id, file] of found) {
      const s = fs.statSync(file, { throwIfNoEntry: false });
      if (s?.isFile() && s.size && !(out.get(id)?.size >= s.size)) out.set(id, { kind: "log", id, file, project: p.name, size: s.size, at: s.mtimeMs, mark: `${s.size} ${Math.round(s.mtimeMs)}` });
    }
  }
  return out;
}

// open
export const has = (where) => isDir(userDir("Cursor", where)) || isDir(path.join(cursorHome(where), "projects")) || isDir(path.join(cursorHome(where), "chats"));

export async function source(app, where) {
  const user = userDir("Cursor", where);
  const left = [];
  const hints = new Map();
  const tabs = [];
  const spaces = workspaces(user);
  const known = new Map(spaces.map((w) => [w.id, w.folder]));
  let db = null;
  let personal = "";
  let chats = [];

  const main = path.join(user, "globalStorage", "state.vscdb");
  for (const file of [main, `${main}.backup`]) {
    if (!isFile(file)) continue;
    let got;
    try {
      got = await borrow(file);
      hintsFrom(got.get(ITEMS, "composer.composerHeaders"), "", known, hints);
      for (const w of spaces) {
        const small = path.join(w.at, "state.vscdb");
        const s = fs.statSync(small, { throwIfNoEntry: false });
        if (!s?.isFile() || !s.size || s.size > FAT) continue;
        let one;
        try {
          one = await borrow(small);
          hintsFrom(one.get(ITEMS, "composer.composerData"), w.folder, known, hints);
          tabs.push(...tabsFrom(one.get(ITEMS, TABS), w.folder));
        } catch {} finally {
          one?.close();
        }
      }
      const all = await composers(got, known, hints);
      chats = all.out;
      personal = str(got.get(ITEMS, RULES)).trim();
      if (all.big) left.push({ n: all.big, why: "over 20 MB each" });
      if (all.odd) left.push({ n: all.odd, why: "damaged in Cursor's own file" });
      if (!got.steady) left.push({ why: "Cursor was busy writing, so its newest messages can be missing. Close it and import again to get them." });
      if (file !== main) left.push({ why: "Cursor's chat file is damaged, so mun read the older copy Cursor keeps beside it." });
      db = got;
      break;
    } catch (err) {
      got?.close();
      if (err.say) {
        left.push({ why: `mun couldn't open Cursor's chats. ${err.message}` });
        break;
      }
      if (file !== main || !isFile(`${main}.backup`)) left.push({ why: `mun couldn't open Cursor's chats. The file they're in (${sizeText(fs.statSync(main).size)}) is damaged.` });
    }
  }

  const ids = new Set(chats.map((c) => c.id));
  chats.push(...tabs.filter((t) => !ids.has(t.id) && ids.add(t.id)));
  const meta = sessions(where);
  const folders = [...new Set([...known.values(), ...[...meta.values()].map((m) => m.folder)].filter(Boolean))];
  const near = (name) => folders.filter((f) => nameIn(f) === name);
  const byHash = new Map(folders.map((f) => [crypto.createHash("md5").update(f).digest("hex"), f]));
  const talks = transcripts(where);
  for (const t of talks.values()) {
    if (ids.has(t.id)) continue;
    const m = meta.get(t.id) || {};
    const same = near(nameIn(t.project));
    chats.push({ ...t, name: m.name, folder: m.folder || byHash.get(m.hash) || (same.length === 1 ? same[0] : "") });
  }
  const only = [...meta].filter(([id, m]) => m.store && !talks.has(id) && !ids.has(id)).length;
  if (only) left.push({ n: only, why: "saved only by Cursor's terminal app, in a form mun can't read" });

  const begin = (c, clean) => new CursorChat(clean, c);
  return {
    left,
    personal,
    list: chats,
    async peek(c, clean) {
      if (c.kind === "log") {
        const chat = await logs.peek({ ...app, Chat: CursorLog }, c, clean);
        return Object.assign(chat, { sid: c.id, folder: c.folder, names: { mine: c.name } });
      }
      const chat = begin(c, clean);
      const all = c.kind === "tab" ? c.all.filter((b) => b.type === 1).slice(0, 1) : whole(db, c.id, 3)();
      for (const b of all) {
        chat.bubble(b, c.made);
        if (chat.rows.length) break;
      }
      return chat;
    },
    async read(c) {
      if (c.kind === "log") {
        const chat = await logs.read({ ...app, Chat: CursorLog }, c.file);
        return Object.assign(chat, { sid: c.id, folder: c.folder, names: { mine: c.name } });
      }
      const chat = begin(c);
      let n = 0;
      for (const b of c.kind === "tab" ? c.all : whole(db, c.id)()) {
        chat.bubble(b, c.made);
        if (++n % 200 === 0) await breathe();
      }
      return chat;
    },
    close: () => db?.close(),
  };
}
