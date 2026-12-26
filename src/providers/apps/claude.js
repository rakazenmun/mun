import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as clis from "../../clis.js";
import * as left from "../../left.js";
import * as store from "../../store.js";
import { app, Session } from "./session.js";

const ID = "claudecode";
const levels = { off: "low", low: "low", medium: "medium", high: "high" };
const rooms = new Map();
let host = null;

const settings = {
  disableAllHooks: true,
  disableSkillShellExecution: true,
  disableClaudeAiConnectors: true,
  disableArtifact: true,
  enableArtifact: false,
  autoMemoryEnabled: false,
  includeGitInstructions: false,
  showThinkingSummaries: true,
};

const extra = {
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0",
  CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "0",
  MCP_TOOL_TIMEOUT: "100000000",
};

const locked = ["--tools", "", "--strict-mcp-config", "--setting-sources", "user", "--disable-slash-commands", "--no-chrome"];

// tools
function serve(s, m, done) {
  if (m.method === "initialize") return done({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mun", version: "1" } });
  if (m.method === "ping") return done({});
  if (m.method === "tools/list") return done({ tools: s.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.params, _meta: { "anthropic/alwaysLoad": true } })) });
  if (m.method !== "tools/call") return done(null, { code: -32601, message: "Method not found" });
  s.called(m.params._meta?.["claudecode/toolUseId"] || crypto.randomUUID(), m.params.name, m.params.arguments || {}, (text, isError) => done({ content: [{ type: "text", text }], isError }));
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
        serve(s, m, (result, error) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(error ? { error } : { result }) })));
      });
    });
    server.requestTimeout = 0;
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => done(server.address().port));
    server.unref();
  });
  return host;
}

// plan
const weekly = (name) => ({ id: `week:${name.toLowerCase()}`, name: `Weekly limit for ${name}`, model: name });
const windows = {
  five_hour: { id: "five", name: "5-hour limit" },
  seven_day: { id: "week", name: "Weekly limit" },
  seven_day_opus: weekly("Opus"),
  seven_day_sonnet: weekly("Sonnet"),
};

function rowOf({ kind, scope, percent, resets_at }) {
  const name = scope?.model?.display_name;
  const row = { session: windows.five_hour, weekly_all: windows.seven_day, weekly_scoped: name && weekly(name) }[kind];
  return row ? [{ ...row, used: percent, until: Date.parse(resets_at) || 0 }] : [];
}

const REPORTS = [2, 1, 273];

// an older one could take /usage for a message and spend tokens on it
function reports(id) {
  const now = String(clis.list()[id].version || "").split(".").map(Number);
  const at = REPORTS.findIndex((n, i) => now[i] !== n);
  return at < 0 || now[at] > REPORTS[at];
}

