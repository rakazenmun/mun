import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { ClaudeChat, CodexChat } from "./apps.js";

const LINE = 2e7;
const WHOLE = 4e9;
const HEAD = 3e7;
const TAIL = 65536;
const { O_RDONLY, O_NONBLOCK = 0 } = fs.constants;

const inside = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

const sizeOf = (file) => {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
};

// places
export function spots({ env = process.env, home = os.homedir() } = {}) {
  const claude = env.CLAUDE_CONFIG_DIR ? [env.CLAUDE_CONFIG_DIR] : [path.join(home, ".claude"), path.join(home, ".config", "claude")];
  const codex = env.CODEX_HOME || path.join(home, ".codex");
  return [
    { id: "claudecode", name: "Claude Code", dirs: claude.map((d) => path.join(d, "projects")), Chat: ClaudeChat },
    { id: "codex", name: "Codex", dirs: [path.join(codex, "sessions"), path.join(codex, "archived_sessions")], names: path.join(codex, "session_index.jsonl"), Chat: CodexChat },
  ];
}

function walk(dir, deep, fits, out) {
  for (const it of inside(dir)) {
    const full = path.join(dir, it.name);
    if (deep && !it.isFile()) walk(full, deep - 1, fits, out);
    else if (fits(it.name)) out.push(full);
  }
  return out;
}

export function files(app) {
  const claude = app.id === "claudecode";
  const fits = claude ? (n) => n.endsWith(".jsonl") && !/^agent-|\.orphaned-/.test(n) : (n) => /^rollout-.*\.jsonl(\.zst)?$/.test(n);
  const seen = new Set();
  return app.dirs.flatMap((dir) => {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return [];
    }
    if (seen.has(real)) return [];
    seen.add(real);
    const all = claude ? inside(real).flatMap((it) => walk(path.join(real, it.name), 0, fits, [])) : walk(real, 3, fits, []);
    const names = new Set(all);
    return all.filter((f) => !f.endsWith(".zst") || !names.has(f.slice(0, -4)));
  }).flatMap((file) => {
    const s = sizeOf(file);
    return s?.isFile() && s.size ? [{ file, size: s.size, at: s.mtimeMs, mark: `${s.size} ${Math.round(s.mtimeMs)}` }] : [];
  });
}

export function titles(app) {
  const out = new Map();
  if (!app.names) return out;
  try {
    if (fs.statSync(app.names).size > LINE) return out;
    for (const l of fs.readFileSync(app.names, "utf8").split("\n")) try {
      const x = JSON.parse(l);
      if (typeof x.id === "string" && typeof x.thread_name === "string") out.set(x.id, x.thread_name);
    } catch {}
  } catch {}
  return out;
}

// lines
export async function* lines(file, { from = 0, most = WHOLE } = {}) {
  const zst = file.endsWith(".zst");
  if (zst && !zlib.createZstdDecompress) throw new Error("This copy of Node can't open packed chats.");
  const fd = await fs.promises.open(file, O_RDONLY | O_NONBLOCK);
  let src;
  try {
    const stat = await fd.stat();
    if (!stat.isFile()) throw new Error("not a file");
    src = fd.createReadStream({ start: from, end: Math.max(from, stat.size - 1), highWaterMark: 262144, autoClose: false });
    const raw = src;
    if (zst) src = raw.on("error", (e) => src.destroy(e)).pipe(zlib.createZstdDecompress());
    let parts = [];
    let size = 0;
    let whole = 0;
    let fat = false;
    for await (const chunk of src) {
      let at = 0;
      for (let nl; (nl = chunk.indexOf(10, at)) >= 0; at = nl + 1) {
        if (!fat) {
          const line = parts.length ? Buffer.concat([...parts, chunk.subarray(at, nl)]) : chunk.subarray(at, nl);
          if (line.length) yield line.toString("utf8");
        }
        [parts, size, fat] = [[], 0, false];
      }
      const left = chunk.subarray(at);
      size += left.length;
      if (size > LINE) [parts, fat] = [[], true];
      else if (left.length) parts.push(left);
      if ((whole += chunk.length) >= most) return;
    }
    if (parts.length && !fat) yield Buffer.concat(parts).toString("utf8");
  } finally {
    src?.destroy();
    await fd.close().catch(() => {});
  }
}

function add(chat, Chat, line) {
  if (!Chat.wants.test(line)) return false;
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    return false;
  }
  if (j && typeof j === "object" && !Array.isArray(j)) chat.add(j);
  return true;
}

// chats
export async function peek(app, f, clean) {
  const chat = new app.Chat(clean);
  try {
    for await (const l of lines(f.file, { most: HEAD })) if (add(chat, app.Chat, l) && (chat.skip || chat.rows.some((r) => r.r === "user"))) break;
    if (app.id === "claudecode") for await (const l of lines(f.file, { from: Math.max(0, f.size - TAIL) })) if (l.startsWith("{") && l.includes('-title"')) add(chat, app.Chat, l);
  } catch {}
  return chat;
}

export async function read(app, file) {
  const chat = new app.Chat();
  let why;
  try {
    for await (const l of lines(file)) add(chat, app.Chat, l);
  } catch (err) {
    why = err;
  }
  if (!chat.rows.length && why) throw why;
  for (const r of chat.rows) {
    delete r.from;
    delete r.raw;
  }
  return chat;
}
