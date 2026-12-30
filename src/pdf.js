import fs from "node:fs";

const lib = /^\/pdf\/lib\/(pdfjs[\w-]*\.mjs)$/;

export const isLib = (path) => lib.test(path);

export function serve(res, path) {
  let data = null;
  try {
    data = fs.readFileSync(new URL(path.match(lib)[1], import.meta.resolve("unpdf/pdfjs")));
  } catch {}
  res.writeHead(data ? 200 : 404, { "content-type": "text/javascript", "cache-control": "no-store", "access-control-allow-origin": "*" });
  res.end(data || "");
}

export const csp = (from) => `default-src 'none'; script-src ${from} 'wasm-unsafe-eval'; style-src ${from} 'unsafe-inline'; img-src blob: data:; font-src blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts`;
