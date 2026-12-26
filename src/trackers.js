import * as store from "./store.js";
import { address } from "./reach.js";

const all = () => store.load("trackers.json", {});

export const get = (at) => (Object.hasOwn(all(), at) ? all()[at] : null);
export const keep = (at, entry) => store.save("trackers.json", { ...all(), [at]: entry });
export const under = (u, kind) => Object.keys(all()).find((at) => all()[at].kind === kind && `${u.origin}${u.pathname}/`.startsWith(`${at}/`));
export const saved = ({ base }) => get(base) || get(base.replace(/^http:/, "https:"));

export function drop(at) {
  const { [at]: gone, ...rest } = all();
  store.save("trackers.json", rest);
}

// links
export const bare = (base) => base.replace(/^https?:\/\//, "");
export const no = (status, text) => Object.assign(new Error(text), { status });
export const garbled = (base) => new Error(`${bare(base)} sent back something mun couldn't read. Check the address.`);

export function web(text) {
  const t = String(text ?? "").trim();
  let u;
  try {
    u = new URL(t.includes("://") ? t : `https://${t}`);
  } catch {}
  return /^https?:$/.test(u?.protocol) && !/\s/.test(t) && !u.username && !u.password ? u : null;
}

// sign in
export function typed(input, base, name) {
  const got = address(input);
  if (got !== base) throw new Error(`The link is on ${base}, and that's not what you typed. If that is your ${name}, type it like that.`);
  return got;
}

export function secret(input, name) {
  const token = String(input || "").trim();
  if (/[^\x21-\x7e]/.test(token)) throw new Error(`That doesn't look like a token from ${name}. Copy it again.`);
  return token;
}

export const newest = (list, at) => list.toSorted((a, b) => new Date(at(a)) - new Date(at(b)));

export async function ask(get, path) {
  return get(path, { raw: true }).catch((err) => {
    if (!err.status) throw err;
    return err;
  });
}

export const opens = (source) => async (at) => {
  const ask = (why) => ({ signin: true, repo: bare(at.base), service: source.service(at), why });
  const s = saved(at);
  if (!s) return ask(`mun isn't signed in to ${bare(at.base)} yet.`);
  return source.load(s, at.key).catch((err) => {
    if (![401, 403, 404].includes(err.status)) throw err;
    return ask(err.message);
  });
};
