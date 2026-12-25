import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hidden } from "./shown.js";
import { inspect, needs } from "./plugins.js";

const LIST = process.env.MUN_PLUGINS_URL || "https://raw.githubusercontent.com/rakazenmun/mun/main/plugins/list.json";
const MOST = 200000;
const ROWS = 300;
const all = Object.keys(needs);
const root = fileURLToPath(new URL("../", import.meta.url));

const like = (x, re) => typeof x === "string" && re.test(x);
const line = (x, most) => like(x, /\S/) && x.length <= most && !hidden(x) && !/\p{M}{3}/u.test(x);
const plain = (name) => name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

function fits(p) {
  return like(p?.id, /^[a-z0-9][a-z0-9-]{0,39}$/) && line(p.name, 40) && line(p.author, 40) && line(p.about, 160)
    && Array.isArray(p.access) && p.access.every((a) => all.includes(a))
    && like(p.repo, /^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][\w.-]{0,99}$/i)
    && like(p.folder, /^(\w[\w.-]*(\/\w[\w.-]*)*)?$/) && p.folder.length <= 200 && like(p.commit, /^[0-9a-f]{40}$/);
}

export function parse(text) {
  const rows = JSON.parse(text).plugins.slice(0, ROWS).filter(fits);
  return rows.filter((p, i) => rows.findIndex((x) => x.id === p.id || plain(x.name) === plain(p.name)) === i).map(({ id, name, author, about, access, repo, folder, commit }) => ({
    id, name, author, about, repo, folder, commit,
    access: all.filter((a) => access.includes(a)).map((a) => ({ id: a, label: needs[a] })),
    from: folder ? `${repo}/${folder}` : repo,
    link: `${repo}/tree/${commit}/${folder}`,
  }));
}

const mine = parse(fs.readFileSync(path.join(root, "plugins", "list.json"), "utf8"));
let shelf = mine;

async function newest() {
  const res = await fetch(LIST, { redirect: "error", signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > MOST) throw new Error("too big");
    parts.push(part);
  }
  return parse(Buffer.concat(parts).toString("utf8"));
}

export async function open() {
  try {
    shelf = await newest();
    return { plugins: shelf, old: false };
  } catch {
    return { plugins: shelf, old: true };
  }
}

export function pick(id, commit) {
  const p = shelf.find((x) => x.id === id);
  if (!p || p.commit !== commit) throw new Error("The list changed. Open Plugins again.");
  const near = mine.some((x) => x.from === p.from && x.commit === commit) && path.join(root, p.folder);
  return inspect(p.from, { ...p, near: near && fs.existsSync(near) ? near : "" });
}
