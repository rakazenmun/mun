import crypto from "node:crypto";
import http from "node:http";

const rooms = new Map();
let host = null;

function serve(s, m, done) {
  if (m.method === "initialize") return done({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mun", version: "1" } });
  if (m.method === "ping") return done({});
  if (m.method === "tools/list") return done({ tools: s.tools.map((t) => ({ name: `${s.prefix || ""}${t.name}`, description: t.description, inputSchema: t.params, _meta: { "anthropic/alwaysLoad": true } })) });
  if (m.method !== "tools/call") return done(null, { code: -32601, message: "Method not found" });
  s.called(m.params._meta?.["claudecode/toolUseId"] || crypto.randomUUID(), m.params.name.slice(s.prefix?.length || 0), m.params.arguments || {}, (text, isError) => done({ content: [{ type: "text", text }], isError }));
}

// an ask can wait for hours and http clients give up on a quiet answer after 5 minutes
function drip(res) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(": wait\n\n");
  const beat = setInterval(() => res.write(": wait\n\n"), 30000);
  res.on("close", () => clearInterval(beat));
  return (text) => res.end(`event: message\ndata: ${text}\n\n`);
}

function listen() {
  host ||= new Promise((done, fail) => {
    const server = http.createServer((req, res) => {
      const s = rooms.get((req.headers.authorization || "").replace(/^Bearer /, ""));
      if (!s) return res.writeHead(401).end();
      if (req.method !== "POST") return res.writeHead(405).end();
      const parts = [];
      req.on("data", (d) => parts.push(d));
      req.on("end", () => {
        let m;
        try {
          m = JSON.parse(Buffer.concat(parts));
        } catch {
          return res.writeHead(400).end();
        }
        if (m.id === undefined) return res.writeHead(202).end();
        const put = s.drips && m.method === "tools/call" ? drip(res) : (text) => res.writeHead(200, { "content-type": "application/json" }).end(text);
        serve(s, m, (result, error) => put(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(error ? { error } : { result }) })));
      });
    });
    server.requestTimeout = 0;
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => done(server.address().port));
    server.unref();
  });
  return host;
}

export async function offer(s) {
  const port = await listen();
  const token = crypto.randomBytes(24).toString("hex");
  rooms.set(token, s);
  return { url: `http://127.0.0.1:${port}/`, token, headers: { Authorization: `Bearer ${token}` } };
}

export const drop = (token) => rooms.delete(token);
