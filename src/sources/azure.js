import * as trackers from "../trackers.js";
import { bare, no } from "../trackers.js";
import { reach } from "../reach.js";
import { line } from "../trigger.js";
import { text, title } from "./words.js";

export const id = "azure";
export const name = "Azure DevOps";
export { title };
export const closes = ({ key }) => `Fixes ${key}`;

const CLOUD = "https://dev.azure.com";
const api = () => process.env.MUN_AZURE_API || CLOUD;
export const service = ({ base }) => ({ kind: id, name, place: bare(base), cloud: true, open: false });

const parts = [["System.Description", ""], ["Microsoft.VSTS.TCM.ReproSteps", "Steps to reproduce:\n"], ["Microsoft.VSTS.Common.AcceptanceCriteria", "Done when:\n"]];
const fields = ["System.Title", "System.State", "System.CreatedBy", "System.TeamProject", "Microsoft.VSTS.Common.ClosedDate", ...parts.map(([f]) => f)];

export function find(input) {
  const u = trackers.web(input);
  if (!u) return null;
  const team = u.hostname === "dev.azure.com" ? u.pathname.split("/")[1] : /^([a-z\d-]+)\.visualstudio\.com$/.exec(u.hostname)?.[1];
  if (team === undefined) return null;
  const key = /\/_workitems\/edit\/(\d{1,9})\/?$/i.exec(u.pathname)?.[1] || /^\d{1,9}$/.exec(u.searchParams.get("workitem"))?.[0];
  if (!key || !/^[a-z\d-]+$/i.test(team)) throw new Error("Paste a link to an Azure DevOps work item, like https://dev.azure.com/acme/web/_workitems/edit/42.");
  return { base: `${CLOUD}/${team.toLowerCase()}`, key };
}

export async function load({ base, token }, key) {
  const get = reach(base.replace(CLOUD, api()), { headers: { authorization: `Basic ${Buffer.from(`:${token}`).toString("base64")}`, "x-tfs-fedauthredirect": "Suppress" } });
  const read = async (path) => {
    const got = await trackers.ask(get, path);
    if ([203, 302, 401].includes(got.status)) throw no(401, "Azure DevOps turned down this token. It may have expired.");
    if (got.status === 403 || got.status === 404) throw no(404, `This token can't see work item ${key}. Check the link, or use one that can.`);
    if (got.status === 429) throw no(429, "Azure DevOps's rate limit was hit. Try again in a few minutes.");
    if (!(got.status < 300)) throw got;
    if (!got.out) throw trackers.garbled(base);
    return got.out;
  };
  const { fields: f, multilineFieldsFormat: how } = await read(`/_apis/wit/workitems/${key}?fields=${fields.join(",")}&api-version=7.1`);
  const project = encodeURIComponent(f["System.TeamProject"]);
  const { comments, totalCount } = await read(`/${project}/_apis/wit/workItems/${key}/comments?$top=100&order=desc&api-version=7.1-preview.4`);
  return {
    key: `AB#${key}`, place: `${bare(base)}/${line(f["System.TeamProject"])}`, url: `${base}/${project}/_workitems/edit/${key}`,
    title: f["System.Title"], body: parts.map(([at, head]) => [head, /^markdown$/i.test(how?.[at]) ? f[at] : text(f[at])]).filter(([, t]) => t).map((x) => x.join("")).join("\n\n"),
    by: line(f["System.CreatedBy"]?.displayName || "someone"), closed: !!f["Microsoft.VSTS.Common.ClosedDate"] || /^(closed|done|completed|removed)$/i.test(f["System.State"]),
    comments: totalCount, talk: trackers.newest(comments, (c) => c.createdDate).map((c) => ({ by: c.createdBy?.displayName || "someone", text: c.format === "markdown" ? c.text : text(c.text) })),
    code: null, signed: service({ base }),
  };
}

export const read = trackers.opens({ service, load });

export async function signIn({ base, key }, input) {
  const token = trackers.secret(input.token, name);
  if (!token) throw new Error("Paste the token.");
  const s = { kind: id, base, token };
  await load(s, key);
  trackers.keep(base, s);
}

export const signOut = (at) => trackers.drop(at.base);
