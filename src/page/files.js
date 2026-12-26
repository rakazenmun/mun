import fs from "node:fs";
import path from "node:path";
import { resolve, grab } from "../tools.js";

const types = { ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".map": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/plain", ".csv": "text/csv", ".xml": "application/xml" };
const text = /^(text|application\/(json|xml|manifest))|svg/;
const MOST = 2e8;

export const isPage = (p) => /\.html?$/i.test(p);

const hidden = (show) => show.split(path.sep).some((n) => n.startsWith(".") && n !== "." && n !== ".well-known");

export function nearby(folder, rel, shut) {
  const spot = resolve(folder, rel);
  if (!spot.inside || hidden(spot.show)) return "";
  const { dir, name, ext } = path.parse(spot.full);
  const low = name.toLowerCase();
  const like = (f) => {
    const x = path.parse(f);
    const n = x.name.toLowerCase();
    return f !== name + ext && x.ext.toLowerCase() === ext.toLowerCase() && n.length > 1 && !shut?.(path.join(path.dirname(spot.show), f)) && (n.includes(low) || low.includes(n));
  };
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith(".")).find(like) : "";
}

const stamp = (full) => {
  const f = fs.statSync(full, { throwIfNoEntry: false });
  return f?.isFile() ? `${f.mtimeMs} ${f.size}` : "";
};

export const stale = (seen) => [...seen].some(([full, was]) => stamp(full) !== was);

export function files(agent, base, shut, seen = new Map()) {
  const find = (rel) => {
    const spot = resolve(agent.folder, `./${rel}`);
    if (!spot.inside || hidden(spot.show) || shut()?.(spot.show)) return null;
    const stat = fs.statSync(spot.full, { throwIfNoEntry: false });
    if (!stat?.isDirectory() && seen.size < 500) seen.set(spot.full, stamp(spot.full));
    if (stat?.isDirectory()) return find(path.join(spot.show, "index.html"));
    return stat?.isFile() && stat.size <= MOST ? spot : null;
  };
  return (url, res) => {
    let data;
    let spot;
    try {
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const top = base();
      spot = find(rel) || (top !== "." && find(path.join(top, rel)));
      data = spot && grab(spot);
    } catch {}
    if (!data) return res.writeHead(404, { "content-type": "text/plain" }).end("Not found.");
    const type = types[path.extname(spot.full).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "content-type": text.test(type) ? `${type}; charset=utf-8` : type, "cache-control": "no-store" }).end(data);
  };
}
