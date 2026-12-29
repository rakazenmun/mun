import fs from "node:fs";
import crypto from "node:crypto";
import readline from "node:readline";
import { read } from "./read.mjs";
import { pathToFileURL } from "node:url";

// a stand-in for pi 1.12 in rpc mode that loads mun's real extension

const args = process.argv.slice(3);
const dir = process.env.FAKE_APPS;
const log = (m) => fs.appendFileSync(`${dir}/pi.log`, JSON.stringify(m) + "\n");
const plan = () => read(`${dir}/pi.json`);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : "");
const put = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const next = () => {
  const p = plan();
  const step = p.steps.shift() || [{ text: "Done." }];
  fs.writeFileSync(`${dir}/pi.json`, JSON.stringify(p));
  return step;
};

if (args[0] === "--version") {
  console.log(plan().version || "1.12.0");
  process.exit(0);
}
if (args[0] === "auth") {
  console.log(JSON.stringify({ status: "ready", provider: "fake", authType: plan().oauth ? "oauth" : "api_key" }));
  process.exit(0);
}

const tools = new Map();
if (flag("--extension")) (await import(pathToFileURL(flag("--extension")))).default({ registerTool: (t) => tools.set(t.name, t) });
const model = plan().auth === false ? null : { id: flag("--model").split("/").at(-1) || "one", provider: "fake" };
const file = flag("--session") || `${dir}/${crypto.randomUUID()}.jsonl`;
if (args.includes("--system-prompt")) log({ opened: file, resumed: flag("--session"), args, cwd: process.cwd(), system: fs.readFileSync(flag("--system-prompt"), "utf8"), tools: [...tools.keys()] });
fs.writeFileSync(file, "");
let queue = [];
let busy = null;
let cut = null;

async function turn() {
  await null;
  cut = new AbortController();
  const { signal } = cut;
  const halted = new Promise((done) => signal.addEventListener("abort", done));
  while (true) {
    log({ heard: queue.splice(0) });
    const step = next();
    if (step.die) process.exit(3);
    if (step.error) {
      put({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: step.error, usage: {} } });
      break;
    }
    for (const b of step) {
      const kind = b.think ? "thinking" : "text";
      if (!b.think && !b.text) continue;
      put({ type: "message_update", assistantMessageEvent: { type: `${kind}_start` } });
      put({ type: "message_update", assistantMessageEvent: { type: `${kind}_delta`, delta: b.think || b.text } });
    }
    for (const b of step.filter((b) => b.own)) put({ type: "tool_execution_end", toolName: b.own, isError: !!b.fails });
    if (step.some((b) => b.hang)) await halted;
    put({ type: "message_end", message: { role: "assistant", stopReason: "stop", usage: { input: 100, cacheRead: 900, cacheWrite: 0, output: 20, cost: { total: 0.001 } } } });
    const calls = step.filter((b) => b.tool);
    for (const b of calls) {
      const id = crypto.randomUUID();
      const res = await tools.get(b.tool).execute(id, b.input, signal).catch((err) => ({ content: [{ text: err.message }], isError: true }));
      if (signal.aborted) break;
      log({ tool: b.tool, res });
      put({ type: "tool_execution_end", toolCallId: id, toolName: b.tool, isError: !!res.isError });
    }
    if (signal.aborted || (!calls.length && !queue.length)) break;
  }
  busy = null;
  put({ type: "agent_settled", aborted: signal.aborted });
}

readline.createInterface({ input: process.stdin }).on("line", async (l) => {
  const m = JSON.parse(l);
  const ok = (data) => put({ id: m.id, type: "response", command: m.type, success: true, data });
  if (m.type === "get_state") return ok({ model, sessionFile: file });
  if (m.type === "get_available_models") return ok({ models: model ? [{ id: "one", provider: "fake" }] : [] });
  if (m.type === "prompt" || m.type === "steer") {
    queue.push(m.message);
    ok({ disposition: "started" });
    busy ||= turn();
    return;
  }
  if (m.type === "clear_queue") queue = [];
  if (m.type === "abort") {
    log({ interrupt: true });
    cut?.abort();
    await busy;
  }
  ok();
}).on("close", () => process.exit(0));
