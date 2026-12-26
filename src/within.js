import { git, safe } from "./git.js";
import { roots } from "./roots.js";
import { tree } from "./tools.js";

const FRESH = 10000;
const MOST = 12;
const lists = new Map();

async function names(folder) {
  const old = lists.get(folder);
  if (old && Date.now() - old.at < FRESH) return old.list;
  const list = git(folder, ...safe(), "ls-files", "-z", "--cached", "--others", "--exclude-standard").then((out) => [...new Set(out.split("\0"))].filter(Boolean), () => tree(folder).filter((f) => !f.endsWith("/")));
  if (lists.size > 20) lists.clear();
  lists.set(folder, { at: Date.now(), list });
  return list;
}

// the letters in order anywhere in the path come last
function rank(file, q) {
  const low = file.toLowerCase();
  const base = low.slice(low.lastIndexOf("/") + 1);
  if (base === q) return 0;
  if (base.startsWith(q)) return 1;
  if (base.includes(q)) return 2;
  if (low.includes(q)) return 3;
  let i = -1;
  for (const c of q) if ((i = low.indexOf(c, i + 1)) < 0) return -1;
  return 4;
}

export async function find(agent, q) {
  const want = String(q || "").toLowerCase();
  const best = [[], [], [], [], []];
  for (const r of roots(agent)) for (const f of await names(r.folder)) {
    const n = rank(f, want);
    if (n >= 0) best[n].push(r.name ? `${r.name}:${f}` : f);
  }
  return best.flatMap((l) => l.sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).slice(0, MOST)).slice(0, MOST);
}
