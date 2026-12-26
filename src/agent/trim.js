import { known, price } from "../prices.js";
import { bill } from "./spend.js";

export function prune(history) {
  const shots = history.filter((m) => JSON.stringify(m).includes("[screen] The screenshot"));
  for (const m of shots.slice(0, -2)) {
    if (Array.isArray(m.content)) m.content = m.content.filter((p) => !["image", "input_image", "image_url"].includes(p.type));
    if (Array.isArray(m.parts)) m.parts = m.parts.filter((p) => !p.inlineData);
    delete m.images;
  }
}

// cloud kept every old result and one big command output rode along on every later call
// cutting once when a new message comes in costs one cache rewrite since cut results stay short
// a note at the end got skipped and a small model said a line past the cut wasn't in the file
// errors land at the end of command output so keep both ends
export const OLD = 4000;
const HEAD = 600;
const TAIL = 900;

export const trim = (s) => (typeof s === "string" && s.length > OLD ? `[mun cut this old result from ${s.length} characters to its start and end. The middle is gone, so run the tool again before you answer from it.]\n${s.slice(0, HEAD)}\n[...]\n${s.slice(-TAIL)}` : s);

// many big files read in one step went over the model's limit
export const MOST_AT_ONCE = 300000;

// every file an agent wrote rode along on every later call
const GIVEN = 2000;

function slim(name, input) {
  if (!input || typeof input !== "object" || ["send_message", "show_plan"].includes(name)) return input;
  if (!Object.values(input).some((v) => typeof v === "string" && v.length > GIVEN)) return input;
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === "string" && v.length > GIVEN ? `[mun took these ${v.length} characters out of the chat after the tool ran]` : v]));
}

function slimText(name, text) {
  if (!(text?.length > GIVEN)) return text;
  try {
    return JSON.stringify(slim(name, JSON.parse(text)));
  } catch {
    return text;
  }
}

export function shorten(history, upto) {
  for (const m of history.slice(0, upto)) {
    if (m.type === "function_call_output") m.output = trim(m.output);
    if (m.type === "function_call") m.arguments = slimText(m.name, m.arguments);
    if (m.role === "tool" && typeof m.content === "string") m.content = trim(m.content);
    for (const x of m.results || []) x.output = trim(x.output);
    for (const c of m.tool_calls || []) if (c.function) c.function.arguments = typeof c.function.arguments === "string" ? slimText(c.function.name, c.function.arguments) : slim(c.function.name, c.function.arguments);
    if (Array.isArray(m.content)) for (const b of m.content) {
      if (b.type === "tool_result") b.content = trim(b.content);
      if (b.type === "tool_use") b.input = slim(b.name, b.input);
    }
    for (const p of m.parts || []) {
      for (const k of ["output", "error"]) if (p.functionResponse?.response?.[k]) p.functionResponse.response[k] = trim(p.functionResponse.response[k]);
      const args = p.functionCall && slim(p.functionCall.name, p.functionCall.args);
      if (!args || args === p.functionCall.args) continue;
      p.functionCall.args = args;
      if (p.thoughtSignature) p.thoughtSignature = "skip_thought_signature_validator";
    }
  }
}

// how long each company keeps a chat it has read
const KEPT = { anthropic: 5, openai: 30, chatgpt: 30 };
const AHEAD = 6;

export function cold(r, key) {
  const last = r.calls.findLast((c) => c.kind === "step" && c.model === r.data.model);
  return !last || Date.now() - last.at > (KEPT[key.provider] || 5) * 60e3;
}

// everything after a cut is read again at full price while a read from the cache costs a twentieth
export function pays(history, key, model) {
  const at = history.findIndex(heft);
  if (at < 0) return false;
  const gone = history.reduce((n, m) => n + heft(m), 0);
  const left = weigh(history.slice(at)) - gone;
  const [full, kept] = known(bill(key), model)?.[0] ? price(bill(key), model) : [1, 0.1];
  return gone * kept * AHEAD > left * (full * 1.25 - kept);
}

// one long job never got a new message so nothing in it was ever cut
// cutting in bulk keeps most calls on the cache
export const bulk = { most: 120000, keep: 40000 };
export const small = { most: 40000, keep: 16000 };

// how much of a message shorten would take out
function heft(m) {
  const got = (s) => (typeof s === "string" && s.length > OLD ? s.length : 0);
  const gave = (name, v) => (typeof v === "string" ? (slimText(name, v) === v ? 0 : v.length) : slim(name, v) === v ? 0 : JSON.stringify(v).length);
  let n = m.type === "function_call_output" ? got(m.output) : m.type === "function_call" ? gave(m.name, m.arguments) : m.role === "tool" ? got(m.content) : 0;
  for (const x of m.results || []) n += got(x.output);
  for (const c of m.tool_calls || []) if (c.function) n += gave(c.function.name, c.function.arguments);
  if (Array.isArray(m.content)) for (const b of m.content) n += b.type === "tool_result" ? got(b.content) : b.type === "tool_use" ? gave(b.name, b.input) : 0;
  for (const p of m.parts || []) n += p.functionCall ? gave(p.functionCall.name, p.functionCall.args) : got(p.functionResponse?.response?.output) + got(p.functionResponse?.response?.error);
  return n;
}

export function tidy(history, { most, keep } = bulk) {
  const each = history.map(heft);
  if (each.reduce((a, b) => a + b, 0) < most) return false;
  let at = history.length - 1;
  while (at > 0 && !mine(history[at - 1])) at--;
  let sum = each.slice(at).reduce((a, b) => a + b, 0);
  while (at > 0 && sum + each[at - 1] <= keep) sum += each[--at];
  const m = history[at - 1];
  const k = ["content", "parts"].find((k) => Array.isArray(m?.[k]));
  if (k && !mine(m)) {
    let n = m[k].length;
    while (n > 0 && sum + heft({ ...m, [k]: [m[k][n - 1]] }) <= keep) sum += heft({ ...m, [k]: [m[k][--n]] });
    shorten([{ ...m, [k]: m[k].slice(0, n) }], 1);
    at--;
  }
  shorten(history, at);
  return true;
}

// a chat with a few big PDFs or pictures went over what the companies take and every later message failed
const DATA = 20e6;

export function lighten(history) {
  const spots = [];
  for (const m of history) {
    const list = Array.isArray(m.content) ? m.content : m.parts || [];
    list.forEach((b, i) => {
      const size = (b.source?.data || b.inlineData?.data || b.image_url?.url || b.image_url || b.file_data || "").length;
      if (size) spots.push({ m, size, drop: () => (list[i] = { ...(m.parts ? {} : { type: b.type.startsWith("input_") ? "input_text" : "text" }), text: "[mun took an old picture or PDF out of the chat here because the chat got too big. Ask the user to send it again if you need it.]" }) });
    });
  }
  let all = spots.reduce((n, x) => n + x.size, 0);
  for (const x of spots) {
    if (all <= DATA || x.m === spots.at(-1).m) break;
    x.drop();
    all -= x.size;
  }
}

export const skip = (k, v) => (["data", "image_url", "file_data", "signature", "encrypted_content", "inlineData", "images"].includes(k) ? undefined : v);
export const weigh = (list) => JSON.stringify(list, skip).length;
export const mine = (m) => m.role === "assistant" || m.role === "model" || (!!m.type && m.type !== "function_call_output");
