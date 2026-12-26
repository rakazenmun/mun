import * as hosts from "../hosts/list.js";
import { line } from "../trigger.js";

const samples = { gitlab: "https://gitlab.com/group/name/-/issues/42", gitea: "https://codeberg.org/owner/name/issues/42" };

function source(kind, name) {
  const { issuePath, issue, named, issueLink, pull } = hosts.host({ kind });

  function find(text) {
    const got = hosts.find(/^[\w.-]+\.[a-z]{2,}\//i.test(String(text).trim()) ? `https://${String(text).trim()}` : text);
    if (!got || (got.server && got.server.kind !== kind)) return null;
    // a server mun doesn't know yet can sit under a folder, so only the end of the link has to fit
    const [, repo, what, number] = issuePath.exec(got.server || kind === "gitlab" ? got.path : got.path.replace(/^\/.*(?=(?:\/[^/]+){4}\/?$)/, "")) || [];
    if (!got.server && (!repo || !named(repo) || (kind === "gitlab" && !got.path.includes("/-/")))) return null;
    if (!repo || !named(repo)) throw new Error(`Paste a link to an issue, like ${samples[kind]}.`);
    if (/^(?:merge_requests|pulls)$/.test(what)) throw new Error(`That link is a ${pull}. Paste a link to an issue.`);
    return { ...(got.server ? { server: got.server } : { away: got.name, guess: true }), repo, number: Number(number) };
  }

  async function read(at) {
    const { server, repo, number, away } = at;
    if (!server) return { signin: true, repo, why: `mun doesn't know ${away} yet.`, ...hosts.unknown(away, kind) };
    const who = await hosts.session(server);
    const ask = (why) => ({ signin: true, repo, why, ...hosts.service(server) });
    let i;
    try {
      i = await issue(who || { server, get: hosts.caller(server) }, at);
    } catch (err) {
      if (![401, 403, 404].includes(err.status)) throw err;
      if (!who) return ask(`${server.name} can't find issue #${number} in ${repo}. If the repo is private, mun needs a token to read it.`);
      return ask(err.status === 401 ? `${server.name} turned down the sign-in. It may have expired.` : `This sign-in can't read issue #${number} in ${repo}. Check the link, or paste a token that can.`);
    }
    if (i.pull) throw new Error(`That link is a ${pull}. Paste a link to an issue.`);
    if (!named(i.repo)) throw new Error(`${server.name} sent back a repo name mun can't use.`);
    return {
      ...i, repo: i.repo, number, key: String(number), place: i.repo, by: line(i.by), url: issueLink(server, i.repo, number), from: server.name,
      code: { host: server.url, repo: i.repo, base: i.base, sha: i.sha },
      copy: async (n) => who && (await hosts.host(server).repo(who, n).catch(() => ({}))).parent === i.repo,
    };
  }

  // the title of an issue only some people can see stays out of a public one
  return {
    id: kind, name, find, read,
    title: (i, to) => (i.hidden && to.open ? `Fix #${i.number}` : undefined),
    closes: (i, to) => (i.host === to.host ? `${kind === "gitlab" ? "Closes" : "Fixes"} ${i.repo}#${i.number}` : i.hidden && to.open ? "" : i.url),
  };
}

export const gitlab = source("gitlab", "GitLab");
export const gitea = source("gitea", "Gitea");
