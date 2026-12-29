import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { mockServer } from "./mock.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-cg-"));
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const mock = await mockServer();
process.env.MUN_CHATGPT_AUTH = mock.url;
process.env.MUN_CHATGPT_URL = mock.url + "/cg";
const { start } = await import("../src/server.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, body: await res.json() };
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = await check();
    if (out) return out;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test.after(() => {
  server.close();
  mock.server.close();
});

const full = "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
const said = (text) => [
  { type: "response.output_text.delta", delta: text },
  { type: "response.completed", response: { id: "r", status: "completed", output: [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc" }, { type: "function_call", id: "fc_1", call_id: "c1", namespace: "mun", name: "send_message", arguments: JSON.stringify({ to: "user", text }), status: "completed" }], usage: { input_tokens: 50, output_tokens: 5 } } },
];

async function signIn(scope = full) {
  const { url } = (await api("POST", "/api/chatgpt", {})).body;
  const q = new URL(url).searchParams;
  mock.queue.siwc = { nonce: q.get("nonce"), scope };
  const back = await fetch(`${q.get("redirect_uri")}?code=abc&scope=${encodeURIComponent(scope)}&state=${q.get("state")}&client_id=oaiapp_test`);
  assert.equal(back.status, 200);
  return q;
}

test("sign in with chatgpt uses pkce and keeps tokens in a private file", async () => {
  const q = await signIn();
  assert.ok(q.get("redirect_uri").startsWith("http://127.0.0.1:") && q.get("redirect_uri").endsWith("/auth/callback"));
  assert.equal(q.get("client_id"), "dynamic_agent_client");
  assert.equal(q.get("agent_name_hint"), "mun");
  assert.match(q.get("ext_agent_host_id"), /^urn:uuid:/);
  assert.equal(q.get("resource"), "https://api.openai.com/v1");
  assert.ok(q.get("scope").includes("chatgpt.tokens.use.direct"));
  const swap = mock.seen.find((s) => s.url === "/api/accounts/oauth/token").body;
  assert.equal(swap.client_id, "oaiapp_test");
  assert.equal(crypto.createHash("sha256").update(swap.code_verifier).digest("base64url"), q.get("code_challenge"));
  assert.equal(swap.redirect_uri, q.get("redirect_uri"));
  const file = path.join(home, "chatgpt.json");
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const keys = (await api("GET", "/api/state")).body.keys;
  const key = keys.find((k) => k.provider === "chatgpt");
  assert.equal(key.label, "ben@example.com");
  assert.ok(!JSON.stringify(keys).includes("at-0") && !fs.readFileSync(path.join(home, "keys.json"), "utf8").includes("rt-0"));
  assert.deepEqual((await api("GET", `/api/keys/${key.id}/models`)).body.models, ["gpt-6.2-sol"]);
});

test("a chatgpt agent sends plan-safe requests and refreshes its token", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.provider === "chatgpt");
  const a = (await api("POST", "/api/agents", { keyId: key.id, name: "Gpt", model: "gpt-6.2-sol" })).body;
  mock.queue.chatgpt.push(said("hi there"));
  await api("POST", "/api/chat", { to: "Gpt", text: "hello" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "msg" && e.text === "hi there"));
  let req = mock.seen.filter((s) => s.url === "/cg/responses").at(-1);
  assert.equal(req.headers.authorization, "Bearer at-0");
  assert.equal(req.body.store, false);
  assert.equal(req.body.stream, true);
  for (const k of ["temperature", "max_output_tokens", "top_p", "metadata", "user", "previous_response_id", "truncation"]) assert.ok(!(k in req.body), k);
  assert.equal(req.body.tools[0].type, "namespace");
  assert.ok(req.body.tools[0].tools.some((t) => t.name === "send_message"));
  assert.ok(Array.isArray(req.body.input) && !req.body.input.some((i) => i.role === "system"));

  const file = path.join(home, "chatgpt.json");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  d.creds[key.id].expires = Date.now() - 1000;
  fs.writeFileSync(file, JSON.stringify(d), { mode: 0o600 });
  mock.queue.chatgpt.push(said("again"));
  await api("POST", "/api/chat", { to: "Gpt", text: "more" });
  await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.some((e) => e.type === "msg" && e.text === "again"));
  const refresh = mock.seen.filter((s) => s.url === "/api/accounts/oauth/token").at(-1).body;
  assert.deepEqual(refresh, { grant_type: "refresh_token", client_id: "oaiapp_test", refresh_token: "rt-0", resource: "https://api.openai.com/v1" });
  req = mock.seen.filter((s) => s.url === "/cg/responses").at(-1);
  assert.equal(req.headers.authorization, "Bearer at-1");
  const kept = JSON.parse(fs.readFileSync(file, "utf8")).creds[key.id];
  assert.deepEqual([kept.access, kept.refresh, kept.expires > Date.now() + 60000], ["at-1", "rt-1", true]);
  const replay = req.body.input.find((i) => i.type === "function_call");
  assert.ok(replay && !replay.id && replay.namespace === "mun");
  assert.ok(req.body.input.some((i) => i.type === "reasoning" && i.encrypted_content === "enc"));
});

test("plan limits and ended sign-ins read as plain lines", async () => {
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.provider === "chatgpt");
  const a = (await api("GET", "/api/state")).body.agents.find((x) => x.name === "Gpt");
  mock.queue.chatgpt.push([{ type: "response.failed", response: { status: "failed", error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } } }]);
  await api("POST", "/api/chat", { to: "Gpt", text: "one more" });
  const err = await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.findLast((e) => e.type === "error"));
  assert.equal(err.text, "Your ChatGPT plan's usage limit is reached.");

  const file = path.join(home, "chatgpt.json");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  d.creds[key.id].expires = 0;
  fs.writeFileSync(file, JSON.stringify(d), { mode: 0o600 });
  mock.queue.siwc.refreshError = "refresh_token_expired";
  await api("POST", "/api/chat", { to: "Gpt", text: "still there?" });
  const gone = await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.findLast((e) => e.type === "error" && e !== err && /sign-in ended/.test(e.text)));
  assert.match(gone.text, /Sign in with ChatGPT again/);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).creds[key.id].refresh, "");
});

