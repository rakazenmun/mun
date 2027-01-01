import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-plain-"));
const { explain } = await import("../src/errors.js");

const fail = (status, body, more) => Object.assign(new Error(typeof body === "string" ? body : JSON.stringify(body)), { status, ...more });
const say = (err, provider, more, model = "m-1") => {
  const e = explain(err, { provider, label: "Mine", ...more }, model);
  return `${e.line} ${e.fix}`;
};
const google = (code, status, message, details) => fail(code, { error: { code, status, message, details } });

test("a wrong Google key offers another key", () => {
  const e = explain(google(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", [{ reason: "API_KEY_INVALID" }]), { provider: "gemini" }, "m-1");
  assert.equal(e.line, "Gemini didn't accept this API key.");
  assert.equal(e.way, "key");
  assert.match(say(google(403, "PERMISSION_DENIED", "Generative Language API has not been used in project 1 before or it is disabled.", [{ reason: "SERVICE_DISABLED" }]), "gemini"), /has not been used in project 1/);
});

test("limits that waiting doesn't lift don't wait", () => {
  const free = explain(google(429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: m-1"), { provider: "gemini" }, "m-1");
  assert.equal(free.line, "m-1 isn't in Gemini's free tier.");
  assert.equal(free.until, 0);
  const big = explain(fail(429, { error: { code: "rate_limit_exceeded", type: "tokens", message: "Request too large for m-1 in organization org-x on tokens per min (TPM): Limit 30000, Requested 52000." } }), { provider: "openai" }, "m-1");
  assert.equal(big.line, "This chat is bigger than OpenAI lets your account send to m-1 in a minute (30,000 tokens).");
  assert.equal(big.until, 0);
  assert.ok(explain(google(429, "RESOURCE_EXHAUSTED", "Quota exceeded, limit: 20"), { provider: "gemini" }, "m-1").until > Date.now());
});

test("a network that gets in the way is named", () => {
  for (const code of ["SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "CERT_HAS_EXPIRED"]) assert.match(say(Object.assign(new TypeError("fetch failed"), { cause: { code } }), "anthropic"), /^Couldn't make a safe connection to Anthropic\. A firewall/);
  assert.match(say(Object.assign(new TypeError("fetch failed"), { cause: { code: "DEPTH_ZERO_SELF_SIGNED_CERT" } }), "custom"), /^Couldn't make a safe connection to Mine\. .*http/);
  assert.match(say(fail(403, "403 <html><h1>403 Forbidden</h1></html>"), "anthropic"), /^Anthropic sent back a web page, .* A VPN/);
  assert.match(say(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "anthropic"), /^Couldn't reach Anthropic/);
});

test("a reply that's garbage never shows the parser's words", () => {
  for (const text of ["Expected property name or '}' in JSON at position 1 (line 1 column 2)", "Unterminated string in JSON at position 20", "Error reading response: malformed server-sent event JSON."]) assert.match(say(new Error(text), "openrouter"), /^OpenRouter sent a reply mun couldn't read\./, text);
});

test("another service's wrong address isn't a missing model", () => {
  const url = "https://api.example.com/v1";
  for (const text of ["404 page not found", "Unknown request URL: POST /v1/chat/completions. Please check the URL for typos."]) assert.match(say(fail(404, text), "custom", { url }), /^Mine has nothing at https:\/\/api\.example\.com\/v1\. Add it again .* right address/);
  assert.match(say(fail(404, { error: { message: "Unknown model list" } }), "custom", { url }, null), /^Mine has nothing at/);
  assert.match(say(fail(404, { error: { message: "The model `m-1` does not exist" } }), "custom", { url }), /^Mine has no model called m-1\./);
  assert.match(say(fail(400, { error: { message: "foo is not a valid model ID" } }), "openrouter"), /^OpenRouter has no model called m-1\./);
});

test("a hotel's sign-in page doesn't send OpenRouter people to fix an address", () => {
  const page = Object.assign(fail(200, "200 OK"), { web: true });
  assert.match(say(page, "openrouter"), /^OpenRouter sent back a web page, .* Your network may want you to sign in first\./);
  assert.match(say(page, "custom", { url: "https://api.example.com" }), /Check its address\. It usually ends in \/v1/);
});

test("a country that's shut out isn't told to fix its key or pay", () => {
  const where = { gemini: [400, "User location is not supported for the API use.", "FAILED_PRECONDITION"], openai: [403, "Country, region, or territory not supported", "unsupported_country_region_territory"], anthropic: [403, "Claude is not available in your region."] };
  for (const [who, [status, message, code]] of Object.entries(where)) {
    const text = say(fail(status, { error: { message, status: code, code } }), who);
    assert.match(text, /doesn't work from where you are\. If you use a VPN/, text);
  }
});

test("an expired Google key and a server that's out of memory say so", () => {
  assert.match(say(fail(400, { error: { message: "API key expired. Please renew the API key.", status: "INVALID_ARGUMENT" } }), "gemini"), /^Gemini didn't accept this API key\./);
  assert.match(say(fail(500, { error: { message: "CUDA out of memory." } }), "custom", { url: "http://127.0.0.1:8000/v1" }), /^Mine ran out of memory for m-1\./);
  assert.match(say(fail(405, "Method Not Allowed"), "custom", { url: "http://127.0.0.1:8000" }), /^Mine has nothing at http:\/\/127/);
});

test("a server that's slow to list its models is called slow", () => {
  assert.match(say(new DOMException("The operation was aborted due to timeout", "TimeoutError"), "custom"), /^Mine took too long to answer, so mun stopped waiting\./);
});

test("LM Studio's own errors say what to do there", () => {
  assert.match(say(fail(404, { error: { message: "No models loaded. Please load a model in the developer page." , code: "model_not_found" } }), "lmstudio"), /^LM Studio has no model loaded\. Load m-1 in LM Studio/);
  for (const text of ["Model unloaded.", "The model has crashed without additional information. (Exit code: 1)", 'Failed to load model "x". Error: insufficient system resources.']) assert.match(say(fail(400, { error: text }), "lmstudio"), /^LM Studio couldn't run m-1\. Load it again/, text);
});

test("a download that failed says why, and not in Ollama's words", () => {
  const get = (text, more) => say(Object.assign(new Error(text), { pulling: true, ...more }), "ollama", {}, "q:4b");
  assert.match(get("write /blobs/sha256-aa-partial: no space left on device"), /^Your disk is full, so q:4b couldn't download\. Free up/);
  assert.match(get("write C:\\blobs\\sha256-aa: There is not enough space on the disk."), /^Your disk is full/);
  assert.match(get('pull model manifest: Get "https://registry.ollama.ai/v2/": dial tcp: lookup registry.ollama.ai: no such host', { away: true }), /^Couldn't reach the download of q:4b\. Check your internet/);
  assert.match(get('Get "https://registry.ollama.ai/v2/": tls: failed to verify certificate: x509: certificate signed by unknown authority'), /^Couldn't make a safe connection/);
  assert.match(get("pull model manifest: file does not exist"), /^Ollama has no model called q:4b\./);
  assert.match(get("digest mismatch, file must be downloaded again: want sha256:a, got sha256:b"), /Download it again\.$/);
  assert.match(get("pull model manifest: 503: <html>busy</html>"), /^Ollama's site can't send q:4b right now\./);
  assert.match(get("open /models/blobs/x: permission denied"), /^Ollama isn't allowed to save q:4b/);
});
