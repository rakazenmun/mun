import crypto from "node:crypto";
import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

export async function serve({ key, oauth, session } = {}) {
  const open = new Map();
  const seen = { auth: [], tokens: 0 };
  let token = "";
  const server = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    const body = await new Promise((done) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => done(b));
    });
    const send = (code, data, head = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...head });
      res.end(JSON.stringify(data));
    };
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp" || url.pathname === "/.well-known/oauth-protected-resource") return send(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname === "/.well-known/oauth-authorization-server") return send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"] });
    if (url.pathname === "/register") return send(201, { ...JSON.parse(body), client_id: "client-1" });
    if (url.pathname === "/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code" && p.get("code") !== "good") return send(400, { error: "invalid_grant" });
      seen.tokens++;
      token = `tok-${seen.tokens}`;
      return send(200, { access_token: token, token_type: "Bearer", refresh_token: "refresh-1", expires_in: 3600 });
    }
    if (url.pathname !== "/mcp") return send(404, {});
    seen.auth.push(req.headers.authorization || "");
    if (key && req.headers["x-api-key"] !== key) return send(401, { error: "no key" });
    if (oauth && req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    const had = req.headers["mcp-session-id"];
    if (session && had) return open.has(had) ? open.get(had).handleRequest(req, res, body ? JSON.parse(body) : undefined) : send(404, { jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null });
    const mcp = new McpServer({ name: "web", version: "1.0.0" });
    mcp.registerTool("ping", { description: "Answers pong.", inputSchema: { n: z.number().optional() } }, async () => ({ content: [{ type: "text", text: "pong" }] }));
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: session ? () => crypto.randomUUID() : undefined, onsessioninitialized: (id) => open.set(id, t), enableJsonResponse: true });
    await mcp.connect(t);
    await t.handleRequest(req, res, body ? JSON.parse(body) : undefined);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, seen, url: `http://127.0.0.1:${server.address().port}/mcp`, expire: () => (token = "gone"), restart: () => open.clear() };
}
