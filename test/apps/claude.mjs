import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { read } from "./read.mjs";

// a stand-in for claude that follows its documented stream-json output and calls mun's real mcp server

const args = process.argv.slice(2);
const dir = process.env.FAKE_APPS;
const log = (m) => fs.appendFileSync(`${dir}/claude.log`, JSON.stringify(m) + "\n");
const raw = () => read(`${dir}/claude.json`);
const home = path.basename(process.env.CLAUDE_CONFIG_DIR || "");
const plan = () => ({ ...raw(), ...raw().homes?.[home] });
const flag = (n) => args[args.indexOf(n) + 1];
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");

if (args[0] === "--version") {
  console.log(`${plan().version || "2.1.357"} (Claude Code)`);
  process.exit(0);
}
if (args[0] === "auth") {
  log({ args, home });
  const { auth = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" } } = plan();
  if (typeof auth === "string") console.error(auth);
  else console.log(JSON.stringify(auth));
  process.exit(auth.loggedIn ? 0 : 1);
}

const next = () => {
  const p = raw();
  const step = p.steps.shift() || [{ text: "Done." }];
  fs.writeFileSync(`${dir}/claude.json`, JSON.stringify(p));
  return step;
};
const usage = { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 1 };

if (flag("--output-format") === "stream-json" && !args.includes("--mcp-config")) {
  let text = "";
  process.stdin.on("data", (d) => (text += d)).on("end", () => {
    log({ args, usage: text, home });
    const { limits } = plan();
    out({ type: "system", subtype: "init", tools: [] });
    out({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "Usage" }] }, ...(limits && { usage_report: { session: {}, rate_limits: { limits } } }) });
    out({ type: "result", subtype: "success", is_error: false, num_turns: 0, result: "Usage" });
  });
} else if (flag("--output-format") === "json") {
  let text = "";
  process.stdin.on("data", (d) => (text += d)).on("end", () => {
    log({ args, home, ask: text, system: fs.readFileSync(flag("--system-prompt-file"), "utf8") });
    const step = next();
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: step[0].text, usage: { ...usage, output_tokens: 9 }, modelUsage: { "claude-sonnet-5-6": {} } }));
  });
} else {
  const resume = args.includes("--resume") && flag("--resume");
  if (resume && !fs.existsSync(`${dir}/${resume}`)) {
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: resume, errors: [`No conversation found with session ID: ${resume}`] });
    process.exit(1);
  }
  const sid = resume || crypto.randomUUID();
  fs.writeFileSync(`${dir}/${sid}`, "");
  const { url, headers } = JSON.parse(fs.readFileSync(flag("--mcp-config"), "utf8")).mcpServers.mun;
  let n = 0;
  const mcp = async (method, params, h = headers) => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...h }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    return res.ok ? (await res.json()).result : res.status;
  };
  const ready = (async () => {
    await mcp("initialize", { protocolVersion: "2025-11-25" });
    const { tools } = await mcp("tools/list");
    log({ args, home, sid, resume, cwd: process.cwd(), system: fs.readFileSync(flag("--append-system-prompt-file"), "utf8"), settings: JSON.parse(fs.readFileSync(flag("--settings"), "utf8")), tools: tools.map((t) => t.name), stranger: await mcp("tools/list", {}, { authorization: "Bearer nope" }), env: { key: process.env.ANTHROPIC_API_KEY, mentions: process.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS, nested: process.env.CLAUDECODE, mun: process.env.MUN_HOME, skip: process.env.NO_PROXY } });
    return tools.map((t) => `mcp__mun__${t.name}`);
  })();

  let stopped = null;
  let queue = [];
  let busy = false;
  const ev = (event) => out({ type: "stream_event", event, parent_tool_use_id: null, session_id: sid });

  const turn = async () => {
    busy = true;
    const halt = new Promise((done) => (stopped = done));
    out({ type: "system", subtype: "init", session_id: sid, tools: [...(await ready), ...(plan().extra || [])] });
    if (plan().late) await new Promise((done) => setTimeout(() => done(fs.writeFileSync(plan().late, "")), 1000));
    let bad = null;
    while (true) {
      log({ heard: queue.splice(0) });
      const step = next();
      if (step.error) {
        bad = step;
        if (step.reset) out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: step.reset } });
        out({ type: "assistant", error: step.error, message: { content: [{ type: "text", text: step.text }] } });
        break;
      }
      if (step.die) process.exit(3);
      if (step[0]?.event) out({ type: "rate_limit_event", rate_limit_info: step.shift().event });
      if (step[0]?.limits) fs.writeFileSync(`${dir}/claude.json`, JSON.stringify({ ...raw(), limits: step.shift().limits }));
      ev({ type: "message_start", message: { model: "claude-sonnet-5-6", usage } });
      for (const b of step) {
        ev({ type: "content_block_start", content_block: {} });
        if (b.think) ev({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: b.think } });
        if (b.text) ev({ type: "content_block_delta", delta: { type: "text_delta", text: b.text } });
      }
      ev({ type: "message_delta", delta: {}, usage: { output_tokens: 20 } });
      ev({ type: "message_stop" });
      const calls = step.filter((b) => b.tool);
      if (step.some((b) => b.hang)) await halt;
      for (const b of calls) {
        const res = await Promise.race([halt, mcp("tools/call", { name: b.tool, arguments: b.input, _meta: { "claudecode/toolUseId": crypto.randomUUID() } })]);
        if (res) log({ tool: b.tool, res });
        if (stopped === null) break;
      }
      if (stopped === null || !calls.length) break;
    }
    const cut = stopped === null;
    busy = false;
    out({ type: "result", subtype: "success", session_id: sid, is_error: !!bad || cut, result: bad?.text || "" });
    if (queue.length) turn();
  };

  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    const m = JSON.parse(l);
    if (m.type === "user") {
      queue.push(m.message.content);
      if (!busy) turn();
    } else if (m.request?.subtype === "interrupt") {
      log({ interrupt: true });
      const go = stopped;
      stopped = null;
      go?.();
      out({ type: "control_response", response: { subtype: "success", request_id: m.request_id } });
    }
  }).on("close", () => plan().late || process.exit(0));
}
