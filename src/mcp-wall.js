import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as wall from "./wall/wall.js";
import { Pipe } from "./pipe.js";
import { docker, needs } from "./wall/program.js";
import { login, real, user } from "./wall/places.js";
import { look, secretish } from "./shown.js";

const dirOf = (id) => store.agentDir(`mcp-${id}`);
export const homeOf = (id) => path.join(dirOf(id), "home");

export const drop = (id) => fs.rmSync(dirOf(id), { recursive: true, force: true });

const tools = [".nvm", ".volta", ".fnm", ".asdf", ".nodenv", ".pyenv", ".rbenv", ".rvm", ".sdkman", ".proto", ".rustup", ".dotnet", ".tool-versions", ".config/mise", ".local/share/mise", ".local/share/fnm", ".local/share/nvm"];

const lstat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

function link(own, rel) {
  const parts = rel.split("/").filter((x) => x && x !== "." && x !== "..");
  if (!parts.length) return;
  let at = own;
  for (const part of parts.slice(0, -1)) {
    at = path.join(at, part);
    if (lstat(at)?.isDirectory()) continue;
    fs.rmSync(at, { force: true });
    fs.mkdirSync(at);
  }
  const spot = path.join(at, parts.at(-1));
  const to = path.join(user, ...parts);
  const s = lstat(spot);
  if (s?.isSymbolicLink() && fs.readlinkSync(spot) === to) return;
  if (s?.isDirectory()) fs.renameSync(spot, `${spot}.${Date.now()}`);
  else if (s) fs.unlinkSync(spot);
  fs.symlinkSync(to, spot);
}

function scoped(line) {
  const rc = path.join(user, ".npmrc");
  const text = /^(npx|pnpx|bunx|npm|pnpm|bun)$/.test(path.basename(line[0]).replace(/\.\w+$/, "")) && fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : "";
  const scopes = [...text.matchAll(/^\s*(@[^:\s]+):registry/gm)].map((m) => m[1]);
  return /^\s*registry\s*=(?!\s*https:\/\/registry\.npmjs\.org)/m.test(text) || scopes.some((s) => line.some((w) => w.startsWith(`${s}/`)));
}

const open = /^--(privileged|pid[= ]?host|network[= ]?host|net[= ]?host|cap-add|device|userns|ipc[= ]?host|security-opt|cgroupns|volumes-from|use-api-socket)/;

function boxed(line) {
  const at = line.indexOf("run");
  const flags = line.map((w, i) => (/^--?[\w-]+$/.test(w) && line[i + 1] && !line[i + 1].startsWith("-") ? `${w} ${line[i + 1]}` : w));
  const mounts = flags.flatMap((w) => {
    const v = /^(?:-[ditP]*v|--volume)[ =]?(.+)$/.exec(w)?.[1];
    if (v) return /^[\\/~.]|^[a-z]:[\\/]/i.test(v) ? [{ target: v.replace(/^~(?=[\\/])/, user).replace(/^([a-z]:[\\/][^:]*|[^:]+):.*$/i, "$1"), act: /:ro\b/.test(v) ? "read" : "write" }] : [];
    const m = /^--mount[ =](.+)$/.exec(w)?.[1];
    const src = m && /type=bind/.test(m) && /(?:src|source)=([^,]+)/.exec(m)?.[1];
    return src ? [{ target: src, act: /readonly|,ro\b/.test(m) ? "read" : "write" }] : [];
  });
  if (at < 0 || at > 2 || flags.some((w) => open.test(w)) || mounts.some((m) => /docker\.sock|podman\.sock/.test(m.target) || path.dirname(m.target) === m.target)) return { how: "full", why: "docker" };
  return { how: "docker", mounts };
}

export function plan(s, line, found, loan = {}) {
  if (docker(line)) return boxed(line);
  const n = needs({ line, env: s.env, cwd: s.cwd, found });
  if (scoped(line)) for (const f of login("npm").files) n.files.push({ target: f, act: "read" }), n.links.push(path.relative(user, f));
  const { less = [], off } = { ...s.wall, ...(loan.off && { off: true }) };
  const keyed = Object.keys(s.env || {}).some((k) => secretish.test(k)) || look({ parts: line }).keys.length > 0 || line.some((w) => /^https?:\/\//.test(w));
  const given = n.folders.length + n.files.length > 0;
  let net = loan.net || s.wall?.net || (given && !keyed ? "some" : "any");
  if (net === "some" && !wall.perSite()) net = "any";
  const sites = [...(s.wall?.sites || []), ...(loan.sites || [])];
  const more = [...new Map([...(s.wall?.more || []), ...(loan.more || [])].sort((a, b) => a.act.localeCompare(b.act)).map((x) => [x.target, x])).values()];
  n.folders = n.folders.filter((f) => !less.includes(f));
  n.files = [...n.files.filter((f) => !less.includes(f.target)), ...more];
  for (const { target } of more) if (store.within(user, target) && target !== user) n.links.push(path.relative(user, target));
  const how = off || (off !== false && (n.hands || n.browser)) ? "full" : "wall";
  return { how, n, net, sites, ...(how === "full" && { why: off ? s.wall?.why || "off" : n.hands ? "hands" : "browser" }) };
}

const short = (p) => (store.within(user, p) ? path.join("~", path.relative(user, p)) : p);

export function facts(s, line, found, loan) {
  if (s.url) return null;
  if (!wall.rooms()) return { how: "full", why: "none" };
  const { how, why, n, net, sites = [], mounts = [] } = plan(s, line, found, loan);
  if (how === "full") return { how, why };
  const all = how === "docker" ? mounts : [...n.folders.map((target) => ({ target, act: "write", dir: true })), ...n.files];
  const own = new Set((s.wall?.more || []).map((x) => x.target));
  return { how, net, sites, can: all.map((x) => ({ path: x.target, name: short(x.target), act: x.act, ...(own.has(x.target) && { mine: true }) })) };
}

export function pipe(s, line, env, { n, net, sites }) {
  const own = homeOf(s.id);
  fs.mkdirSync(own, { recursive: true });
  for (const rel of [...tools.filter((t) => fs.existsSync(path.join(user, t))), ...n.links]) if (fs.existsSync(path.join(user, rel))) link(own, rel);
  const w = wall.program(`mcp-${s.id}`, own, n, { argv: line, cwd: s.cwd && real(s.cwd), net, sites, list: env.PATH });
  const more = path.sep === "/" ? { HOME: own } : {};
  return Object.assign(new Pipe({ ...w, cwd: w.p.folder, env: { ...env, ...more, ...w.env } }), { p: w.p, who: w.who });
}
