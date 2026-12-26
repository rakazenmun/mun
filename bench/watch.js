// opens mun with a proxy in front of a real model and keeps every request it sends
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { pathToFileURL } from "node:url";

const rest = ["idle", "error", "budget", "limit", "paused"];

export async function open({ url, app, temperature = 0, seed = 1 }) {
  const sent = [];
  const proxy = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw && JSON.parse(raw);
    const call = body?.messages && { body: structuredClone(body), at: Date.now(), router: !body.stream };
    if (call) {
      sent.push(call);
      Object.assign(body, { temperature, seed });
    }
    let text = "";
    // fetch gives up after 5 quiet minutes and a slow computer can write a whole file for longer
    const head = (r) => res.headersSent || res.writeHead(r?.statusCode || 200, { "content-type": r?.headers["content-type"] || "text/event-stream" });
    const ping = call && body.stream && setInterval(() => head() && res.write('event: ping\ndata: {"type":"ping"}\n\n'), 20000);
    const code = await new Promise((done) => {
      const up = http.request(url + req.url, { method: req.method, headers: { "content-type": "application/json" } }, (r) => {
        head(r);
        r.on("data", (c) => {
          text += c;
          res.write(c);
        });
        r.on("close", () => done(r.statusCode));
      });
      up.on("error", () => done(502));
      res.on("close", () => up.destroy());
      up.end(raw ? JSON.stringify(body) : undefined);
    });
    clearInterval(ping);
    res.end();
    if (!call) return;
    const events = (body.stream ? text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)) : [text]).flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
    const u = Object.assign({}, events.find((e) => e.type === "message_start")?.message?.usage, events.findLast((e) => e.usage)?.usage);
    Object.assign(call, { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0), output: u.output_tokens || 0, ms: Date.now() - call.at, status: code });
  });
  await new Promise((go) => proxy.listen(0, "127.0.0.1", go));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-real-"));
  Object.assign(process.env, { MUN_HOME: home, MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: `http://127.0.0.1:${proxy.address().port}` });
  const { start } = await import(pathToFileURL(path.join(app, "src", "server.js")));
  const server = await start({ port: 0 });

  async function api(method, p, data) {
    const res = await fetch(`http://localhost:${server.address().port}${p}`, { method, headers: { "x-mun-token": server.token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
    const body = await res.json();
    if (body?.error) throw new Error(`${method} ${p}: ${body.error}`);
    return body;
  }

  // says yes once to each ask like a user would
  async function settle(ids, minutes) {
    const end = Date.now() + minutes * 60e3;
    let asks = 0;
    for (let calm = 0; Date.now() < end; ) {
      const s = await api("GET", "/api/state");
      for (const q of s.requests) {
        asks++;
        await api("POST", `/api/requests/${q.id}`, { choice: ["path", "open"].includes(q.kind) ? "deny" : "once" }).catch(() => {});
      }
      const list = s.agents.filter((a) => ids.includes(a.id));
      const on = s.goals?.some((g) => ids.includes(g.agentId) && !["pass", "stop", "hold"].includes(g.state)) || sent.some((c) => c.router && !c.status);
      calm = list.every((a) => rest.includes(a.status) && !a.queued) && !on ? calm + 1 : 0;
      if (calm >= 5) return { asks, status: list.map((a) => a.status).find((x) => x !== "idle") || "idle" };
      await new Promise((go) => setTimeout(go, 500));
    }
    for (const id of ids) await api("POST", `/api/agents/${id}/stop`);
    return { asks, status: "timeout" };
  }

  function close() {
    server.close();
    proxy.close();
    fs.rmSync(home, { recursive: true, force: true });
  }

  return { sent, home, api, settle, close };
}

export function flags(list) {
  return Object.fromEntries(list.join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
}
