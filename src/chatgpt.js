import http from "node:http";
import crypto from "node:crypto";
import * as store from "./store.js";

const auth = process.env.MUN_CHATGPT_AUTH || "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const dead = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"];
const b64 = (buf) => Buffer.from(buf).toString("base64url");
const refreshing = new Map();
let config;

function data() {
  const d = store.load("chatgpt.json", {});
  if (!d.host) {
    d.host = `urn:uuid:${crypto.randomUUID()}`;
    d.creds = {};
    store.save("chatgpt.json", d);
  }
  return d;
}

function keep(keyId, creds) {
  const d = data();
  if (creds) d.creds[keyId] = creds;
  else delete d.creds[keyId];
  store.save("chatgpt.json", d);
}

async function discover() {
  if (!config) {
    const res = await fetch(`${auth}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`Couldn't reach ChatGPT sign-in (${res.status}).`);
    config = await res.json();
  }
  return config;
}

async function post(url, form) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok) throw Object.assign(new Error(body.error_description || body.error || `ChatGPT sign-in failed (${res.status}).`), { code: body.error, status: res.status });
  return body;
}

async function check(idToken, clientId, nonce) {
  const [head, body, sig] = idToken.split(".");
  const h = JSON.parse(Buffer.from(head, "base64url"));
  const claims = JSON.parse(Buffer.from(body, "base64url"));
  const conf = await discover();
  const { keys } = await (await fetch(conf.jwks_uri)).json();
  const jwk = keys.find((k) => k.kid === h.kid) || keys[0];
  const ok = crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
  const aud = [].concat(claims.aud);
  if (!ok || claims.iss !== conf.issuer || !aud.includes(clientId) || claims.nonce !== nonce || claims.exp * 1000 < Date.now()) throw new Error("ChatGPT's sign-in reply didn't check out, so mun didn't keep it.");
  return claims;
}

function page(text) {
  return `<!doctype html><meta charset="utf-8"><title>mun</title><body style="font:16px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;color:#222"><p>${text}</p></body>`;
}

export function signIn(keyId, done) {
  const verifier = b64(crypto.randomBytes(32));
  const state = b64(crypto.randomBytes(16));
  const nonce = b64(crypto.randomBytes(16));
  const d = data();
  const old = keyId && d.creds[keyId];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname !== "/auth/callback") return res.writeHead(404).end();
    const q = url.searchParams;
    if (q.get("state") !== state) return res.writeHead(400, { "content-type": "text/html" }).end(page("This sign-in link is old. Start again from mun."));
    server.close();
    clearTimeout(timer);
    try {
      if (q.get("error")) throw new Error(q.get("error_description") || "ChatGPT sign-in was cancelled.");
      const clientId = q.get("client_id") || old?.clientId;
      const conf = await discover();
      const t = await post(conf.token_endpoint || `${auth}/api/accounts/oauth/token`, { grant_type: "authorization_code", client_id: clientId, code: q.get("code"), code_verifier: verifier, redirect_uri: redirect, resource });
      const claims = await check(t.id_token, clientId, nonce);
      const granted = String(t.scope || "").split(" ").filter(Boolean);
      const plan = granted.includes("chatgpt.tokens.use.direct");
      const key = store.putKey({ provider: "chatgpt", label: claims.email || "ChatGPT", account: claims.sub, plan });
      keep(key.id, { clientId, issuer: conf.issuer, sub: claims.sub, email: claims.email || "", access: t.access_token, refresh: t.refresh_token, idToken: t.id_token, expires: Date.now() + (t.expires_in || 3600) * 1000, scopes: granted, saved: new Date().toISOString() });
      res.writeHead(200, { "content-type": "text/html" }).end(page(plan ? "You're signed in. You can close this tab and go back to mun." : "You're signed in, but plan usage wasn't shared, so mun can't use it yet. You can close this tab."));
      done(null, key);
    } catch (err) {
      res.writeHead(400, { "content-type": "text/html" }).end(page("Sign-in didn't finish. Go back to mun to try again."));
      done(err);
    }
  });
  const timer = setTimeout(() => server.close(), 10 * 60 * 1000);
  let redirect;
  return new Promise((ok, fail) => {
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
      const q = new URLSearchParams({
        client_id: old?.clientId || "dynamic_agent_client",
        ext_agent_host_id: d.host,
        response_type: "code",
        redirect_uri: redirect,
        scope: scopes,
        resource,
        state,
        nonce,
        code_challenge_method: "S256",
        code_challenge: b64(crypto.createHash("sha256").update(verifier).digest()),
      });
      if (!old) q.set("agent_name_hint", "mun");
      ok(`${auth}/api/accounts/authorize?${q}`);
    });
  });
}

async function renew(keyId) {
  const c = data().creds[keyId];
  if (!c?.refresh) throw Object.assign(new Error("Sign in with ChatGPT again on the API Keys page."), { code: "signin" });
  const conf = await discover();
  try {
    const t = await post(conf.token_endpoint || `${auth}/api/accounts/oauth/token`, { grant_type: "refresh_token", client_id: c.clientId, refresh_token: c.refresh, resource });
    Object.assign(c, { access: t.access_token, refresh: t.refresh_token || c.refresh, expires: Date.now() + (t.expires_in || 3600) * 1000, scopes: t.scope ? t.scope.split(" ") : c.scopes, saved: new Date().toISOString() });
    if (t.id_token) c.idToken = t.id_token;
    keep(keyId, c);
  } catch (err) {
    if (dead.includes(err.code)) {
      keep(keyId, { ...c, access: "", refresh: "" });
      throw Object.assign(new Error("Your ChatGPT sign-in ended. Sign in with ChatGPT again on the API Keys page."), { code: "signin" });
    }
    throw err;
  }
  return c;
}

export async function token(keyId) {
  let c = data().creds[keyId];
  if (!c?.access || c.expires - Date.now() < 120000) {
    if (!refreshing.has(keyId)) refreshing.set(keyId, renew(keyId).finally(() => refreshing.delete(keyId)));
    c = await refreshing.get(keyId);
  }
  if (!c.scopes.includes("chatgpt.tokens.use.direct")) throw Object.assign(new Error("This ChatGPT sign-in didn't share plan usage. Sign in again and allow it, or use an API key."), { code: "signin" });
  return c.access;
}

export async function signOut(keyId) {
  const c = data().creds[keyId];
  keep(keyId, null);
  if (!c?.refresh) return;
  try {
    const conf = await discover();
    if (conf.revocation_endpoint) await post(conf.revocation_endpoint, { token: c.refresh, token_type_hint: "refresh_token", client_id: c.clientId });
  } catch {}
}
