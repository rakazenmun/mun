import { hub, signed } from "../hosts/github.js";
import { line } from "../trigger.js";
import { parse, isLink } from "../link.js";

export const id = "github";
export const name = "GitHub";
export const find = (text) => (isLink(text) ? parse(text) : null);
export const closes = ({ repo, number }) => `Fixes ${repo}#${number}`;
export const link = ({ repo, number }) => `https://github.com/${repo}/issues/${number}`;

async function load(token, { repo, number }) {
  const i = await hub(token, `/repos/${repo}/issues/${number}`);
  if (i.pull_request) throw new Error("That link is a pull request. Paste a link to an issue.");
  // an issue can move to another repo, and GitHub sends the old link there
  const now = parse(i.html_url);
  const info = await hub(token, `/repos/${now.repo}`);
  const [tip, talk] = await Promise.all([
    hub(token, `/repos/${now.repo}/branches/${encodeURIComponent(info.default_branch)}`),
    i.comments ? hub(token, `/repos/${now.repo}/issues/${now.number}/comments?per_page=100&page=${Math.ceil(i.comments / 100)}`) : [],
  ]);
  const at = { repo: info.full_name, number: now.number };
  return {
    ...at,
    key: String(at.number), place: at.repo, url: link(at),
    title: i.title, by: line(i.user?.login || "someone"), body: i.body, closed: i.state === "closed",
    comments: i.comments, talk: talk.map((c) => ({ by: c.user?.login || "someone", text: c.body })),
    code: { repo: at.repo, base: info.default_branch, sha: tip.commit.sha },
    copy: async (n) => {
      const r = await hub(token, `/repos/${n}`).catch(() => ({}));
      return [r.full_name, r.parent?.full_name, r.source?.full_name].includes(at.repo);
    },
  };
}

const shut = [401, 403, 404, 429];

export async function read(at) {
  const ask = (why) => ({ signin: true, repo: at.repo, why });
  try {
    return await load("", at);
  } catch (err) {
    if (!shut.includes(err.status)) throw err;
    const who = await signed();
    if (!who) return ask(err.status === 404 ? `GitHub can't find issue #${at.number} in ${at.repo}. If the repo is private, mun needs a token to read it.` : "GitHub only lets mun look at a few issues an hour without a token.");
    return load(who.token, at).catch((err) => {
      if (!shut.includes(err.status) || err.status === 429) throw err;
      return ask(err.status === 401 ? "GitHub turned down the sign-in. It may have expired." : `This sign-in can't read issue #${at.number} in ${at.repo}. Check the link, or paste a token that can.`);
    });
  }
}

export async function main(repo) {
  try {
    const token = (await signed())?.token || "";
    const info = await hub(token, `/repos/${repo}`);
    const tip = await hub(token, `/repos/${info.full_name}/branches/${encodeURIComponent(info.default_branch)}`);
    return { repo: info.full_name, base: info.default_branch, sha: tip.commit.sha };
  } catch {
    return null;
  }
}
