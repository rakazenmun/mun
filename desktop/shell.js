import { protocol } from "electron";
import { csp } from "../src/shell/csp.js";

const own = "mun-shell://app";

export const register = () => protocol.registerSchemesAsPrivileged([{ scheme: "mun-shell", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const no = (status) => new Response(null, { status });

export function serve(url, key) {
  protocol.handle("mun-shell", async (req) => {
    const at = new URL(req.url);
    if (at.origin !== own && `${at.protocol}//${at.host}` !== own) return no(404);
    if (!/^\/shell\/(run\/[\w/]+|[\w.]+)$/.test(at.pathname)) return no(404);
    const run = at.pathname.startsWith("/shell/run/");
    // only the terminal's own page can add this, any other page would have to ask first
    if (run && req.headers.get("x-mun-shell") !== "app") return no(403);
    if (!run && req.method !== "GET") return no(405);
    const stop = new AbortController();
    req.signal.addEventListener("abort", () => stop.abort());
    const res = await fetch(url + at.pathname.slice(1), {
      method: req.method,
      headers: { "content-type": "application/json", ...(run && { "x-mun-shell": key() }) },
      body: req.method === "POST" ? await req.arrayBuffer() : undefined,
      signal: stop.signal,
    }).catch(() => null);
    if (!res) return no(502);
    const headers = { "content-type": res.headers.get("content-type"), "cache-control": "no-store" };
    if (at.pathname === "/shell/index.html") headers["content-security-policy"] = csp(new URL(url).origin);
    return new Response(res.body, { status: res.status, headers });
  });
}
