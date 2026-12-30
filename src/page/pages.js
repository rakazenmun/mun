import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import * as box from "../box.js";
import * as docs from "../docs.js";
import * as rules from "../rules.js";
import { folded, real } from "../tools.js";
import { eachRepo, showOf } from "../roots.js";
import { mine, spot } from "./gate.js";
import { barred, boxed } from "./view.js";

const MOST = 30;
const LAST = 300;
const said = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?:\/[^\s"'<>`)\]\\]*)?/gi;
const onPort = /\b(?:listening|running|serving|started|server|ready)\b[^\n]{0,60}?\bport\b\D{0,3}(\d{2,5})\b/gi;
const paint = /\x1b\[[\d;]*m/g;

export async function up(agent, port) {
  const s = boxed(agent) ? await box.reach(agent, port).catch(() => null) : await new Promise((done) => {
    const c = net.connect({ host: "localhost", port, timeout: 800 });
    c.once("connect", () => done(c)).once("timeout", () => (c.destroy(), done(null))).once("error", () => done(null));
  });
  s?.destroy();
  return !!s;
}

export function heard(events) {
  const seen = new Map();
  for (const e of events.slice(-LAST).toReversed()) {
    if (!["tool", "text", "msg"].includes(e.type)) continue;
    const text = `${e.type === "tool" ? `${e.label}\n${String(e.output || "").slice(-20000)}` : e.text}`.replace(paint, "");
    const found = [...text.matchAll(said)].map((m) => m[0].replace(/[.,;:!?*]+$/, ""));
    for (const m of text.matchAll(onPort)) if (Number(m[1]) < 65536) found.push(`http://localhost:${m[1]}`);
    for (const url of found) {
      if (!URL.canParse(url)) continue;
      const { origin, port, pathname } = new URL(url);
      const key = Number(port) || 80;
      const old = seen.get(key);
      if (!old) seen.set(key, `${origin.replace(/\/\/(127\.0\.0\.1|0\.0\.0\.0|\[::1?\])/, "//localhost")}/`);
      else if (pathname === "/") continue;
      if (seen.size > 7) return seen;
    }
  }
  return seen;
}

const needs = (full) => {
  const text = fs.readFileSync(full, { encoding: "utf8" }).slice(0, 50000);
  return /<script[^>]+src=["'][^"']+\.(jsx|tsx|ts|mts)["']/i.test(text) || /%PUBLIC_URL%/.test(text);
};

function found(agent) {
  const out = [];
  const files = [];
  for (const repo of eachRepo(agent)) {
    const top = real(repo.folder);
    const shut = rules.shut(repo);
    const dirs = [["", 0]];
    for (let n = 0; dirs.length && n < 3000 && out.length < MOST * 2; ) {
      const [dir, depth] = dirs.shift();
      let items = [];
      try {
        items = fs.readdirSync(path.join(top, dir), { withFileTypes: true });
      } catch {}
      for (const it of items) {
        n++;
        const rel = path.join(dir, it.name);
        if (it.name.startsWith(".") || shut?.(rel)) continue;
        if (it.isDirectory() && !folded(it.name)) dirs.push([rel, depth + 1]);
        else if (it.isFile() && docs.kindOf(it.name) && !it.name.startsWith("~$")) files.push({ page: showOf({ name: repo.spot }, rel.split(path.sep).join("/")), kind: "doc", at: fs.statSync(path.join(top, rel), { throwIfNoEntry: false })?.mtimeMs || 0 });
        else if (it.isFile() && /\.html?$/i.test(it.name)) out.push({ page: showOf({ name: repo.spot }, rel.split(path.sep).join("/")), kind: "file", depth, first: /^index\.html?$/i.test(it.name), full: path.join(top, rel) });
      }
    }
  }
  const made = files.sort((a, b) => b.at - a.at).slice(0, MOST);
  return [made, out.sort((a, b) => b.first - a.first || a.depth - b.depth || (a.page < b.page ? -1 : 1)).slice(0, MOST).map(({ page, kind, full }) => ({ page, kind, full, ...(needs(full) && { needs: true }) }))];
}

export async function pages({ data, events }) {
  const list = [...heard(events)].filter(([port, url]) => (boxed(data) || !mine.has(port)) && !barred(data, spot(url).key));
  const on = await Promise.all(list.map(([port]) => up(data, port)));
  const [made, files] = found(data);
  const last = (f) => fs.statSync(f.full, { throwIfNoEntry: false })?.mtimeMs || 0;
  const fresh = made.length > 0 && files.every((f) => last(f) < made[0].at);
  const rest = [...files.filter((f) => !f.needs), ...files.filter((f) => f.needs)].map(({ full, ...f }) => f);
  return [...list.filter((x, i) => on[i]).map(([, url]) => ({ page: url, kind: "server" })), ...(fresh ? [...made, ...rest] : [...rest, ...made])];
}
