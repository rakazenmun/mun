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
const tell = () => send({ op: "devices", devices: view() });

let list = store.load("devices.json", []);

const save = () => store.save("devices.json", list);
const fresh = () => list.filter((d) => Date.now() - d.seen < REST);

export const view = () => fresh().map(({ id, name, at, seen, how }) => ({ id, name, at, seen, how, on: lines.has(id) }));

export function code({ name = "", how = "link" } = {}) {
  for (const [k, c] of codes) if (c.until < Date.now()) codes.delete(k);
  const text = Array.from(crypto.randomBytes(10), (b) => letters[b % 32]).join("");
  codes.set(hash(text), { name: String(name).slice(0, 60), how: how === "ssh" ? "ssh" : "link", until: Date.now() + LAST });
  return { code: `${text.slice(0, 5)}-${text.slice(5)}`, minutes: LAST / 60000 };
}

export function enter(text, browser) {
  const key = hash(read(text));
  const c = codes.get(key);
  codes.delete(key);
  if (!c || c.until < Date.now()) return null;
  const token = crypto.randomBytes(32).toString("hex");
  const name = c.name ? `${browser} on ${c.name}` : browser;
  if (c.how === "ssh") for (const d of list.filter((d) => d.how === "ssh" && d.name === name && !lines.has(d.id))) drop(d.id, true);
  list = [...fresh(), { id: store.newId(), name, how: c.how, at: Date.now(), seen: Date.now(), hash: hash(token) }];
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

export function drop(id, quiet) {
  list = list.filter((d) => d.id !== id);
  for (const end of lines.get(id) || []) end();
  if (quiet) return;
  save();
  tell();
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

export function browser(agent) {
  const s = String(agent || "");
  const [, app] = [[/Edg/, "Edge"], [/OPR/, "Opera"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]].find(([re]) => re.test(s)) || [];
  const [, on] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Mac OS/, "Mac"], [/Windows/, "Windows"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]].find(([re]) => re.test(s)) || [];
  return [app || "A browser", on && `(${on})`].filter(Boolean).join(" ");
}
