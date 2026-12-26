import * as trackers from "../trackers.js";
import { bare, no } from "../trackers.js";
import { reach } from "../reach.js";
import { line } from "../trigger.js";
import { text, title } from "./words.js";

export const id = "plane";
export const name = "Plane";
export { title };
export const closes = ({ key }) => `Fixes [${key}]`;

const CLOUD = "https://app.plane.so";
const api = () => process.env.MUN_PLANE_API || "https://api.plane.so";
const parts = (base) => ({ root: base.slice(0, base.lastIndexOf("/")), team: base.slice(base.lastIndexOf("/") + 1) });
export const service = ({ base, cloud }) => ({ kind: id, name, place: bare(base), cloud, open: base.startsWith("http:") });

export function find(input) {
  const u = trackers.web(input);
  if (!u) return null;
  const cloud = u.hostname === "app.plane.so";
  const known = trackers.under(u, id);
  if (!cloud && !known) return null;
  const [, base, key] = /^(.*\/[\w-]+)\/browse\/(\w+-\d{1,9})\/?$/.exec(u.pathname) || [];
  const at = (cloud ? CLOUD : u.origin) + base;
  if (!key || (known && at !== known)) throw new Error("Paste a link to a Plane work item, like https://app.plane.so/acme/browse/WEB-42.");
  return { base: at, key: key.toUpperCase(), cloud };
}

export async function load({ base, token }, key) {
  const { root, team } = parts(base);
  const cloud = root === CLOUD;
  const get = reach(cloud ? api() : root, { headers: { "x-api-key": token }, own: !cloud });
  const read = async (path) => {
    const got = await trackers.ask(get, `/api/v1/workspaces/${encodeURIComponent(team)}/${path}`);
    if (got.status === 401 || /token is not valid/i.test(got.out?.detail)) throw no(401, "Plane turned down this token. It may have expired.");
    if (got.status === 403 || got.status === 404) throw no(404, `This token can't see ${key}. Check the link, or use one that can.`);
    if (got.status === 429) throw no(429, "Plane's rate limit was hit. Try again in a few minutes.");
    if (!(got.status < 300)) throw got;
    if (!got.out) throw trackers.garbled(base);
    return got.out;
  };
  const i = await read(`work-items/${key}/?expand=state,created_by`);
  const { results, total_results } = await read(`projects/${encodeURIComponent(i.project)}/work-items/${encodeURIComponent(i.id)}/comments/?per_page=100&order_by=-created_at&expand=actor`);
  const who = (x) => line(x?.display_name || x?.first_name || "someone");
  return {
    key, place: bare(base), url: `${base}/browse/${key}`,
    title: i.name, body: text(i.description_html), by: who(i.created_by), closed: ["completed", "cancelled"].includes(i.state?.group),
    comments: total_results, talk: trackers.newest(results, (c) => c.created_at).map((c) => ({ by: who(c.actor), text: text(c.comment_html) })),
    code: null, signed: service({ base, cloud }),
  };
}

export const read = trackers.opens({ service, load });

export async function signIn({ base, key, cloud }, input) {
  const token = trackers.secret(input.token, name);
  if (!token) throw new Error("Paste the token.");
  if (!cloud) trackers.typed(input.address, parts(base).root, name);
  const s = { kind: id, base, token };
  await load(s, key);
  trackers.keep(base, s);
}

export const signOut = (at) => trackers.drop(trackers.saved(at)?.base);