test("a sign-in without plan sharing makes no model calls", async () => {
  mock.queue.siwc.refreshError = null;
  const before = mock.seen.filter((s) => s.url === "/cg/responses").length;
  await signIn("email openid profile offline_access");
  const key = (await api("GET", "/api/state")).body.keys.find((k) => k.provider === "chatgpt");
  assert.equal(key.plan, false);
  const a = (await api("GET", "/api/state")).body.agents.find((x) => x.name === "Gpt");
  await api("POST", "/api/chat", { to: "Gpt", text: "go" });
  const err = await until(async () => (await api("GET", `/api/agents/${a.id}`)).body.events.findLast((e) => e.type === "error" && /didn't share plan usage/.test(e.text)));
  assert.ok(err);
  assert.equal(mock.seen.filter((s) => s.url === "/cg/responses").length, before);
});

test("sign-in comes back to the port mun was opened on, and not through an address", async () => {
  const { request } = await import("node:http");
  const ask = (host) => new Promise((done) => request({ host: "127.0.0.1", port: server.address().port, method: "POST", path: "/api/chatgpt", headers: { host, "x-mun-token": token } }, async (res) => {
    let text = "";
    for await (const d of res) text += d;
    done(JSON.parse(text));
  }).end("{}"));
  const { url } = await ask("127.0.0.1:5093");
  assert.equal(new URL(url).searchParams.get("redirect_uri"), "http://127.0.0.1:5093/auth/callback");
  const old = await fetch(`${base}/auth/callback?state=nope&code=x`);
  assert.equal(old.status, 400);
  assert.match(await old.text(), /This sign-in link is old/);
});
