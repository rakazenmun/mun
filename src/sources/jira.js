import * as trackers from "../trackers.js";
import { address, reach } from "../reach.js";
import { line } from "../trigger.js";
import { title } from "./linear.js";

export const id = "jira";
export const name = "Jira";
export { title };
export const closes = () => "";

const KEY = "[A-Za-z][A-Za-z0-9_]+-\\d{1,9}";
const isKey = new RegExp(`^${KEY}$`);
const bare = (base) => base.replace(/^https?:\/\//, "");
const home = (base) => (process.env.MUN_JIRA_CLOUD ? `${process.env.MUN_JIRA_CLOUD}/${bare(base)}` : base);
const service = ({ base, cloud }) => ({ kind: id, name, place: bare(base), cloud, open: !cloud && base.startsWith("http:") });

export function find(text) {
  const t = String(text ?? "").trim();
  let u;
  try {
    u = new URL(t.includes("://") ? t : `https://${t}`);
  } catch {}
  if (!/^https?:$/.test(u?.protocol) || /\s/.test(t) || u.username || u.password || /(^|\.)plane\.so$/.test(u.hostname)) return null;
  const cloud = /^[a-z\d-]+\.atlassian\.net$/.test(u.hostname);
  const known = cloud ? `https://${u.hostname}` : trackers.find((at) => `${u.origin}${u.pathname}/`.startsWith(`${at}/`));
  const [, root, key] = new RegExp(`^(.*?)/browse/(${KEY})/?$`).exec(u.pathname) || [];
  if (!known) return key ? { base: u.origin + root, key: key.toUpperCase(), cloud } : null;
  const picked = [key, u.searchParams.get("selectedIssue"), u.pathname.split("/").filter(Boolean).at(-1)].find((k) => isKey.test(k));
  if (!picked) throw new Error("Paste a link to a Jira issue, like https://acme.atlassian.net/browse/ENG-42.");
  return { base: known, key: picked.toUpperCase(), cloud };
}

const bad = (headers) => /AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/.test(headers["x-seraph-loginreason"]);

async function load({ base, cloud, site, email, token }, key) {
  const headers = token ? { authorization: email ? `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` : `Bearer ${token}` } : {};
  const get = reach(site ? `${home("https://api.atlassian.com")}/ex/jira/${site}` : cloud ? home(base) : base, { headers, own: !cloud });
  const no = (status, text) => Object.assign(new Error(text), { status });
  const read = async (path) => {
    const got = await get(`/rest/api/2/issue/${path}`, { raw: true }).catch((err) => {
      if (!err.status || err.status < 400) throw err;
      return err;
    });
    if (/CAPTCHA/.test(got.headers["x-authentication-denied-reason"])) throw new Error("Jira stopped this sign-in after too many wrong tries. Sign in to Jira in your browser once, then try again.");
    if (/scope/i.test(got.out?.message)) throw no(403, "This token isn't allowed to read issues. Give it the read:jira-work scope.");
    if (got.status === 401 || bad(got.headers)) throw no(401, token ? "Jira turned down this sign-in. Check it, or make a new token." : "This Jira needs a token.");
    if (got.status === 403 || got.status === 404) throw no(404, token ? `This sign-in can't see ${key}. Check the link, or use one that can.` : `Not everyone can see ${key}, so mun needs a token.`);
    if (got.status === 429) throw no(429, "Jira's rate limit was hit. Try again in a few minutes.");
    if (!(got.status < 300)) throw no(got.status, `Jira answered ${got.status}. Try again later.`);
    try {
      return JSON.parse(got.text);
    } catch {
      throw new Error(`${bare(base)} sent back something mun couldn't read. Check the address.`);
    }
  };
  const i = await read(`${key}?fields=summary,description,status,creator,reporter`);
  if (!isKey.test(i.key)) throw new Error(`${bare(base)} sent back something mun couldn't read. Check the address.`);
  const { comments, total } = await read(`${i.key}/comment?maxResults=100&orderBy=-created`);
  const f = i.fields;
  return {
    key: i.key, place: bare(base), url: `${base}/browse/${i.key}`,
    title: f.summary, body: f.description, by: line((f.reporter || f.creator)?.displayName || "someone"),
    closed: f.status.statusCategory.key === "done",
    comments: total, talk: comments.toSorted((a, b) => Date.parse(a.created) - Date.parse(b.created)).map((c) => ({ by: c.author?.displayName || "someone", text: c.body })),
    code: null, signed: token && service({ base, cloud }),
  };
}

const saved = ({ base }) => trackers.get(base) || trackers.get(base.replace(/^http:/, "https:"));

export async function read(at) {
  const ask = (why) => ({ signin: true, repo: bare(at.base), service: service(at), why });
  const s = saved(at);
  if (!s) return ask(`mun isn't signed in to ${bare(at.base)} yet.`);
  return load(s, at.key).catch((err) => {
    if (![401, 403, 404].includes(err.status)) throw err;
    return ask(err.message);
  });
}

async function siteOf(base) {
  const { cloudId } = await reach(home(base))("/_edge/tenant_info");
  if (!/^[\da-f-]{36}$/i.test(cloudId)) throw new Error("Jira sent back something mun couldn't read.");
  return cloudId;
}

export async function signIn(at, input) {
  const token = String(input.token || "").trim();
  const email = String(input.email || "").trim();
  if (/[^\x21-\x7e]/.test(token)) throw new Error("That doesn't look like a Jira token. Copy it again.");
  if (!at.cloud) {
    const base = address(input.address);
    if (base !== at.base) throw new Error(`The link is on ${at.base}, and that's not what you typed. If that is your Jira, type it like that.`);
    await load({ base, token }, at.key);
    return trackers.keep(base, { kind: id, base, token });
  }
  if (!/^[^\s:@]+@[^\s:@]+$/.test(email)) throw new Error("Write the email you use for Jira.");
  if (!token) throw new Error("Paste the token.");
  const s = { kind: id, base: at.base, cloud: true, email, token };
  try {
    await load(s, at.key);
  } catch (first) {
    if (![401, 403, 404].includes(first.status)) throw first;
    s.site = await siteOf(at.base);
    await load(s, at.key).catch((err) => {
      throw err.status === 401 ? first : err;
    });
  }
  trackers.keep(at.base, s);
}

export const signOut = (at) => trackers.drop(saved(at)?.base);
