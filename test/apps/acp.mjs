import fs from "node:fs";
import crypto from "node:crypto";
import readline from "node:readline";
import { read } from "./read.mjs";

// a stand-in for copilot 1.0.129 and opencode 1.19.6 that answers like they did when their real output was recorded

const [app, ...args] = process.argv.slice(2);
const dir = process.env.FAKE_APPS;
const log = (m) => fs.appendFileSync(`${dir}/${app}.log`, JSON.stringify(m) + "\n");
const plan = () => read(`${dir}/${app}.json`);
const flag = (n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1) ?? args[args.indexOf(n) + 1];
const cop = app === "copilot";
const put = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const next = () => {
  const p = plan();
  const step = p.steps.shift() || [{ text: "Done." }];
  fs.writeFileSync(`${dir}/${app}.json`, JSON.stringify(p));
  return step;
};
const end = (text) => {
  console.log(text);
  process.exit(0);
};

if (args[0] === "--version") end(plan().version || (cop ? "GitHub Copilot CLI 1.0.129.\nRun 'copilot update' to check for updates." : "1.19.6"));
const two = !cop && plan().version?.includes("v2");
if (two && args[0] !== "acp" && args.pop() !== "--standalone") log({ background: args });
if (two && args[0] === "session" && args[1] === "export") args.shift();
if (args[0] === "mcp") end(JSON.stringify({ mcpServers: { mine: { source: "user", command: "x", enabled: true }, off: { source: "builtin", enabled: false } } }));
const own = { mine: { type: "local", command: ["x"] } };
if (args[0] === "debug") end(JSON.stringify(two ? [{ type: "document", info: { mcp: { servers: own } } }, { type: "directory" }] : { mcp: own }));
if (args[0] === "models") end(plan().auth === false ? "" : "opencode/big-pickle\nfake/one\nfake/limited");
if (args[0] === "export") end(JSON.stringify({ info: JSON.parse(fs.readFileSync(`${dir}/${args[1]}`, "utf8")) }));
if (args[0] === "session") {
  fs.rmSync(`${dir}/${args[2]}`, { force: true });
  end("");
}

