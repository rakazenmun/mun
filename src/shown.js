import { keyish } from "./hide.js";

export const secretish = /key|token|secret|pass|auth|cred|cookie|session|(?<=_)pwd|(?<![a-z])pat(?![a-z])/i;
export const gone = "[key hidden]";
export const scheme = /^(bearer|basic|token)\s+/i;
const START = "\uE000";
const END = "\uE001";
const holes = /\uE000([^\uE001]*)\uE001/g;

export function words(line) {
  return (String(line).match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^(["'])(.*)\1$/, "$2"));
}

// holes
export const hole = (name) => `${START}${name}${END}`;
export const holesIn = (text) => [...String(text).matchAll(holes)].map((m) => m[1]);
export const fill = (text, given) => String(text).replace(holes, (_, name) => given[name] ?? "");
const name = (text) => text.replace(holes, "[$1]");

// letters
const odd = /[\p{C}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\ufe00-\ufe0e\uffa0\u{e0100}-\u{e01ef}]|(?<![^\0-\x7f])\ufe0f|[^\S ]/u;
export const hidden = (text) => odd.test(text);
export const tidy = (text, most = 60) => {
  const s = veil(String(text)).replace(new RegExp(odd, "gu"), " ").replace(/\s+/g, " ").trim();
  return s.length > most ? `${s.slice(0, most - 1)}…` : s;
};

export function veil(text) {
  let s = text;
  for (const re of keyish) s = s.replace(re, gone);
  return s;
}

// addresses
export const random = (s) => s.length >= 20 && /\d/.test(s) && /[a-z]/i.test(s) && !/\.\w{2,5}$/.test(s);

function address(url, hit) {
  const [, head, user, host, rest] = /^([a-z][\w+.-]*:\/\/|)(?:([^/?#]*)@)?([^/?#]*)([\s\S]*)$/i.exec(url);
  const cut = rest.search(/[?#]/);
  const way = cut < 0 ? rest : rest.slice(0, cut);
  const ask = cut < 0 ? "" : rest.slice(cut);
  return head + (user ? `${hit(user, user.slice(user.indexOf(":") + 1))}@` : "") + (/[^\x00-\x7f]/.test(host) && URL.canParse(head + host) ? new URL(head + host).host : host)
    + way.replace(/[^/]+/g, (p) => (random(p) ? hit(p) : p))
    + ask.replace(/([?&#;])([^=&#;]*)=([^&#;]*)/g, (all, sign, k, v) => (v && (isKey(k) || random(v)) ? `${sign}${k}=${hit(v)}` : all));
}

// keys
const notKey = /helper|command|cmd|program|askpass|path|file|dir/i;
export const isKey = (name) => secretish.test(name) && !notKey.test(name);
const value = `(?!\\[key hidden)(\\\\?"[^"]*"|'[^']*'|[^\\s"'&;,]+)`;
const named = new RegExp(`((?<![\\w.-])([\\w.-]{1,80})\\\\?["']?\\s{0,3}[=:]\\s{0,3}(?:(?:bearer|basic|token)\\s+)?)${value}`, "gi");
const flagged = new RegExp(`((?<![\\w.-])(--?(?!-?no-)[\\w.-]{1,80})\\s+)(?!-)${value}`, "gi");
const strip = (v) => v.replace(/^\\?["']|\\?["']$/g, "");

const runners = new Map([..."npx pnpx bunx uvx".split(" ").map((r) => [r, false]), ..."npm pnpm yarn bun uv pipx deno corepack".split(" ").map((r) => [r, true])]);
const alone = /^(-y|--yes|-q|--quiet|-s|--silent|-i|-it|--rm|-m|-u)$/;
const base = (p) => p.split(/[\\/]/).at(-1);

function settled(list) {
  while (list.length && /^(cmd|env|sudo|command)(\.exe)?$/i.test(base(list[0]))) {
    list = list.slice(1);
    while (/^\/[a-z]$|^\w+=/i.test(list[0] || "")) list = list.slice(1);
  }
  const first = base(list[0] || "").replace(/\.\w+$/, "").toLowerCase();
  if (!runners.has(first)) return true;
  return list.some((a, i) => i && !a.startsWith("-") && !(runners.get(first) && /^(exec|dlx|x|run|tool)$/.test(a)) && (i === 1 || !list[i - 1].startsWith("-") || alone.test(list[i - 1])));
}

function cover(text, hit, before = "", boxed = false) {
  if (text.includes("://")) text = text.replace(/\b[a-z][\w+.-]{1,20}:\/\/[^\s"'`<>\\]+/gi, (u) => address(u, hit));
  const whole = /^(-{0,2}([\w.-]{1,80}))(\s*[:=]\s*)(?!\/\/)([\s\S]+)$/.exec(text);
  if (whole && isKey(whole[2]) && !whole[4].includes(gone)) {
    const header = /^(-H|--headers?)$/i.test(before) || text.startsWith("-");
    const env = /^(-e|--env)$/.test(before) && /^[A-Z][A-Z0-9_]*$/.test(whole[2]) && (boxed || !/[\s()`$[\]{}<>|;&]/.test(whole[4]));
    if (header || env) return whole[1] + whole[3] + hit(whole[4], whole[4].replace(scheme, ""));
  }
  text = text.replace(named, (all, head, k, v) => (isKey(k) ? head + hit(strip(v)) : all));
  text = text.replace(flagged, (all, head, k, v, at) => {
    if (!isKey(k)) return all;
    const list = text.slice(0, at).split(/[;&|\n]/).at(-1).split(/\s+/).filter(Boolean);
    return head + (settled(list) ? hit(strip(v)) : hit.unsure(all.slice(head.length)));
  });
  for (const re of keyish) text = text.replace(re, (v) => hit(v));
  return text;
}

// line
export const quote = (a) => (/^(?:[^\s"']|\[key hidden\])+$/.test(a) ? a : !a.includes('"') ? `"${a}"` : !a.includes("'") ? `'${a}'` : JSON.stringify(a));

export const loads = /^(path|pathext|comspec|shell|env|bash_env|node_\w+|ld_\w+|dyld_\w+|python\w+|perl5\w*|ruby\w+|_?java_\w+|git_\w+|electron_\w+|npm_config_\w+|uv_\w+|pip_\w+)$/i;

export function look(s) {
  const keys = [];
  const hit = (...vals) => {
    const all = vals.filter((v) => v && !v.includes(START) && !/^(\w+\s+)?\$\{\w+\}$/.test(v));
    if (!all.length) return vals[0];
    keys.push(...all);
    return gone;
  };
  let unsure = false;
  hit.unsure = (v) => ((unsure = true), v);
  if (s.url) return { text: name(cover(s.url, hit)), keys, unsure };
  const boxed = /^(docker|podman)(\.exe)?$/i.test(base(s.parts[0]));
  const args = s.parts.map((a, i) => {
    const flag = s.parts[i - 1] || "";
    if (i < 2 || a.startsWith("-") || !/^--?(?!-?no-)[\w.-]+$/.test(flag) || !isKey(flag)) return cover(a, hit, flag, boxed);
    return settled(s.parts.slice(0, i - 1)) ? hit(a) : hit.unsure(gone);
  });
  const first = Object.entries(s.env || {}).filter(([k]) => loads.test(k)).map(([k, v]) => (isKey(k) ? `${k}=${gone}` : `${k}=${quote(cover(String(v), hit))}`));
  return { text: name([...first, ...args.map(quote)].join(" ")), keys, unsure };
}
