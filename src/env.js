import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { keyish } from "./hide.js";
import { isKey, gone } from "./shown.js";

const BIG = 1e6;
const files = new Map();
const dirs = new Set();
const all = new Set();
const pairs = new Map();
let mask = [];
let order = [];

const plain = /^(true|false|yes|no|on|off|null|none|\d{1,5}|\d+(\.\d+)?(ms|s|m|h|d|kb|mb|gb)|development|production|test|testing|staging|local|debug|info|warn|warning|error|verbose|silent|((https?|wss?):\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/[\w./-]*)?)$/i;
const word = /^([a-z]+([-_ ][a-z]+)*|[A-Z][a-z]+)\d{0,2}$/;
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const long = /[\w+=~]{16,}/g;

const random = (s) => uuid.test(s) || (s.match(long) || []).some((x) => /\d/.test(x) && /[a-z]/i.test(x));
const known = (s) => keyish.some((re) => s.search(re) >= 0);
const login = (s) => /^[a-z][\w+.-]*:\/\/([^/?#\s]*)@/i.exec(s)?.[1] || "";

function secret(name, value) {
  if (/\n/.test(value) || login(value) || random(value) || known(value)) return true;
  return isKey(name) && !plain.test(value) && !(word.test(value) && value.length < 16);
}

function quotedAt(text, at) {
  const q = text[at];
  if (!/["'`]/.test(q)) return null;
  let end = at + 1;
  while (end < text.length && text[end] !== q) end += text[end] === "\\" && q === '"' ? 2 : 1;
  return end < text.length ? text.slice(at + 1, end) : null;
}

function leaves(x, name = "") {
  if (x && typeof x === "object") return Object.entries(x).flatMap(([k, v]) => leaves(v, Array.isArray(x) ? name : k));
  return ["string", "number"].includes(typeof x) ? [[name, String(x)]] : [];
}

export function read(text, file = ".env") {
  if (/\.json$/i.test(file)) {
    try {
      return leaves(JSON.parse(text)).filter(([, v]) => v);
    } catch {}
  }
  const out = [];
  const line = /^[ \t]*(?:export[ \t]+|set[ \t]+|-[ \t]+)?["']?(?:[^\s"'=]*[/:])?([\w.-]{1,80})["']?[ \t]*[:=][ \t]*/gm;
  for (let m = line.exec(text); m; m = line.exec(text)) {
    const at = line.lastIndex;
    const raw = /^[^\r\n]*/.exec(text.slice(at))[0];
    const inner = quotedAt(text, at);
    const value = inner ?? raw.replace(/\s+#.*$/, "").replace(/[,;]?\s*$/, "");
    if (inner?.includes("\n")) line.lastIndex = at + inner.length + 2;
    if (value) out.push([m[1], value]);
  }
  return out;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const forms = (v) => [v, JSON.stringify(v).slice(1, -1), v.replaceAll("\\n", "\n"), encodeURIComponent(v), Buffer.from(v).toString("base64").replace(/=+$/, "")];

const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function learn(text, file) {
  const dotted = !/\.(json|ya?ml|toml)$/i.test(file);
  for (const [name, value] of read(text, file)) {
    if (secret(name, value)) {
      const pass = login(value).split(":").slice(1).join(":");
      for (const v of [...forms(value).flatMap((f) => [f, ...f.split("\n")]), ...(pass && !word.test(pass) ? [...forms(pass), decode(pass)] : [])]) if (v.trim().length > 6 && !/^-+(BEGIN|END) /.test(v)) all.add(v.trim());
    }
    if (isKey(name) ? !/^(true|false)$/i.test(value) : dotted && !plain.test(value)) pairs.set(`${name}=${value}`, [name, value]);
  }
  for (const [s] of text.matchAll(/[\w+/=.~-]{20,}/g)) if (random(s) && !/^[\w.-]+=/.test(s)) all.add(s);
  if (/-----BEGIN /.test(text)) for (const l of text.split(/\r?\n/)) if (/^[A-Za-z\d+/=]{16,}$/.test(l.trim())) all.add(l.trim());
}

function look() {
  let fresh = false;
  for (const [full, old] of files) {
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > BIG || (stat.mtimeMs === old.at && stat.size === old.size)) continue;
    files.set(full, { at: stat.mtimeMs, size: stat.size });
    try {
      learn(fs.readFileSync(full, "utf8"), full);
      fresh = true;
    } catch {}
  }
  if (!fresh) return;
  mask = [...pairs.values()].map(([k, v]) => new RegExp(`((?<![\\w.-])${escape(k)}["']?\\s*[:=]\\s*["']?)${escape(v)}(?![\\w-])`, "g"));
  order = [...all].sort((a, b) => b.length - a.length);
  store.hide("env", [...order, ...pairs.keys()]);
}

export function watch(list, folders = []) {
  for (const f of list) if (!files.has(f)) files.set(f, {});
  for (const d of folders) dirs.add(d);
  look();
}

export function forget(folder) {
  for (const f of files.keys()) if (store.within(folder, f)) files.delete(f);
  for (const d of dirs) if (store.within(folder, d)) dirs.delete(d);
}

export const brought = (full) => files.has(full) || [...dirs].some((d) => store.within(d, full));

const keyed = (at) => {
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  return !!stat?.isFile() && stat.size <= BIG && has(fs.readFileSync(at, "utf8"));
};

export const holds = (at) => brought(at) || [...files.keys(), ...dirs].some((f) => store.within(at, f)) || keyed(at);

export function hide(text) {
  if (!files.size && !all.size) return text;
  look();
  let out = String(text ?? "");
  for (const re of mask) out = out.replace(re, `$1${gone}`);
  for (const v of order) if (out.includes(v)) out = out.split(v).join(gone);
  return out;
}

const values = (data) => {
  look();
  return [...all].filter((v) => data.includes(v));
};

export const has = (data) => values(data).length > 0;

export function added(now, was) {
  const old = new Set(values(was));
  return values(now).some((v) => !old.has(v));
}

export const list = () => (look(), order);

export const likely = (file) => {
  const name = path.posix.basename(file);
  return !/\.(example|sample|template|dist|defaults?)$/i.test(name) && /^\.env(\..+)?$|\.env$|^\.(envrc|dev\.vars|npmrc|pypirc|netrc)$|^(local\.settings|credentials|secrets?|service-?account.*)\.(json|ya?ml|toml)$|^master\.key$|\.(pem|key|p12|pfx|keystore|jks)$|\.local(\.\w+)?$/i.test(name);
};
