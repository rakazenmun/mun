import http from "node:http";
import tls from "node:tls";

// a work computer often reads all traffic with a certificate of its own, or has a proxy as the only way out.
// browsers know both from the system, and node looks at neither
export function trust() {
  try {
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("default"), ...tls.getCACertificates("system")])]);
  } catch {}
}

const here = ["localhost", "127.0.0.1", "::1", "[::1]"];

export const proxyOf = (said) => /^\s*(PROXY|HTTPS)\s+([^\s;]+)/i.exec(said || "")?.slice(1).join(" ").replace(/^PROXY /i, "http://").replace(/^HTTPS /i, "https://") || "";

let now = "";
let back = null;

// plain http stays direct, that's a model on this computer or in the next room
export function through(proxy, env = process.env) {
  const out = env.HTTPS_PROXY || env.https_proxy || proxy || "";
  if (out === now || !http.setGlobalProxyFromEnv) return;
  back?.();
  back = null;
  now = out;
  if (!out) return;
  try {
    back = http.setGlobalProxyFromEnv({ HTTPS_PROXY: out, NO_PROXY: [env.NO_PROXY || env.no_proxy, ...here].filter(Boolean).join(",") });
  } catch {}
}
