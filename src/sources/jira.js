import * as trackers from "../trackers.js";
import { bare, no } from "../trackers.js";
import { reach } from "../reach.js";
import { line } from "../trigger.js";
import { title } from "./words.js";

export const id = "jira";
export const name = "Jira";
export { title };
export const closes = () => "";

const KEY = "[A-Za-z][A-Za-z0-9_]+-\\d{1,9}";
const isKey = new RegExp(`^${KEY}$`);
const home = (base) => (process.env.MUN_JIRA_CLOUD ? `${process.env.MUN_JIRA_CLOUD}/${bare(base)}` : base);
export const service = ({ base, cloud }) => ({ kind: id, name, place: bare(base), cloud, open: !cloud && base.startsWith("http:"), either: !cloud && new URL(base).pathname !== "/" });

export function find(input) {
  const u = trackers.web(input);
  if (!u || /(^|\.)plane\.so$/.test(u.hostname)) return null;
  const cloud = /^[a-z\d-]+\.atlassian\.net$/.test(u.hostname);
  const known = cloud ? `https://${u.hostname}` : trackers.under(u, id);
  const [, root, key] = new RegExp(`^(.*?)/browse/(${KEY})/?$`).exec(u.pathname) || [];
  if (!known) return key ? { base: u.origin + root, key: key.toUpperCase(), cloud, guess: true } : null;
  const picked = [key, u.searchParams.get("selectedIssue"), u.pathname.split("/").filter(Boolean).at(-1)].find((k) => isKey.test(k));
  if (!picked) throw new Error("Paste a link to a Jira issue, like https://acme.atlassian.net/browse/ENG-42.");
  return { base: known, key: picked.toUpperCase(), cloud };
}

const bad = (headers) => /AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/.test(headers["x-seraph-loginreason"]);

export async function load({ base, cloud, site, email, token }, key) {
  const headers = token ? { authorization: email ? `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` : `Bearer ${token}` } : {};
  const get = reach(site ? `${home("https://api.atlassian.com")}/ex/jira/${site}` : cloud ? home(base) : base, { headers, own: !cloud });
  const read = async (path) => {
    const got = await trackers.ask(get, `/rest/api/2/issue/${path}`);
    if (/CAPTCHA/.test(got.headers["x-authentication-denied-reason"])) throw new Error("Jira stopped this sign-in after too many wrong tries. Sign in to Jira in your browser once, then try again.");
    if (/scope/i.test(got.out?.message)) throw no(403, "This token isn't allowed to read issues. Give it the read:jira-work scope.");
    if (got.status === 401 || bad(got.headers)) throw no(401, token ? "Jira turned down this sign-in. Check it, or make a new token." : "This Jira needs a token.");
    if (got.status === 403 || got.status === 404) throw no(404, token ? `This sign-in can't see ${key}. Check the link, or use one that can.` : `Not everyone can see ${key}, so mun needs a token.`);
    if (got.status === 429) throw no(429, "Jira's rate limit was hit. Try again in a few minutes.");
    if (!(got.status < 300)) throw got;
    if (!got.out) throw trackers.garbled(base);
    return got.out;
  };
  const i = await read(`${key}?fields=summary,description,status,creator,reporter`);
  if (!isKey.test(i.key)) throw trackers.garbled(base);
  const { comments, total } = await read(`${i.key}/comment?maxResults=100&orderBy=-created`);
  const f = i.fields;
  return {
    key: i.key, place: bare(base), url: `${base}/browse/${i.key}`,
    title: f.summary, body: f.description, by: line((f.reporter || f.creator)?.displayName || "someone"),
    closed: f.status.statusCategory.key === "done",
    comments: total, talk: trackers.newest(comments, (c) => c.created).map((c) => ({ by: c.author?.displayName || "someone", text: c.body })),
    code: null, signed: token && service({ base, cloud }),
  };
}

export const read = trackers.opens({ service, load });

async function siteOf(base) {
  const { cloudId } = await reach(home(base))("/_edge/tenant_info");
  if (!/^[\da-f-]{36}$/i.test(cloudId)) throw trackers.garbled(base);
  return cloudId;
}

export async function signIn(at, input) {
  const token = trackers.secret(input.token, name);
  const email = String(input.email || "").trim();
  if (!at.cloud) {
    const base = trackers.typed(input.address, at.base, name);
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

export const signOut = (at) => trackers.drop(trackers.saved(at)?.base);
