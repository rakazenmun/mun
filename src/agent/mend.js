import * as store from "../store.js";
import { facts, names } from "../errors.js";
import { addEvent, log, saveHistory } from "./runners.js";
import { mine, shorten, weigh } from "./trim.js";
import { compact } from "./compact.js";
import { save } from "./inbox.js";

// half an emoji where a text was cut, or a reply of only line breaks, and the company turned down the chat from then on
export function sound(v) {
  if (typeof v === "string") return v.isWellFormed() ? v : v.toWellFormed();
  if (!v || typeof v !== "object") return v;
  for (const k of Object.keys(v)) v[k] = sound(v[k]);
  if (Array.isArray(v.content) && v.role) {
    const full = v.content.filter((b) => b.type !== "text" || b.text?.trim());
    if (full.length < v.content.length) v.content = full.length ? full : [{ type: "text", text: "..." }];
  }
  return v;
}

// pictures
const pic = (b) => ["image", "document", "input_image", "image_url", "input_file"].includes(b?.type) || !!b?.inlineData;
const about = /image|picture|pdf|document|media.?type|inline.?data|file.?data|number of pages/i;

function spots(history, from) {
  return history.slice(from).flatMap((m) => [
    ...(Array.isArray(m.content) ? m.content : m.parts || []).flatMap((b, i, list) => (pic(b) ? [(text) => (list[i] = { ...(m.parts ? {} : { type: b.type.startsWith("input_") ? "input_text" : "text" }), text })] : [])),
    ...(m.images?.length ? [(text) => (delete m.images, (m.content = `${m.content}\n${text}`))] : []),
  ]);
}

// the provider drops what a company turns down, this is for words it doesn't know yet
export function unpicture(r, err, key) {
  const { status, text } = facts(err);
  if (!status || [401, 402, 403, 404, 429].includes(status) || !about.test(text)) return null;
  const last = r.history.findLastIndex(mine) + 1;
  const fresh = spots(r.history, last);
  const all = fresh.length ? fresh : spots(r.history, 0);
  if (!all.length) return null;
  for (const put of all) put("[mun] A picture or PDF was here. It couldn't be read, so mun took it out of the chat. You didn't see it, so don't guess what it shows.");
  const who = names[key.provider] || key.label;
  const why = text.replace(/^messages\.[\w.]+: /, "").split("\n")[0].slice(0, 200);
  return { line: `${who} couldn't read ${all.length > 1 ? "the pictures or PDFs" : "the picture or PDF"} in this chat, so mun took ${all.length > 1 ? "them" : "it"} out.`, fix: `It said: ${/[.!?]$/.test(why) ? why : `${why}.`} You can go on, or send it again as another file.` };
}

// length
const LONG = 20000;
const ENDS = 4000;

function texts(history) {
  return history.flatMap((m) => {
    if (m.role !== "user") return [];
    if (typeof m.content === "string") return [[m.content, (s) => (m.content = s)]];
    return (Array.isArray(m.content) ? m.content : m.parts || []).filter((b) => typeof b.text === "string").map((b) => [b.text, (s) => (b.text = s)]);
  }).filter(([s]) => s.length > LONG);
}

function file(r, text) {
  if (r.data.boss) return "";
  try {
    const f = store.addUpload({ name: "long message.txt", type: "text/plain", data: Buffer.from(text).toString("base64") });
    return save(r, { from: "user", files: [f] })[0].path || "";
  } catch {
    return "";
  }
}

// the whole paste stays in a file, so the agent can still find what it needs in there
function cutPaste(r) {
  const list = texts(r.history.slice(r.history.findLastIndex(mine) + 1));
  for (const [s, put] of list) {
    const at = file(r, s);
    put(`${s.slice(0, ENDS)}\n[...]\n${s.slice(-ENDS)}\n[mun] These ${s.length} characters were too long for you, so the middle is left out. ${at ? `All of it is in ${at}. Read the parts you need with search_files and read_file.` : "Tell the user it was too long, and ask for a shorter part."}`);
  }
  return list.length > 0;
}

// what fits is counted in letters, and Chinese or a page of numbers takes far more tokens than that
export async function squeeze(r, api, key, signal) {
  const all = weigh(r.history);
  shorten(r.history, r.history.length);
  let done = weigh(r.history) < all * 0.7;
  if (!done && weigh(r.history.slice(r.history.findLastIndex(mine) + 1)) < all / 2) {
    r.sumAt = 0;
    done = await compact(r, api, key, all * 0.4, all * 0.15, signal).catch(() => false);
  }
  if (done && r.events.at(-1)?.text?.startsWith("Summarized")) return true;
  done ||= cutPaste(r);
  if (!done) return false;
  const text = `The chat got too long for ${r.data.model}, so mun shortened it.`;
  addEvent(r, { type: "note", text });
  log(r, { kind: "note", text });
  saveHistory(r);
  return true;
}
