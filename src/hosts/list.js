import * as store from "../store.js";
import { reach, address } from "../reach.js";
import * as github from "./github.js";
import * as gitlab from "./gitlab.js";
import * as gitea from "./gitea.js";

const kinds = { github, gitlab, gitea };
export const hub = { kind: "github", url: "https://github.com", name: "GitHub" };
const known = [
  hub,
  { kind: "gitlab", url: "https://gitlab.com", name: "GitLab", ssh: "altssh.gitlab.com" },
  { kind: "gitea", url: "https://codeberg.org", name: "Codeberg" },
  { kind: "gitea", url: "https://gitea.com", name: "Gitea" },
];
const names = { gitlab: "GitLab", gitea: "Gitea", forgejo: "Forgejo" };

const saved = () => store.load("hosts.json", []);
export const all = () => [...known, ...saved().filter((s) => !known.some((k) => k.url === s.url)).map(({ kind, url, name }) => ({ kind, url, name, own: true }))];
export const at = (url) => (url ? all().find((s) => s.url === url) : hub);
export const host = (server) => kinds[server.kind];

// what the page needs to say it right, nothing for GitHub
export const site = ({ kind, name, url }) => (kind === "github" ? {} : { site: { kind, name, url, pull: kinds[kind].pull, mark: kinds[kind].mark } });

// where a git remote or a link points
function split(link) {
  const text = String(link || "").trim();
  const short = /^(?:[^@/\\\s]+@)?([\w.-]{2,}):(?![:/]\/|:)\/?([^\\]+)$/.exec(text);
  if (short) return { ssh: true, name: short[1].toLowerCase(), path: `/${short[2]}` };
  let u;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  const ssh = /^(?:git\+)?ssh:$/.test(u.protocol);
  if (!ssh && !/^https?:$/.test(u.protocol)) return null;
  return { ssh, name: u.hostname.toLowerCase(), port: u.port, path: u.pathname };
}

function on(server, p) {
  const u = new URL(server.url);
  if (p.ssh) return p.name === u.hostname || p.name === server.ssh ? p.path : null;
  const root = u.pathname.replace(/\/$/, "");
  return p.name === u.hostname && p.port === u.port && p.path.startsWith(`${root}/`) ? p.path.slice(root.length) : null;
}

// only says yes to one server when it gets that server's url
export function find(link, only) {
  const p = split(link);
  if (!p) return null;
  const got = all().filter((s) => s.kind !== "github" && (!only || s.url === only)).map((server) => ({ server, path: on(server, p) })).filter((x) => x.path);
  // an ssh address has no web port in it, so two servers on one machine look the same
  if (got.length > 1 && p.ssh) throw new Error(`mun knows two servers on ${p.name} and can't tell which one has this repo. Point origin at its http address, then try again.`);
  if (got.length) return got.sort((a, b) => a.path.length - b.path.length)[0];
  return { path: p.path, name: p.name + (p.port ? `:${p.port}` : "") };
}

export function place(remote, only) {
  const got = find(remote, only);
  if (!got?.server) return got && { away: got.name };
  const name = got.path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  return kinds[got.server.kind].named(name) ? { server: got.server, name } : { away: got.server.name };
}

// sign in
export function caller(server, token = "") {
  const kind = kinds[server.kind];
  const ask = reach(server.url, { headers: token ? kind.auth(token) : {}, own: server.own });
  return (path, more) => ask(kind.root + path, more).catch((err) => {
    throw told(server, err);
  });
}

function told({ name, kind }, err) {
  if (!(err.status >= 400)) return err;
  const said = kinds[kind].said(err.out || {});
  const text = err.status === 401 ? `${name} turned down the sign-in.`
    : err.status === 429 ? `${name}'s rate limit was hit. Try again in a few minutes.`
      : err.status === 403 && /scope/i.test(said) ? kinds[kind].needs(name)
        : `${name} said no: ${said || err.status}`;
  return Object.assign(new Error(text), { status: err.status, until: err.until });
}

export async function session(server) {
  if (server.kind === "github") {
    const who = await github.signed();
    return who && { server, ...who };
  }
  const token = saved().find((s) => s.url === server.url)?.token;
  return token ? { server, token, saved: true, get: caller(server, token) } : null;
}

export async function main(server, name) {
  const s = (await session(server)) || { server, get: caller(server) };
  const { repo, tip } = kinds[server.kind];
  const { base } = await repo(s, name);
  return { base, sha: await tip(s, name, base) };
}

export async function signIn(input) {
  const url = address(input.url);
  if (!/^https?:\/\/[^/]+(?:\/[\w.~-]+)*$/.test(url)) throw new Error("That address has something mun can't use. It looks like https://git.example.com.");
  const token = String(input.token || "").trim();
  if (!/^[\x21-\x7e]{8,500}$/.test(token)) throw new Error("That doesn't look like a token.");
  const old = (input.kind ? known : all()).find((k) => k.url === url);
  if (old?.kind === "github") throw new Error("That's GitHub, and this token is for another server.");
  if (!old && !names[input.kind]) throw new Error("Pick what the server runs.");
  const server = old || { kind: input.kind === "gitlab" ? "gitlab" : "gitea", url, name: names[input.kind], own: true };
  const me = await kinds[server.kind].user({ get: caller(server, token) }).catch((err) => {
    if (err.status === 401) throw new Error(`${server.name} turned down this token.`);
    throw err.status === 404 ? new Error(`${url} doesn't answer like ${server.name}. Check the address, and what the server runs.`) : err;
  });
  if (typeof me !== "string") throw new Error(`${url} doesn't answer like ${server.name}. Check the address, and what the server runs.`);
  store.save("hosts.json", [...saved().filter((s) => s.url !== url), { kind: server.kind, url, name: server.name, token }]);
  return { login: me };
}

export function signOut(url) {
  store.save("hosts.json", saved().map((s) => (s.url === url ? { ...s, token: "" } : s)));
}

// what the sign-in sheet needs, nothing for GitHub
export const service = (server) => (server.kind === "github" ? {} : { service: { kind: "host", runs: server.kind, name: server.name, url: server.url, scopes: kinds[server.kind].scopes } });
export const unknown = (host, runs = "") => ({ service: { kind: "host", host, runs } });
