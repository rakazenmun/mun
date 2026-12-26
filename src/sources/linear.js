import * as trackers from "../trackers.js";
import { reach } from "../reach.js";
import { line } from "../trigger.js";

export const id = "linear";
export const name = "Linear";

const api = () => process.env.MUN_LINEAR_API || "https://api.linear.app";
const link = (place, key) => `https://${place}/issue/${key}`;
const service = (at) => ({ kind: id, name, place: at.place });

const query = `query($id: String!) {
  organization { urlKey previousUrlKeys }
  issue(id: $id) {
    identifier title description
    state { type }
    creator { displayName }
    externalUserCreator { displayName }
    botActor { name }
    comments(first: 250) { nodes { body createdAt user { displayName } externalUser { displayName } botActor { name } } }
  }
}`;

export function find(text) {
  const t = String(text ?? "").trim();
  if (!/^(?:https?:\/\/)?(?:www\.)?linear\.app(?:[/?#]|$)/i.test(t)) return null;
  const [, team, key] = /^(?:https?:\/\/)?(?:www\.)?linear\.app\/([\w-]+)\/issue\/([a-z\d]+-\d{1,9})(?:[/?#]\S*)?$/i.exec(t) || [];
  if (!key) throw new Error("Paste a link to a Linear issue, like https://linear.app/acme/issue/ENG-42.");
  return { place: `linear.app/${team.toLowerCase()}`, key: key.toUpperCase() };
}

async function ask(token, key) {
  const post = reach(api(), { headers: { authorization: token } });
  const { out, status } = await post("/graphql", { data: { query, variables: { id: key } } }).then((out) => ({ out }), (err) => {
    if (!err.status || !(err.out?.errors || [401, 429].includes(err.status))) throw err;
    return { out: err.out, status: err.status };
  });
  if (out?.data?.issue) return out.data;
  const { message, extensions: { code, type } = {} } = out?.errors?.[0] || {};
  const no = (status, text) => Object.assign(new Error(text), { status });
  if (status === 401 || code === "AUTHENTICATION_ERROR" || type === "authentication error") throw no(401, "Linear turned down this key. It may have been removed.");
  if (status === 429 || code === "RATELIMITED") throw no(429, "Linear's rate limit was hit. Try again in a few minutes.");
  if (!message || code === "FORBIDDEN" || /not found|could not find/i.test(message)) throw no(404, `This key can't see ${key}. Check the link, or paste a key that can.`);
  throw no(400, `Linear said no: ${line(message)}`);
}

const who = (user, guest, bot) => line(user?.displayName || guest?.displayName || bot?.name || "someone");

async function load(token, { place, key }) {
  const { organization: { urlKey, previousUrlKeys }, issue: i } = await ask(token, key);
  const team = place.split("/")[1];
  if (![urlKey, ...previousUrlKeys].some((k) => k.toLowerCase() === team)) throw Object.assign(new Error(`This key is for linear.app/${line(urlKey)}, and the link is in ${place}.`), { status: 404 });
  const at = `linear.app/${encodeURIComponent(urlKey)}`;
  const talk = i.comments.nodes.toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    key: i.identifier.toUpperCase(), place: at, url: link(at, encodeURIComponent(i.identifier)),
    title: i.title, body: i.description, by: who(i.creator, i.externalUserCreator, i.botActor),
    closed: ["completed", "canceled", "duplicate"].includes(i.state.type),
    comments: talk.length, talk: talk.map((c) => ({ by: who(c.user, c.externalUser, c.botActor), text: c.body })),
    code: null, signed: service({ place }),
  };
}

export async function read(at) {
  const ask = (why) => ({ signin: true, repo: at.place, service: service(at), why });
  const token = trackers.get(at.place)?.token;
  if (!token) return ask(`mun needs a Linear API key to read ${at.key}.`);
  return load(token, at).catch((err) => {
    if (![401, 404].includes(err.status)) throw err;
    return ask(err.message);
  });
}

export async function signIn(at, { token }) {
  token = String(token || "").trim();
  if (!/^lin_api_\w{20,}$/.test(token)) throw new Error("That doesn't look like a Linear API key. It starts with lin_api_.");
  await load(token, at);
  trackers.keep(at.place, { kind: id, token });
}

export const signOut = (at) => trackers.drop(at.place);
export const closes = ({ key }) => `Fixes ${key}`;
export const title = ({ key }, to) => (to.open ? `Fix ${key}` : undefined);
