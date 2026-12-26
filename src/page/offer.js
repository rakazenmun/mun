import fs from "node:fs";
import path from "node:path";
import { folded, real } from "../tools.js";
import { ready } from "./view.js";
import { roots } from "../roots.js";

const made = /\.(html?|jsx|tsx|vue|svelte|astro)$/i;
const said = /\b(web ?(page|site|app)s?|landing page|front-?end|html|css|react|vue|svelte|next\.?js|vite|tailwind|localhost)\b/i;
const seen = new WeakMap();

function hasPages(folder) {
  const dirs = [real(folder)];
  for (let n = 0; dirs.length && n < 2000; ) {
    const dir = dirs.shift();
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const it of items) {
      n++;
      if (it.isDirectory() && !folded(it.name)) dirs.push(path.join(dir, it.name));
      else if (it.isFile() && made.test(it.name)) return true;
    }
  }
  return false;
}

const hints = (e) => (e.type === "msg" && e.dir === "in" ? said.test(e.text) : e.type === "tool" && ["write_file", "edit_file", "fetch_url"].includes(e.name) && made.test(e.label) && !/^https?:/i.test(e.label));

export function forPages(r) {
  const s = seen.get(r) || { at: 0 };
  seen.set(r, s);
  if (s.on || !ready()) return !!s.on;
  if (!s.at) s.on = roots(r.data).some((x) => hasPages(x.folder));
  s.on ||= r.events.some((e) => e.n > s.at && hints(e));
  s.at = r.seq || 1;
  return s.on;
}
