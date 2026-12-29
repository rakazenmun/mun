import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { read } from "./read.mjs";

// a stand-in for codex app-server that follows the protocol codex 0.180 generates

const dir = process.env.FAKE_APPS;
const log = (m) => fs.appendFileSync(`${dir}/codex.log`, JSON.stringify(m) + "\n");
const raw = () => read(`${dir}/codex.json`);
const home = path.basename(process.env.CODEX_HOME || "");
const plan = () => ({ ...raw(), ...raw().homes?.[home] });
let held = "";
const out = (m) => {
  held += JSON.stringify(m) + "\n";
  if (plan().burst && m.method !== "turn/completed") return;
  process.stdout.write(held);
  held = "";
};
const next = () => {
  const p = raw();
  const step = p.steps.shift() || [{ text: "Done." }];
  fs.writeFileSync(`${dir}/codex.json`, JSON.stringify(p));
  return step;
};
const { account } = plan();
const threads = new Map();
const waiting = new Map();
let n = 0;

log({ start: process.argv.slice(2), home, key: process.env.OPENAI_API_KEY, cwd: process.cwd() });

async function turn(t, id, params) {
  const say = (method, p) => out({ method, params: { threadId: t.id, turnId: id, ...p } });
  t.heard = [params.input];
  t.turn = id;
  t.cut = false;
  const halt = new Promise((done) => (t.halt = done));
  say("turn/started", { turn: { id } });
  let error = null;
  while (!t.cut) {
    log({ thread: t.id, heard: t.heard.splice(0), effort: params.effort, model: params.model, schema: params.outputSchema });
    const step = next();
    if (step.error) {
      error = step.error;
      if (step.rate) out({ method: "account/rateLimits/updated", params: { rateLimits: step.rate } });
      break;
    }
    if (step.die) process.exit(3);
    if (step[0]?.rate) out({ method: "account/rateLimits/updated", params: { rateLimits: step.shift().rate } });
    for (const b of step) {
      const item = { type: b.think ? "reasoning" : b.text ? "agentMessage" : b.own || "dynamicToolCall", id: crypto.randomUUID() };
      say("item/started", { item });
      if (b.think) say("item/reasoning/summaryTextDelta", { itemId: item.id, delta: b.think, summaryIndex: 0 });
      if (b.text) say("item/agentMessage/delta", { itemId: item.id, delta: b.text });
    }
    t.total.inputTokens += 1000;
    t.total.cachedInputTokens += 800;
    t.total.outputTokens += 30;
    say("thread/tokenUsage/updated", { tokenUsage: { total: t.total, last: {} } });
    if (step.some((b) => b.hang)) await halt;
    const calls = step.filter((b) => b.tool);
    await Promise.race([halt, Promise.all(calls.map((b) => new Promise((done) => {
      const rid = `s${++n}`;
      waiting.set(rid, (res) => done(log({ tool: b.tool, res })));
      out({ id: rid, method: "item/tool/call", params: { threadId: t.id, turnId: id, callId: crypto.randomUUID(), namespace: null, tool: b.tool, arguments: b.input } });
    })))]);
    if (!calls.length) break;
  }
  say("turn/completed", { turn: { id, status: t.cut ? "interrupted" : error ? "failed" : "completed", error } });
  t.turn = null;
}

const does = {
  initialize: () => ({ userAgent: `mun/${plan().version || "0.180.0"} (Linux) unknown (mun; 1)` }),
  "account/read": () => ({ account: { type: "chatgpt", email: "a@b.c" }, requiresOpenaiAuth: true, ...account }),
  "account/rateLimits/read": (p) => {
    log({ limits: p });
    if (!plan().limits) throw new Error("codex account authentication required to read rate limits");
    return plan().limits;
  },
  "model/list": () => ({ data: [{ model: "gpt-6.2-sol" }, { model: "gpt-old", hidden: true }] }),
  "thread/start": (p) => {
    const t = { id: crypto.randomUUID(), total: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } };
    threads.set(t.id, t);
    log({ opened: { ...p, dynamicTools: p.dynamicTools.map((x) => x.name) } });
    return { thread: { id: t.id }, model: p.model || "gpt-6.2-sol", ...(!plan().old && { isolatedDynamicTools: p.isolatedDynamicTools }) };
  },
  "turn/start": (p) => {
    const id = crypto.randomUUID();
    setTimeout(() => turn(threads.get(p.threadId), id, p));
    return { turn: { id } };
  },
  "turn/steer": (p) => {
    const t = threads.get(p.threadId);
    if (t.turn !== p.expectedTurnId) throw new Error("no active turn to steer");
    t.heard.push(p.input);
    return { turnId: t.turn };
  },
  "turn/interrupt": (p) => {
    const t = threads.get(p.threadId);
    log({ interrupt: true });
    t.cut = true;
    t.halt();
    return {};
  },
  "thread/unsubscribe": () => ({}),
};

readline.createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (!m.method) return waiting.get(m.id)?.(m.result || m.error);
  if (m.id === undefined) return;
  try {
    out({ id: m.id, result: does[m.method](m.params) });
  } catch (err) {
    out({ id: m.id, error: { code: -32600, message: err.message } });
  }
}).on("close", () => setTimeout(() => process.exit(0), plan().linger || 0));
