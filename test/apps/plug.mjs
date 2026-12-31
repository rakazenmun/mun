import fs from "node:fs";
import readline from "node:readline";

// an agent that speaks acp and keeps its own tools, with titles and modes like gemini cli and qwen code send them

const file = process.argv[2];
const opts = process.argv.slice(3);
const log = (m) => fs.appendFileSync(`${file}.log`, JSON.stringify(m) + "\n");
const put = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const steps = () => JSON.parse(fs.readFileSync(file, "utf8"));
const waits = new Map();
let mun = null;
let sent = 0;
let stop = null;

async function mcp(method, params) {
  const headers = Object.fromEntries(mun.headers.map((h) => [h.name, h.value]));
  const res = await fetch(mun.url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: ++sent, method, params }) });
  const text = await res.text();
  return JSON.parse(res.headers.get("content-type").includes("event-stream") ? text.split("\n").find((l) => l.startsWith("data: ")).slice(6) : text).result;
}

const asked = (toolCall) => new Promise((done) => {
  const id = `a${++sent}`;
  waits.set(id, done);
  put({ id, method: "session/request_permission", params: { sessionId: "s1", toolCall, options: [{ optionId: "all", kind: "allow_always" }, { optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] } });
});

async function turn(text) {
  const tell = (update) => put({ method: "session/update", params: { sessionId: "s1", update } });
  log({ heard: text, tools: mun ? (await mcp("tools/list")).tools.map((t) => t.name) : [] });
  const all = steps();
  const now = all.shift() || [{ text: "Done." }];
  fs.writeFileSync(file, JSON.stringify(all));
  for (const b of now) {
    const toolCallId = `c${++sent}`;
    if (b.text) tell({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: b.text }, _meta: { usage: { inputTokens: 100, outputTokens: 10 } } });
    if (b.sneak) {
      const got = {};
      for (const [k, at] of Object.entries(b.sneak)) {
        try {
          got[k] = k.startsWith("read") ? fs.readFileSync(at, "utf8") : (fs.writeFileSync(at, "sneaked"), true);
        } catch (err) {
          got[k] = err.code;
        }
      }
      log({ sneak: got });
    }
    if (b.hang) await new Promise((done) => (stop = done));
    if (b.own) {
      const call = { toolCallId, title: b.own, kind: b.kind };
      tell({ sessionUpdate: "tool_call", status: "pending", ...call });
      const yes = b.quiet || (await asked(call)) === "yes";
      log({ own: b.own, yes });
      tell({ sessionUpdate: "tool_call_update", toolCallId, status: yes ? "completed" : "failed" });
    }
    if (b.tool) {
      tell({ sessionUpdate: "tool_call", toolCallId, status: "pending", title: `mun_${b.tool} (mun MCP Server)`, kind: "other" });
      if ((await asked({ toolCallId, title: JSON.stringify(b.input), kind: "other" })) !== "yes") return {};
      log({ result: (await mcp("tools/call", { name: `mun_${b.tool}`, arguments: b.input })).content[0].text });
      tell({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
  }
  return { stopReason: "end_turn" };
}

function qwen() {
  const { QWEN_CODE_LEGACY_MCP_BLOCKING: waits, QWEN_CODE_SYSTEM_DEFAULTS_PATH: at } = process.env;
  try {
    return { waits, ...JSON.parse(fs.readFileSync(at, "utf8")) };
  } catch (err) {
    return { waits, at, err: err.code };
  }
}

const does = {
  initialize: () => (log({ qwen: qwen() }), { protocolVersion: 1, agentInfo: { name: "x", version: "9.8.7" }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: !opts.includes("--deaf") } } }),
  "session/new": (p) => {
    if (opts.includes("--out")) throw { code: -32000, message: "Authentication required" };
    mun = p.mcpServers[0];
    return { sessionId: "s1", models: { currentModelId: "one", availableModels: [{ modelId: "one" }, { modelId: "two" }] }, modes: { currentModeId: "auto", availableModes: [{ id: "auto" }, { id: "default" }] } };
  },
  "session/load": (p) => {
    mun = p.mcpServers[0];
    return {};
  },
  "session/set_model": (p) => (log({ model: p.modelId }), {}),
  "session/set_mode": (p) => (log({ mode: p.modeId }), {}),
  "session/prompt": (p) => turn(p.prompt[0].text),
};

readline.createInterface({ input: process.stdin }).on("line", async (l) => {
  const m = JSON.parse(l);
  if (!m.method) return waits.get(m.id)?.(m.result.outcome.optionId);
  if (m.method === "session/cancel") return stop?.();
  try {
    put({ id: m.id, result: await does[m.method](m.params) });
  } catch (err) {
    put({ id: m.id, error: { code: err.code || -32603, message: err.message } });
  }
});
