import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".webp": "image/webp", ".gif": "image/gif", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".xml": "text/xml", ".txt": "text/plain" };

export function serve(root) {
  return new Promise((done) => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end("no"); }
      const ext = path.extname(file);
      let body = fs.readFileSync(file);
      const head = { "content-type": types[ext] || "application/octet-stream", "cache-control": "max-age=600" };
      if ([".html", ".css", ".js", ".svg", ".xml"].includes(ext)) { body = zlib.gzipSync(body); head["content-encoding"] = "gzip"; }
      head["content-length"] = body.length;
      res.writeHead(200, head);
      res.end(body);
    }).listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${s.address().port}/`, stop: () => s.close() }));
  });
}
