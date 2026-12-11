import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as broker from "./broker.js";
import { bus, clean } from "./bus.js";
import { tree } from "./tools.js";
import { provider, providers } from "./providers/index.js";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
let version = pkg.version;
try {
  version += " · " + execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
} catch {}

const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };

function body(req) {
  return new Promise((done, fail) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 2e6) req.destroy();
    });
    req.on("end", () => {
      try {
        done(data ? JSON.parse(data) : {});
      } catch {
        fail(new Error("Bad JSON"));
      }
    });
  });
}

function json(res, code, data) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

export function start({ port = 4747 } = {}) {
  const token = crypto.randomBytes(24).toString("hex");
  agents.boot();

  const routes = [
    ["GET", /^\/api\/state$/, () => ({
      providers,
      version,
      keys: store.listKeys(),
      home: os.homedir(),
      agents: agents.all(),
      chat: store.chatLog().slice(-500),
      requests: broker.list(),
      tasks: store.listTasks(),
      settings: store.settings(),
    })],
    ["PATCH", /^\/api\/settings$/, (b) => {
      if (b.judge?.keyId && !store.getKey(b.judge.keyId)) throw new Error("Pick one of your keys.");
      if (b.judge?.keyId && !String(b.judge.model || "").trim()) throw new Error("Pick a model for the checks.");
      return store.setSettings({ judge: b.judge?.keyId ? { keyId: b.judge.keyId, model: b.judge.model.trim() } : null });
    }],
    ["POST", /^\/api\/tasks$/, (b) => agents.addTask({ title: b.title, notes: b.notes, to: b.to })],
    ["PATCH", /^\/api\/tasks\/(\w+)$/, (b, id) => agents.changeTask(id, b)],
    ["DELETE", /^\/api\/tasks\/(\w+)$/, (b, id) => (agents.dropTask(id), {})],
    ["POST", /^\/api\/keys$/, (b) => {
      if (!providers.includes(b.provider)) throw new Error("Pick Anthropic, OpenAI or Gemini.");
      if (!b.secret || b.secret.trim().length < 10) throw new Error("Paste the full API key.");
      return { id: store.addKey(b) };
    }],
    ["DELETE", /^\/api\/keys\/(\w+)$/, (b, id) => {
      if (store.listAgents().some((a) => a.keyId === id)) throw new Error("Remove or move this key's agents first.");
      store.removeKey(id);
      return {};
    }],
    ["GET", /^\/api\/keys\/(\w+)\/models$/, async (b, id) => {
      const key = store.getKey(id);
      if (!key) throw new Error("No such key.");
      return { models: (await provider(key).models()).sort() };
    }],
    ["POST", /^\/api\/agents$/, (b) => agents.create(b)],
    ["GET", /^\/api\/agents\/(\w+)$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return { agent: agents.summary(r), events: r.events, files: tree(r.data.folder), rules: store.rulesFor(id) };
    }],
    ["PATCH", /^\/api\/agents\/(\w+)$/, (b, id) => agents.edit(id, b)],
    ["GET", /^\/api\/agents\/(\w+)\/log$/, (b, id) => {
      if (!agents.get(id)) throw new Error("No such agent.");
      return agents.readLog(id);
    }],
    ["DELETE", /^\/api\/agents\/(\w+)$/, (b, id) => (agents.remove(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/stop$/, (b, id) => (agents.stop(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/pause$/, (b, id) => (agents.pause(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/resume$/, (b, id) => (agents.resume(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/clear$/, (b, id) => (agents.clear(id), {})],
    ["DELETE", /^\/api\/agents\/(\w+)\/rules\/(\d+)$/, (b, id, i) => (store.removeRule(id, Number(i)), { rules: store.rulesFor(id) })],
    ["POST", /^\/api\/chat$/, (b) => {
      if (!String(b.text || "").trim()) throw new Error("Write a message first.");
      const msg = agents.post({ from: "user", to: b.to || "everyone", text: b.text.trim(), hop: 0 });
      if (!msg) throw new Error("No agent has that name.");
      return msg;
    }],
    ["POST", /^\/api\/requests\/(\w+)$/, (b, id) => {
      if (!["once", "always", "deny"].includes(b.choice)) throw new Error("Bad choice.");
      if (!broker.answer(id, b.choice)) throw new Error("That request already ended.");
      return {};
    }],
  ];

  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || "").replace(/:\d+$/, "");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) return json(res, 403, { error: "mun only answers on localhost." });
    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/api/events") {
      if (url.searchParams.get("token") !== token) return json(res, 401, { error: "Reload the page." });
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": hi\n\n");
      const out = (p) => res.write(`data: ${JSON.stringify(p)}\n\n`);
      const ping = setInterval(() => res.write(": ping\n\n"), 20000);
      bus.on("out", out);
      req.on("close", () => {
        clearInterval(ping);
        bus.off("out", out);
      });
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      if (req.headers["x-mun-token"] !== token) return json(res, 401, { error: "Reload the page." });
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) return json(res, 404, { error: "Not found." });
      try {
        const b = ["POST", "PATCH", "DELETE"].includes(req.method) ? await body(req) : {};
        const out = await route[2](b, ...url.pathname.match(route[1]).slice(1));
        return json(res, 200, out ?? {});
      } catch (err) {
        return json(res, 400, { error: clean(err.message) });
      }
    }

    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const full = path.join(web, path.normalize(file));
    if (!full.startsWith(web) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return json(res, 404, { error: "Not found." });
    let data = fs.readFileSync(full);
    if (file === "index.html") data = String(data).replace("__TOKEN__", token);
    res.writeHead(200, { "content-type": types[path.extname(full)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  });

  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}
