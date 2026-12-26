import fs from "node:fs";
import path from "node:path";
import { home, listAgents, within } from "../store.js";
import { homes, real, secrets, spaces, user } from "./places.js";

const base = (p) => String(p).split(/[\\/]/).at(-1).replace(/\.(exe|cmd|bat|ps1)$/i, "");
const stat = (p) => {
  try {
    return fs.statSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};
const uniq = (list) => [...new Set(list.filter(Boolean))];

// known servers
const cloud = (...dirs) => ({ write: dirs });
const known = [
  [/^mcp-remote$/, cloud(".mcp-auth")],
  [/^(awslabs\.[\w.-]+|mcp-server-aws|aws-mcp-server|aws-mcp)$/, { read: [".aws"], write: [".aws/sso/cache", ".aws/cli/cache"] }],
  [/^(kubernetes-mcp-server|mcp-server-kubernetes|kubectl-mcp-server)$/, { read: [".kube"] }],
  [/^@azure(-devops)?\/mcp$/, cloud(".azure")],
  [/^@google-cloud\//, cloud(".config/gcloud")],
  [/^serena(-agent)?$/, cloud(".serena")],
  [/^(@playwright\/mcp|playwright-mcp|@executeautomation\/playwright-mcp-server)$/, { ...cloud(".cache/ms-playwright", "Library/Caches/ms-playwright"), browser: true }],
  [/^chrome-devtools-mcp$/, { ...cloud(".cache/chrome-devtools-mcp"), browser: true }],
  [/^(@modelcontextprotocol\/server-puppeteer|puppeteer-mcp-server)$/, { ...cloud(".cache/puppeteer"), browser: true }],
  [/^(@browsermcp\/mcp|browser-use|@browserbasehq\/mcp-server-browserbase)$/, { browser: true }],
  [/^(@wonderwhy-er\/desktop-commander|desktop-commander)$/, { hands: true }],
  [/^(applescript-mcp|@peakmojo\/applescript-mcp|@steipete\/macos-automator-mcp|iterm-mcp|apple-mcp|mac-use-mcp|xcodebuildmcp)$/i, { hands: true }],
];

const runners = /^(npx|pnpx|bunx|uvx|npm|pnpm|yarn|bun|uv|pipx|deno|node|python3?|py|sh|bash|zsh|cmd|env)$/i;
const verbs = /^(exec|dlx|x|run|tool|-y|--yes|-m|-c|\/c|--)$/i;
const valued = /^(--from|--with|--python|-p|--package|--directory|--project|--prefix)$/;

export function packs(line) {
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const w = line[i];
    if (/^(--from|--package|-p)$/.test(w) && line[i + 1]) out.push(line[++i]);
    else if (valued.test(w)) i++;
    else if (/^--(package|from)=/.test(w)) out.push(w.slice(w.indexOf("=") + 1));
    else if (runners.test(base(w)) || verbs.test(w) || w.startsWith("-") || /^\w+=/.test(w)) continue;
    else {
      out.push(/[\\/]/.test(w) && !w.startsWith("@") ? base(w) : w);
      break;
    }
  }
  return uniq(out.map((n) => n.replace(/^(@?[^@=<>~[]+).*$/, "$1")));
}

export const docker = (line) => /^(docker|podman)$/.test(base(line[0] || ""));

// names
const code = /\.([cm]?[jt]sx?|py|rb|php|jar|sh|lua|pl|exs?|dll)$/i;
const data = /\.(db3?|sqlite3?|duckdb|kuzu)$/i;
const keyish = /cred|key|secret|token|cert|config|\.pem$|\.ya?ml$|\.toml$|\.env/i;
const marks = ["package.json", "pyproject.toml", "setup.py", "requirements.txt", "go.mod", "Cargo.toml", "Gemfile", "composer.json", "pom.xml", ".git"];
const loose = /(?:^|[\s"'=,(@])((?:~|\$HOME|\$\{HOME\})?(?:\/[^\s"'=,;:()<>|&*?]+)+\/?|(?:~|\$HOME|\$\{HOME\})(?=$|[\s"',:]))/g;

const full = (text, cwd) => {
  const p = text.replace(/^file:\/\//, "").replace(/^(~|\$HOME|\$\{HOME\})(?=$|[\\/])/, () => user);
  return path.isAbsolute(p) ? path.normalize(p) : cwd && /[\\/]|\.\w+$/.test(p) && stat(path.join(cwd, p)) ? path.join(cwd, p) : "";
};

function said(text, cwd) {
  if (/[a-z][\w+.-]*:\/\//i.test(text) && !text.includes("file://")) return [];
  const rest = /^--?[\w.-]+=/.test(text) ? text.slice(text.indexOf("=") + 1) : text;
  const whole = full(rest, cwd);
  if (whole && stat(whole)) return [whole];
  const list = rest.split(/[,;]|:(?![\\/])/).map((s) => full(s.trim(), cwd)).filter(Boolean);
  if (list.length > 1 && list.every(stat)) return list;
  return uniq([...rest.matchAll(loose)].map((m) => full(m[1], "")));
}

function links(p) {
  const out = [];
  const rest = p.split("/").filter(Boolean);
  let at = "/";
  while (rest.length && out.length < 20) {
    const next = path.join(at, rest.shift());
    if (!fs.lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()) {
      at = next;
      continue;
    }
    const to = fs.readlinkSync(next);
    out.push([next, to]);
    rest.unshift(...path.resolve(at, to).split("/").filter(Boolean));
    at = "/";
  }
  return out;
}

const isHome = (p) => homes().includes(p) || homes().some((h) => within(p, h));

function top(file) {
  for (let at = path.dirname(file); !isHome(at) && path.dirname(at) !== at; at = path.dirname(at)) if (marks.some((m) => stat(path.join(at, m)))) return at;
  const dir = path.dirname(file);
  return isHome(dir) ? "" : dir;
}

const mun = real(home);
const free = (dir) => !within(mun, dir) || listAgents().some((a) => spaces(a).some((f) => f && within(real(f) || f, dir)));

const canWrite = (p) => {
  try {
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const pack = (p) => /^.*?[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(p)?.[0];

function venv(bin) {
  const dir = path.dirname(path.dirname(bin));
  return stat(path.join(dir, "pyvenv.cfg")) ? dir : "";
}

export function needs({ line, env = {}, cwd = "", found = "" }) {
  const folders = [];
  const files = [];
  const read = [];
  const rels = [];
  const around = (dir) => {
    for (let at = dir; at && !isHome(at) && path.dirname(at) !== at; at = path.dirname(at)) {
      const packed = real(path.join(at, "node_modules"));
      if (packed && !within(dir, packed)) read.push(packed);
      if (at !== dir && stat(path.join(at, ".git")) && free(at)) files.push({ target: at, act: stat(path.join(at, "uv.lock")) ? "write" : "read" });
    }
  };
  if (cwd) folders.push(cwd), around(real(cwd));
  const ways = [];
  const put = (p, name) => {
    const s = stat(p);
    if (s) ways.push(...links(p));
    if (!s) {
      const up = path.dirname(p);
      if (homes().some((h) => within(h, p)) && stat(up)?.isDirectory() && !isHome(up) && free(real(up))) folders.push(up);
      return;
    }
    const r = real(p);
    if (!homes().some((h) => within(h, r)) && !canWrite(r)) return;
    if (/^\/(dev|proc|sys)(\/|$)/.test(r)) return;
    if (s.isDirectory()) {
      if (valued.test(name)) around(r);
      return free(r) && folders.push(r === path.parse(r).root ? user : r);
    }
    const dir = path.dirname(r);
    if (code.test(r)) {
      if (!top(r) || !free(top(r))) return read.push(r);
      around(top(r));
      return folders.push(top(r));
    }
    if (data.test(r) && !isHome(dir) && free(dir)) return folders.push(dir);
    if (!free(dir)) return;
    files.push({ target: r, act: keyish.test(name) || keyish.test(path.basename(r)) || !canWrite(r) ? "read" : "write" });
  };
  line.forEach((w, i) => {
    if (i === 0) return;
    for (const p of said(w, cwd)) put(p, line[i - 1]);
    for (const [, rel] of w.matchAll(/(?:^|=|\s|:)(?:~|\$HOME)\/([^\s"':,]+)/g)) rels.push(rel);
  });
  for (const [k, v] of Object.entries(env)) if (!/^path$/i.test(k)) for (const p of said(String(v), cwd)) put(p, k);

  const bin = found || (path.isAbsolute(line[0]) ? line[0] : "");
  const own = bin && real(bin);
  if (own) ways.push(...links(bin));
  if (own) read.push(bin, pack(bin), venv(bin), own, pack(own), venv(own), /^(.+)\/Cellar\//.exec(own)?.[1], !isHome(path.dirname(own)) && path.dirname(own));

  const names = packs(line);
  const hit = known.filter(([re]) => names.some((n) => re.test(n))).map(([, x]) => x);
  const at = (list = []) => list.map((d) => path.join(user, d)).filter(stat);
  for (const x of hit) {
    for (const d of at(x.write)) files.push({ target: real(d), act: "write" });
    for (const d of at(x.read)) files.push({ target: real(d), act: "read" });
    rels.push(...[...(x.write || []), ...(x.read || [])]);
  }
  const mine = names.map(base).filter((n) => /mcp/i.test(n) && n.length > 5).flatMap((n) => [`.${n}`, `.config/${n}`, `.local/share/${n}`, `Library/Application Support/${n}`]);
  for (const rel of mine) {
    const p = real(path.join(user, rel));
    if (!p || p === user || secrets().some((s) => within(s, p) || within(p, s)) || within(p, real(home))) continue;
    files.push({ target: p, act: "write" });
    rels.push(rel);
  }
  return {
    folders: tight(folders),
    files: files.filter((f, i) => files.findIndex((x) => x.target === f.target) === i && !folders.some((d) => within(d, f.target) && !isHome(d))),
    read: uniq(read).filter((p) => !isHome(p)),
    links: uniq(rels),
    ways: [...new Map(ways).entries()],
    browser: hit.some((x) => x.browser),
    hands: hit.some((x) => x.hands),
  };
}

const tight = (list) => uniq(list.map((p) => real(p) || p)).filter((p, i, all) => !all.some((x) => x !== p && within(x, p) && !isHome(x)));
