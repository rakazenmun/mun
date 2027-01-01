import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { oops } from "../log.js";
import * as keys from "./keys.js";
import * as run from "./run.js";

// null when the files aren't there, like after a git pull with no npm install
function file(name) {
  try {
    return fs.readFileSync(fileURLToPath(import.meta.resolve(name)));
  } catch {
    return null;
  }
}
const libs = { "xterm.js": "@xterm/xterm/lib/xterm.mjs", "xterm.css": "@xterm/xterm/css/xterm.css", "fit.js": "@xterm/addon-fit/lib/addon-fit.mjs", "links.js": "@xterm/addon-web-links/lib/addon-web-links.mjs" };

const say = (res, code, data) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
};

function live(req, res, id, tid, key) {
  const view = {
    send: (x) => res.destroyed || res.write(`${JSON.stringify(x)}\n`),
    end: () => res.destroy(),
  };
  let left;
  const off = keys.watch(key, view.end);
  const ping = setInterval(() => res.write("\n"), 20000);
  res.on("close", () => {
    clearInterval(ping);
    off();
    left?.();
  });
  try {
    const head = () => res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    left = run.watch(id, tid, { ...view, send: (x) => (res.headersSent || head(), view.send(x)) });
  } catch (err) {
    off();
    clearInterval(ping);
    throw err;
  }
}

const acts = [
  ["GET", /^\/shell\/run\/(\w+)$/, (b, id) => run.list(id)],
  ["POST", /^\/shell\/run\/(\w+)$/, (b, id) => run.open(id, b)],
  ["POST", /^\/shell\/run\/(\w+)\/(\w+)\/type$/, (b, id, tid) => run.type(id, tid, b.text, b.view)],
  ["POST", /^\/shell\/run\/(\w+)\/(\w+)\/size$/, (b, id, tid) => run.resize(id, tid, b)],
  ["POST", /^\/shell\/run\/(\w+)\/(\w+)\/saw$/, (b, id, tid) => run.saw(id, tid, b)],
  ["DELETE", /^\/shell\/run\/(\w+)\/(\w+)$/, (b, id, tid) => run.close(id, tid)],
];

export async function serve(req, res, url, body) {
  const lib = libs[url.pathname.slice("/shell/".length)];
  if (lib && req.method === "GET") {
    const data = file(lib);
    if (!data) return say(res, 404, { error: "This part of mun is missing." });
    res.writeHead(200, { "content-type": lib.endsWith("css") ? "text/css" : "text/javascript", "cache-control": "no-store" });
    return res.end(data);
  }
  const key = req.headers["x-mun-shell"];
  if (!keys.fits(key)) return say(res, 401, { error: "Open the terminal again." });
  try {
    const [, id, tid] = (req.method === "GET" && /^\/shell\/run\/(\w+)\/(\w+)\/live$/.exec(url.pathname)) || [];
    if (tid) return live(req, res, id, tid, key);
    const act = acts.find(([m, re]) => m === req.method && re.test(url.pathname));
    if (!act) return say(res, 404, { error: "Not found." });
    const b = req.method === "POST" ? await body(req, 8e6) : {};
    say(res, 200, (await act[2](b, ...act[1].exec(url.pathname).slice(1))) ?? {});
  } catch (err) {
    if (!err.gone) oops("Terminal", err);
    say(res, err.gone ? 404 : 400, { error: err.message, gone: err.gone });
  }
}
