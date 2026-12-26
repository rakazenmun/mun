import * as trackers from "../trackers.js";
import { bare, no } from "../trackers.js";
import { reach } from "../reach.js";
import { line } from "../trigger.js";
import { title } from "./words.js";

export const id = "youtrack";
export const name = "YouTrack";
export { title };
export const closes = () => "";

const KEY = /^[A-Za-z]\w*-\d{1,9}$/;
const home = (base) => (process.env.MUN_YOUTRACK_CLOUD ? `${process.env.MUN_YOUTRACK_CLOUD}/${bare(base)}` : base);
export const service = ({ base, cloud }) => ({ kind: id, name, place: bare(base), cloud, open: !cloud && base.startsWith("http:") });

export function find(input) {
  const u = trackers.web(input);
  if (!u) return null;
  const cloud = /^[a-z\d-]+\.youtrack\.cloud$/.test(u.hostname) ? `https://${u.hostname}` : /^[a-z\d-]+\.myjetbrains\.com$/.test(u.hostname) ? `https://${u.hostname}/youtrack` : "";
  const known = cloud || trackers.under(u, id);
  const [, root, key] = /^(.*?)\/issue\/([A-Za-z]\w*-\d{1,9})(?:\/[^/]*)?\/?$/.exec(u.pathname) || [];
  if (!known) return key ? { base: u.origin + root, key: key.toUpperCase(), cloud: false, guess: true } : null;
  const picked = [key, u.searchParams.get("issue")].find((k) => KEY.test(k));
  if (!picked) throw new Error("Paste a link to a YouTrack issue, like https://acme.youtrack.cloud/issue/WEB-42.");
  return { base: known, key: picked.toUpperCase(), cloud: !!cloud };
}

export async function load({ base, cloud, token }, key) {
  const get = reach(cloud ? home(base) : base, { headers: token ? { authorization: `Bearer ${token}` } : {}, own: !cloud });
  const read = async (path) => {
    const got = await trackers.ask(get, `/api/issues/${path}`);
    if (got.status === 401) throw no(401, token ? "YouTrack turned down this token. It may have been removed." : "This YouTrack needs a token.");
    if (got.status === 403 || got.status === 404) throw no(404, token ? `This token can't see ${key}. Check the link, or use one that can.` : `Not everyone can see ${key}, so mun needs a token.`);
    if (!(got.status < 300)) throw got;
    if (!got.out) throw trackers.garbled(base);
    return got.out;
  };
  const i = await read(`${key}?fields=idReadable,summary,description,resolved,commentsCount,reporter(fullName,login)`);
  if (!KEY.test(i.idReadable)) throw trackers.garbled(base);
  const all = await read(`${i.idReadable}/comments?fields=text,created,deleted,author(fullName,login)&$top=100&$skip=${Math.max(0, Number(i.commentsCount) - 100) || 0}`);
  const talk = trackers.newest(all.filter((c) => !c.deleted), (c) => c.created);
  const who = (x) => line(x?.fullName || x?.login || "someone");
  return {
    key: i.idReadable, place: bare(base), url: `${base}/issue/${i.idReadable}`,
    title: i.summary, body: i.description, by: who(i.reporter), closed: !!i.resolved,
    comments: Math.max(i.commentsCount || 0, talk.length), talk: talk.map((c) => ({ by: who(c.author), text: c.text })),
    code: null, signed: token && service({ base, cloud }),
  };
}

export const read = trackers.opens({ service, load });

export async function signIn({ base, key, cloud }, input) {
  const token = trackers.secret(input.token, name);
  if (cloud && !token) throw new Error("Paste the token.");
  if (!cloud) trackers.typed(input.address, base, name);
  const s = { kind: id, base, cloud, token };
  await load(s, key);
  trackers.keep(base, s);
}

export const signOut = (at) => trackers.drop(trackers.saved(at)?.base);
