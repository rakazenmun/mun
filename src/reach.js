import http from "node:http";
import https from "node:https";
import tls from "node:tls";

const BIG = 20e6;
let roots;

function trusted() {
  try {
    roots ??= [...tls.getCACertificates("default"), ...tls.getCACertificates("system")];
  } catch {
    roots = null;
  }
  return roots || undefined;
}

export function address(input) {
  const text = String(input || "").trim();
  let u;
  try {
    u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {}
  if (!u?.hostname || !/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error("That isn't a web address. It looks like https://example.com.");
  return u.origin + u.pathname.replace(/\/+$/, "");
}

const noCert = /CERT|SIGNATURE|ISSUER|ERR_TLS/;

function why(err, host) {
  if (err.name === "TimeoutError" || err.name === "AbortError") return `${host} took too long to answer. Try again.`;
  if (noCert.test(err.code)) return `mun can't tell if ${host} is the real one, because this computer doesn't trust its certificate. Nothing was sent.`;
  return `Couldn't reach ${host}. Check the address and your internet, then try again.`;
}

export function reach(base, { headers = {}, own } = {}) {
  const at = new URL(address(base));
  const root = at.pathname.replace(/\/$/, "");
  const { request } = at.protocol === "https:" ? https : http;

  return async (path, { data, method, headers: more, raw } = {}) => {
    const url = new URL(at.origin + root + path);
    if (!path.startsWith("/") || url.origin !== at.origin || !url.pathname.startsWith(`${root}/`)) throw new Error(`mun only talks to ${at.host} here.`);
    const body = data === undefined ? undefined : JSON.stringify(data);
    const got = await new Promise((done, fail) => {
      const req = request(url, {
        method: method || (body === undefined ? "GET" : "POST"),
        headers: { accept: "application/json", "user-agent": "mun", ...headers, ...more, ...(body !== undefined && { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) },
        ca: own ? trusted() : undefined,
        agent: false,
        signal: AbortSignal.timeout(30000),
      });
      req.on("error", fail);
      req.on("response", (res) => {
        const parts = [];
        let size = 0;
        res.on("data", (d) => {
          if ((size += d.length) > BIG) return req.destroy(Object.assign(new Error("big"), { big: true }));
          parts.push(d);
        });
        res.on("error", fail);
        res.on("end", () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString("utf8") }));
      });
      req.end(body);
    }).catch((err) => {
      throw new Error(err.big ? `${at.host} sent back too much for mun to read.` : why(err, at.host));
    });
    let out = null;
    try {
      out = JSON.parse(got.text);
    } catch {}
    if (raw && (got.status < 300 || got.status === 304)) return { ...got, out };
    if (got.status < 300) {
      if (out === null) throw new Error(`${at.host} sent back something mun couldn't read. Check the address.`);
      return out;
    }
    const wait = Number(got.headers["retry-after"]);
    throw Object.assign(new Error(got.status < 400 ? `${at.host} sends you to another address. Open it in your browser and use the address you end up at.` : `${at.host} answered ${got.status}.`), { status: got.status, headers: got.headers, out, ...(wait > 0 && { until: Date.now() + wait * 1000 }) });
  };
}