const config = cop ? JSON.parse(fs.readFileSync(flag("--additional-mcp-config").slice(1), "utf8")) : JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const mun = (config.mcpServers || config.mcp).mun;
const prefix = cop ? "mun-" : "mun_";
if (!cop) log({ off: config.mcp.mine.enabled === false, plugins: config.plugins });
let n = 0;
async function mcp(method, params, signal) {
  const res = await fetch(mun.url, { method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...mun.headers }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
  const text = await res.text();
  return JSON.parse(res.headers.get("content-type").includes("event-stream") ? text.split("\n").find((l) => l.startsWith("data: ")).slice(6) : text).result;
}

const sessions = new Map();
const none = () => ({ tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0 });
const save = (s) => fs.writeFileSync(`${dir}/${s.id}`, JSON.stringify({ tokens: s.tokens, cost: s.cost }));
const options = () => [{ id: "model", category: "model", type: "select", currentValue: cop ? "auto" : "fake/one", options: [cop ? "auto" : "fake/one", cop ? "limited" : "fake/limited"].map((value) => ({ value, name: value })) }];

async function turn(s) {
  const tell = (update) => put({ method: "session/update", params: { sessionId: s.id, update } });
  const list = mun ? (await mcp("tools/list")).tools.map((t) => t.name) : [];
  const cut = new AbortController();
  s.stop = () => cut.abort();
  const halted = new Promise((done) => cut.signal.addEventListener("abort", done));
  while (!cut.signal.aborted) {
    log({ heard: s.queue.splice(0), tools: list });
    const step = next();
    if (step.die) process.exit(3);
    if (step.error) {
      if (cop) tell({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Error: ${step.error}` } });
      else return { error: { code: -32603, message: `Internal error: ${step.error}`, data: { errorName: "APIError" } } };
      break;
    }
    s.tokens.input += 100;
    s.tokens.cache.read += 900;
    s.tokens.output += 20;
    s.cost += 0.001;
    save(s);
    const messageId = crypto.randomUUID();
    for (const b of step) {
      if (b.think) tell({ sessionUpdate: "agent_thought_chunk", messageId, content: { type: "text", text: b.think } });
      if (b.text) tell({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text: b.text } });
      if (b.own) tell({ sessionUpdate: "tool_call", toolCallId: messageId, title: b.own, status: "pending" }), tell({ sessionUpdate: "tool_call_update", toolCallId: messageId, status: b.fails ? "failed" : "completed" });
      if (b.asks) {
        put({ id: `ask-${messageId}`, method: "session/request_permission", params: { sessionId: s.id, toolCall: { title: b.asks }, options: [{ optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] } });
        await new Promise((done) => (s.asked = done));
      }
    }
    if (step.some((b) => b.hang)) await halted;
    const calls = step.filter((b) => b.tool);
    for (const b of calls) {
      const toolCallId = crypto.randomUUID();
      tell({ sessionUpdate: "tool_call", toolCallId, title: prefix + b.tool, status: "pending", rawInput: b.input });
      const res = await mcp("tools/call", { name: b.tool, arguments: b.input }, cut.signal).catch(() => null);
      if (cut.signal.aborted) break;
      log({ tool: b.tool, res });
      tell({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
    if (!calls.length && !s.queue.length) break;
  }
  const [input, read, out] = cop ? [s.tokens.input + s.tokens.cache.read, s.tokens.cache.read, s.tokens.output] : [100, 900, 20];
  return { result: { stopReason: cut.signal.aborted ? "cancelled" : "end_turn", usage: { inputTokens: input, cachedReadTokens: read, outputTokens: out } } };
}

const does = {
  initialize: () => ({ protocolVersion: 1, agentInfo: { name: cop ? "Copilot" : "OpenCode", version: two ? "2.6.7" : "1.19.6" }, agentCapabilities: { loadSession: true, sessionCapabilities: cop ? {} : { resume: {} } }, ...(cop && { _meta: { steering: { supported: true } } }) }),
  "session/new": (p) => {
    if (plan().auth === false) throw { code: -32000, message: "Authentication required" };
    const s = { id: crypto.randomUUID(), queue: [], ...none() };
    sessions.set(s.id, s);
    save(s);
    log({ opened: s.id, args, cwd: process.cwd(), given: p.cwd, config, system: cop ? fs.readFileSync("AGENTS.md", "utf8") : config.agent.mun.prompt, env: { mun: process.env.MUN_HOME, inside: process.env.MUN_INSIDE, all: process.env.COPILOT_ALLOW_ALL, project: process.env.OPENCODE_DISABLE_PROJECT_CONFIG, password: process.env.OPENCODE_SERVER_PASSWORD } });
    return { sessionId: s.id, configOptions: options() };
  },
  again: (p) => {
    if (!fs.existsSync(`${dir}/${p.sessionId}`)) throw { code: -32002, message: "Resource not found" };
    log({ resumed: p.sessionId });
    sessions.set(p.sessionId, { id: p.sessionId, queue: [], ...(cop ? none() : JSON.parse(fs.readFileSync(`${dir}/${p.sessionId}`, "utf8"))) });
    if (cop) put({ method: "session/update", params: { sessionId: p.sessionId, update: { sessionUpdate: "agent_message_chunk", messageId: "old", content: { type: "text", text: "An old answer." } } } });
    return { configOptions: options() };
  },
  "session/set_config_option": (p) => (log({ set: p.value }), {}),
};
does["session/load"] = does["session/resume"] = does.again;

readline.createInterface({ input: process.stdin }).on("line", async (l) => {
  const m = JSON.parse(l);
  const s = sessions.get(m.params?.sessionId);
  if (!m.method) {
    log({ answer: m.result });
    for (const x of sessions.values()) x.asked?.();
    return;
  }
  if (m.method === "session/cancel") {
    log({ interrupt: true });
    return s.stop?.();
  }
  if (m.method === "_session/steering") {
    s.queue.push(m.params.prompt);
    return put({ id: m.id, result: { outcome: "injected" } });
  }
  if (m.method === "session/prompt") {
    if (s.busy && plan().picky) return put({ id: m.id, error: { code: -32600, message: "A prompt is already running." } });
    s.queue.push(m.params.prompt);
    s.busy ||= turn(s).finally(() => (s.busy = null));
    return put({ id: m.id, ...(await s.busy) });
  }
  try {
    put({ id: m.id, result: does[m.method](m.params) });
  } catch (err) {
    put({ id: m.id, error: { code: err.code || -32600, message: err.message } });
  }
}).on("close", () => process.exit(0));
