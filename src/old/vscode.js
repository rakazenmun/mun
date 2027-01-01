import fs from "node:fs";
import path from "node:path";
import { Chat, isMap, list, str } from "./apps.js";
import { inside, isDir, userDir, workspaces } from "./homes.js";
import { lines } from "./files.js";
import { time } from "./cursor.js";
import { stat } from "../look.js";

const FAT = 1e8;
const barred = new Set(["__proto__", "constructor", "prototype"]);

// a jsonl file is the first state and then every change to it
function change(top, { kind, k, v, i }) {
  if (kind === 0) return isMap(v) ? v : top;
  if (!isMap(top) || !Array.isArray(k) || !k.length || k.some((x) => barred.has(String(x)))) return top;
  let at = top;
  for (const x of k.slice(0, -1)) {
    if (at === null || typeof at !== "object" || !Object.hasOwn(at, x)) return top;
    at = at[x];
  }
  if (at === null || typeof at !== "object") return top;
  const last = k.at(-1);
  if (kind === 1) at[last] = v;
  if (kind === 2) {
    const all = Array.isArray(at[last]) ? at[last] : [];
    if (Number.isInteger(i) && i >= 0 && i < all.length) all.length = i;
    at[last] = Array.isArray(v) ? all.concat(v) : all;
  }
  if (kind === 3) delete at[last];
  return top;
}

async function load(file) {
  if (fs.statSync(file).size > FAT) throw new Error("too big");
  if (file.endsWith(".json")) return JSON.parse(await fs.promises.readFile(file, "utf8"));
  let top = null;
  for await (const l of lines(file)) try {
    top = change(top, JSON.parse(l));
  } catch {}
  return top;
}

// words
const said = (x) => (typeof x === "string" ? x : isMap(x) ? str(x.value) || str(x.text) : "");
const nameOf = (x) => str(x?.name) || path.posix.basename(str(x?.path) || str(x?.fsPath) || str(x?.uri?.path));

class CodeChat extends Chat {
  fill(d, folder) {
    this.sid = str(d.sessionId);
    this.folder = folder;
    this.names.mine = str(d.customTitle);
    for (const r of Array.isArray(d.requests) ? d.requests.filter(isMap) : []) this.turn(r, time(r.timestamp) || this.end || time(d.creationDate));
    return this;
  }

  turn(r, at) {
    this.put("user", said(r.message), at);
    let text = "";
    const flush = () => {
      this.put("agent", text, at);
      text = "";
    };
    for (const p of Array.isArray(r.response) ? r.response : []) {
      if (typeof p === "string") text += p;
      if (!isMap(p)) continue;
      if (p.kind === undefined && p.value !== undefined) text += said(p.value) || said(p);
      else if (p.kind === "markdownContent") text += said(p.content);
      else if (p.kind === "inlineReference") text += `\`${nameOf(p.inlineReference) || nameOf(p)}\``;
      else if (p.kind === "textEditGroup") {
        flush();
        this.tool("", "edit", { path: str(p.uri?.fsPath) || str(p.uri?.path) }, at);
      } else if (p.kind === "toolInvocationSerialized") {
        flush();
        const more = isMap(p.toolSpecificData) ? p.toolSpecificData : {};
        const command = str(more.command) || str(more.commandLine) || str(more.commandLine?.original);
        this.tool(str(p.toolCallId), str(p.toolId).replace(/^copilot_/, ""), { command: command || said(p.pastTenseMessage) || said(p.invocationMessage) }, at);
      }
    }
    flush();
    const back = r.result?.metadata?.toolCallResults;
    if (isMap(back)) for (const [id, x] of Object.entries(back)) this.result(id, list(x?.content).map((b) => said(b.value) || said(b)).join("\n"));
  }
}

export const has = (where) => isDir(userDir("Code", where));

export async function source(app, where) {
  const user = userDir("Code", where);
  const dirs = [...workspaces(user).map((w) => [path.join(w.at, "chatSessions"), w.folder]), [path.join(user, "globalStorage", "emptyWindowChatSessions"), ""]];
  const found = dirs.flatMap(([dir, folder]) => {
    const all = inside(dir).map((it) => it.name).filter((n) => /\.jsonl?$/.test(n));
    return all.filter((n) => !n.endsWith(".json") || !all.includes(`${n}l`)).flatMap((n) => {
      const file = path.join(dir, n);
      const s = stat(file);
      return s?.isFile() && s.size ? [{ file, folder, at: s.mtimeMs, mark: `${s.size} ${Math.round(s.mtimeMs)}` }] : [];
    });
  });
  const read = async (f, clean) => {
    const d = await load(f.file);
    if (!isMap(d)) throw new Error("broken");
    return new CodeChat(clean).fill(d, f.folder);
  };
  return { list: found, left: [], personal: "", read: (f) => read(f), peek: read, close() {} };
}