export async function usage(id = ID) {
  const { out } = await clis.capture(id, ["-p", "--output-format", "stream-json", "--verbose", ...locked, "--no-session-persistence", "--settings", JSON.stringify(settings)], { input: "/usage", ms: 20000, extra: { ...extra, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" } });
  return out;
}

left.reader(ID, async ({ id }) => {
  if (!(await clis.ready(id)) || !reports(id)) return null;
  for (const l of (await usage(id)).split("\n")) if (l.includes('"usage_report"')) return (JSON.parse(l).usage_report?.rate_limits?.limits || []).flatMap(rowOf);
  throw new Error("Claude Code didn't say how much is left.");
});

// session
function mistake(id, kind, text, until) {
  if (kind === "authentication_failed" || kind === "oauth_org_not_allowed") {
    clis.mark(id, { status: "signedout" });
    return clis.trouble(id, "signedout");
  }
  if (kind === "rate_limit" && until > Date.now()) return Object.assign(clis.trouble(id, "limit"), { until });
  if (kind === "rate_limit") return clis.trouble(id, "limit", text);
  return clis.trouble(id, "failed", `Claude Code stopped. ${text}`);
}

class Claude extends Session {
  maker = "anthropic";

  constructor(id, args) {
    super(id, args);
    this.think = args.think;
    this.folder = args.agent.folder;
    this.token = crypto.randomBytes(24).toString("hex");
    this.names = args.tools.map((t) => t.name).join();
    this.dir = path.join(store.agentDir(args.agent.id), "claudecode");
  }

  fits({ model, think, agent, tools }) {
    return model === this.model && think === this.think && agent.folder === this.folder && tools.map((t) => t.name).join() === this.names;
  }

  async start(resume) {
    const port = await listen();
    fs.mkdirSync(this.dir, { recursive: true });
    const put = (name, text) => {
      store.write(path.join(this.dir, name), text);
      return path.join(this.dir, name);
    };
    const servers = { mun: { type: "http", url: `http://127.0.0.1:${port}/`, headers: { Authorization: `Bearer ${this.token}` }, alwaysLoad: true } };
    const args = [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      ...locked,
      "--mcp-config", put("mcp.json", JSON.stringify({ mcpServers: servers })),
      "--settings", put("settings.json", JSON.stringify(settings)),
      "--append-system-prompt-file", put("system.md", this.system),
      "--allowedTools", "mcp__mun",
      "--effort", levels[this.think] || "medium",
      ...(this.model === "default" ? [] : ["--model", this.model]),
      ...(resume ? ["--resume", resume] : []),
    ];
    this.child = clis.run(this.id, args, { cwd: this.folder, extra });
    rooms.set(this.token, this);
    this.child.on("error", (err) => this.fail(clis.trouble(this.id, err.code === "ENOENT" ? "missing" : "failed", err.message)));
    this.child.on("close", () => {
      rooms.delete(this.token);
      const err = clis.trouble(this.id, /unknown option/.test(this.child.tail) ? "old" : "closed", this.child.tail.trim().split("\n").at(-1).slice(0, 300));
      this.fail(Object.assign(err, { lost: !!resume && !this.sid }));
    });
    clis.lines(this.child.stdout, (m) => this.got(m));
  }

  got(m) {
    if (m.type === "system" && m.subtype === "init") {
      this.sid = m.session_id;
      const odd = m.tools?.filter((t) => !t.startsWith("mcp__mun__")) || [];
      if (odd.length) {
        this.fail(clis.trouble(this.id, "tools", odd.join(", ")));
        clis.kill(this.child);
      }
    } else if (m.type === "stream_event" && !m.parent_tool_use_id) this.stream(m.event);
    else if (m.type === "assistant" && m.error) this.wrong = m.error;
    else if (m.type === "rate_limit_event") this.limit(m.rate_limit_info || {});
    else if (m.type === "result") {
      if (m.session_id) this.sid = m.session_id;
      const lost = !!m.is_error && /No conversation found/i.test(JSON.stringify([m.result, m.errors]));
      const err = m.is_error && !this.halting ? Object.assign(mistake(this.id, this.wrong, m.result || m.errors?.join(" ") || m.subtype, this.until), { lost }) : null;
      this.wrong = null;
      this.finish(err);
    }
  }

  limit(x) {
    const until = x.resetsAt * 1000 || 0;
    if (x.status === "rejected") this.until = until;
    const row = windows[x.rateLimitType];
    const used = x.status === "rejected" ? 100 : x.utilization * 100;
    if (row && used >= 0) left.patch(this.id, [{ ...row, used, until }]);
  }

  stream(ev) {
    if (ev.type === "message_start") {
      this.used = ev.message.model;
      this.part = { ...ev.message.usage };
    } else if (ev.type === "content_block_start") this.stop();
    else if (ev.type === "content_block_delta") {
      if (ev.delta.type === "thinking_delta") this.hear("thinking", ev.delta.thinking);
      if (ev.delta.type === "text_delta") this.hear("text", ev.delta.text);
    } else if (ev.type === "message_delta") {
      for (const [k, v] of Object.entries(ev.usage || {})) if (typeof v === "number") this.part[k] = v;
    } else if (ev.type === "message_stop") {
      const u = this.part;
      const cached = u.cache_read_input_tokens || 0;
      const written = u.cache_creation_input_tokens || 0;
      this.spend({ input: (u.input_tokens || 0) + cached + written, cached, written, output: u.output_tokens || 0 });
    }
  }

  write(m) {
    this.child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  say(text, images) {
    fs.rmSync(path.join(this.dir, "session.json"), { force: true });
    const content = images.length ? [...images.map((i) => ({ type: i.type === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: i.type, data: i.data } })), { type: "text", text }] : text;
    this.write({ type: "user", message: { role: "user", content } });
  }

  async steer(text, images) {
    this.say(text, images);
    await new Promise((done) => setTimeout(done, 50));
  }

  interrupt() {
    this.write({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } });
  }

  save() {
    if (this.broken || !this.sid) return null;
    const turn = { sid: this.sid, key: this.id, n: crypto.randomBytes(6).toString("hex") };
    store.write(path.join(this.dir, "session.json"), JSON.stringify(turn));
    return turn;
  }

  end() {
    this.child.stdin.end();
    setTimeout(() => clis.kill(this.child), 3000).unref();
  }
}

async function open(id, args, fresh) {
  const s = new Claude(id, args);
  const tip = args.history.findLast((m) => m.role === "assistant");
  const saved = store.read(path.join(s.dir, "session.json"), null);
  const resume = !fresh && tip?.turn && tip.turn.n === saved?.n && (saved.key || ID) === id ? saved.sid : null;
  if (resume) s.last = tip;
  await s.start(resume);
  return s;
}

// one answer
async function ask(id, { model, system, text, think = "low", signal }) {
  const file = path.join(clis.place(), `ask-${crypto.randomBytes(6).toString("hex")}.md`);
  store.write(file, system);
  try {
    const args = ["-p", "--output-format", "json", ...locked, "--no-session-persistence", "--settings", JSON.stringify(settings), "--system-prompt-file", file, "--effort", think, ...(model === "default" ? [] : ["--model", model])];
    const { out, tail } = await clis.capture(id, args, { input: text, signal, ms: 300000, extra: { ...extra, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" } });
    let m;
    try {
      m = [JSON.parse(out)].flat().findLast((x) => x.type === "result");
    } catch {
      throw clis.trouble(id, "closed", tail.trim().slice(0, 300));
    }
    if (m.is_error) throw mistake(id, m.api_error === "no_credential" ? "authentication_failed" : "", m.result);
    const u = m.usage || {};
    const cached = u.cache_read_input_tokens || 0;
    const written = u.cache_creation_input_tokens || 0;
    const used = Object.keys(m.modelUsage || {})[0] || model;
    return { text: m.result || "", usage: { input: (u.input_tokens || 0) + cached + written, cached, written, output: u.output_tokens || 0, [clis.plan(id) ? "like" : "as"]: { provider: "anthropic", model: used } } };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

clis.checker(ID, async (id) => {
  const [{ out }, version] = await Promise.all([clis.capture(id, ["auth", "status"], { ms: 20000 }), clis.capture(id, ["--version"], { ms: 20000 })]);
  let who;
  try {
    who = JSON.parse(out);
  } catch {
    throw clis.trouble(id, "old");
  }
  if (!who.loggedIn) throw clis.trouble(id, "signedout");
  return { version: version.out.trim().split(" ")[0], plan: ["claude.ai", "oauth_token"].includes(who.authMethod) };
});

export const claudecode = (id = ID) => app(id, ID, { open, ask, models: async () => ["default", "fable", "haiku", "opus", "sonnet"] });
