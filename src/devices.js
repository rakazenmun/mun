import crypto from "node:crypto";
import * as store from "./store.js";
import { log } from "./log.js";
import { send } from "./bus.js";

const letters = "0123456789abcdefghjkmnpqrstvwxyz";
const LAST = 10 * 60000;
const REST = 30 * 86400000;
const codes = new Map();
const lines = new Map();
const seen = new Set();
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const read = (code) => String(code || "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1").replace(/[^0-9a-z]/g, "");
const hidePush = () => store.hide("phones", list.flatMap((d) => (d.push ? [d.push.at, d.push.auth] : [])));
const tell = () => send({ op: "devices", devices: view() });

let list = store.load("devices.json", []);
hidePush();

const save = () => store.save("devices.json", list);
const fresh = () => list.filter((d) => Date.now() - d.seen < REST);

export const view = () => fresh().map(({ id, name, at, seen, how, by, push }) => ({ id, name, at, seen, how, alerts: !!push, on: lines.has(id), by: list.find((d) => d.id === by)?.name }));

export function code({ name = "", how = "link" } = {}, by) {
  for (const [k, c] of codes) if (c.until < Date.now()) codes.delete(k);
  const text = Array.from(crypto.randomBytes(10), (b) => letters[b % 32]).join("");
  codes.set(hash(text), { name: String(name).slice(0, 60), how: how === "ssh" ? "ssh" : "link", until: Date.now() + LAST, by });
  return { code: `${text.slice(0, 5)}-${text.slice(5)}`, minutes: LAST / 60000 };
}

export function enter(text, browser) {
  const key = hash(read(text));
  const c = codes.get(key);
  codes.delete(key);
  if (!c || c.until < Date.now() || (c.by && !list.some((d) => d.id === c.by))) return null;
  const token = crypto.randomBytes(32).toString("hex");
  const name = c.name ? `${browser} on ${c.name}` : browser;
  const old = c.how === "ssh" && list.find((d) => d.how === "ssh" && d.name === name && !lines.has(d.id));
  list = [...fresh().filter((d) => d !== old), { id: old?.id || store.newId(), name, how: c.how, at: Date.now(), seen: Date.now(), hash: hash(token), by: c.by }];
  save();
  log("start", "A browser signed in");
  tell();
  return token;
}

export function find(token) {
  const key = token && hash(token);
  const d = fresh().find((d) => d.hash === key);
  if (!d) return null;
  if (!seen.has(token)) store.hide("devices", [...seen.add(token)]);
  if (Date.now() - d.seen > 3600000) {
    d.seen = Date.now();
    save();
  }
  return d;
}

export function drop(id) {
  const gone = new Set([id]);
  for (const x of gone) for (const d of list) if (d.by === x) gone.add(d.id);
  list = list.filter((d) => !gone.has(d.id));
  save();
  hidePush();
  for (const x of gone) for (const end of lines.get(x) || []) end();
  tell();
  return gone.size - 1;
}

export function watch(id, end) {
  const all = lines.get(id) || new Set();
  lines.set(id, all.add(end));
  if (all.size === 1) tell();
  return () => {
    all.delete(end);
    if (all.size) return;
    lines.delete(id);
    tell();
  };
}

export const withPush = () => fresh().filter((d) => d.push);

// a browser that signed in again leaves its old row behind, and both would ring the same phone
export function setPush(id, push) {
  for (const d of list) if (d.id === id || (push && d.push?.at === push.at)) delete d.push;
  const d = list.find((d) => d.id === id);
  if (push && !d) throw new Error("Alerts are for a phone that signed in with a link.");
  if (push) d.push = push;
  save();
  hidePush();
  tell();
}

export function browser(agent) {
  const s = String(agent || "");
  const [, app] = [[/Edg/, "Edge"], [/OPR/, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]].find(([re]) => re.test(s)) || [];
  const [, on] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Mac OS/, "Mac"], [/Windows/, "Windows"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]].find(([re]) => re.test(s)) || [];
  return [app || "A browser", on && `(${on})`].filter(Boolean).join(" ");
}
