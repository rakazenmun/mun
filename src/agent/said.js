import * as store from "../store.js";
import * as goal from "../goal.js";
import { spotOf, unsay } from "./run.js";
import { post, unsaid } from "./chat.js";
import { unhear, waiting } from "./router.js";
import { members } from "./runners.js";

export async function editSaid(id, text) {
  const msg = store.chatLog().find((m) => m.id === id);
  if (!msg) throw new Error("That message is gone.");
  if (msg.from !== "user" || !msg.typed || msg.marks) throw new Error("That message can't be edited.");
  if (!String(text || "").trim()) throw new Error("Write a message first.");
  if (waiting().some((p) => p.id === id)) throw new Error("mun is still picking who answers. Try again in a moment.");
  const p = msg.project || "main";
  const all = members(p);
  const got = all.map((r) => ({ r, n: spotOf(r, id) })).filter((x) => x.n);
  if (msg.to !== "everyone") {
    if (!all.some((r) => r.data.name === msg.to)) throw new Error("No agent has that name.");
    if (!got.length) throw new Error("That message is too old to edit. Older messages were summarized.");
    return goal.rewind(got[0].r.data.id, got[0].n, text);
  }
  for (const { r, n } of got) await unsay(r.data.id, n);
  for (const r of all) unhear(r, id);
  unsaid(id, got.map((x) => x.r.data.name), p);
  const files = (msg.files || []).map((f) => store.getUpload(f.id)).filter(Boolean);
  post({ from: "user", to: msg.to, text: String(text).trim(), files, typed: true, all: !!msg.all, project: p });
}
