import fs from "node:fs";
import path from "node:path";
import { doorTo, spotFor, trees } from "./tools.js";

const types = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".pdf": "application/pdf" };
const plain = "application/octet-stream";
const lonely = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

const named = (name) => `filename="${name.replace(/[^\w.() -]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

export function give(req, res, { fd, size, name, type }, save) {
  res.writeHead(200, {
    "content-type": (save ? "" : type) || plain,
    "content-length": size,
    "content-disposition": `${save ? "attachment" : "inline"}; ${named(name)}`,
    "cache-control": "no-store",
    "content-security-policy": lonely,
    "cross-origin-resource-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });
  if (req.method === "HEAD" || !size) {
    fs.closeSync(fd);
    return res.end();
  }
  const file = fs.createReadStream(null, { fd, start: 0, end: size - 1 });
  file.on("error", () => res.destroy());
  res.on("close", () => file.destroy());
  file.pipe(res);
}

export function upload({ file, name, type, image }) {
  const fd = fs.openSync(file, "r");
  return { fd, size: fs.fstatSync(fd).size, name, type: image || type === types[".pdf"] ? type : "" };
}

export function own(agent, p) {
  const spot = spotFor(agent, p);
  return { ...doorTo(spot), name: path.basename(spot.full), type: types[path.extname(spot.full).toLowerCase()] };
}

// names
const bare = (name) => {
  const p = name.trim().replace(/^sandbox:.*\//i, "").replace(/^file:(?:\/\/(?=\/))?/i, "").replace(/^\.\//, "");
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

function at(agent, p) {
  try {
    const spot = spotFor(agent, p);
    return fs.lstatSync(spot.full, { throwIfNoEntry: false })?.isFile() ? spot.path : "";
  } catch {
    return "";
  }
}

export function find(agent, names) {
  let all;
  const one = (p) => {
    const hits = (all ??= trees(agent)).filter((f) => f.endsWith(`/${p}`));
    return hits.length === 1 ? hits[0] : "";
  };
  return Object.fromEntries(names.map(String).filter((n) => n && n.length < 1000).slice(0, 300).map((n) => [n, at(agent, n.trim()) || at(agent, bare(n)) || one(bare(n))]));
}
