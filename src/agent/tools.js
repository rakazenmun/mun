import * as store from "../store.js";
import * as broker from "../broker.js";
import * as asks from "../asks.js";
import { asks as asksItself } from "../tools.js";
import * as rules from "../rules.js";
import * as mcp from "../mcp.js";
import { lead, pid, members, addEvent, log, updateEvent, setStatus, goOn } from "./runners.js";
import { trail } from "./inbox.js";
import { who, taken, post } from "./chat.js";
import { board, addTask, changeTask } from "./tasks.js";
import { create } from "./edit.js";
import { watch } from "../undo.js";

export async function mcpTool(r, call, ctx) {
  const t = mcp.toolsFor(r.data).find((t) => t.name === call.name);
  if (!t) throw new Error(`${call.name} isn't available. Its MCP server may be off.`);
  const res = await ctx.ask({ kind: "mcp", target: `${t.mcp.server} · ${t.mcp.tool}`, reason: "", detail: JSON.stringify(call.input) });
  if (res !== "allow") throw new Error(`The user denied ${t.mcp.tool}.`);
  const label = `${t.mcp.server} · ${t.mcp.tool}`;
  const done = await watch(r.data);
  try {
    return { output: await mcp.call(t.mcp.id, t.mcp.tool, call.input, ctx.signal, ctx.ask), label };
  } finally {
    await done(label);
  }
}

const MOST = 8;

// its asks carry this name, so it can't be a sentence or an Ada with a Russian A
const scripts = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u];
export const plainName = (name) => name.length <= 40 && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._'-]*$/u.test(name) && name.split(" ").length <= 4 && scripts.filter((s) => s.test(name)).length <= 1;

export async function helperTool(r, input, ctx) {
  const name = String(input.name || "").trim();
  for (const k of ["name", "role", "job"]) if (!String(input[k] || "").trim()) throw new Error(`make_agent needs '${k}' as text.`);
  if (lead(pid(r)) !== r) throw new Error("Only the lead can make helper agents.");
  if (members(pid(r)).length >= MOST) throw new Error(`This project already has ${MOST} agents. Give the job to one of them with send_message.`);
  if (/\p{Cf}/u.test(name)) throw new Error("Pick a short name in plain letters and numbers.");
  const old = members(pid(r)).find((x) => x !== r && x.data.name === who(name, pid(r)));
  if (old) throw new Error(`${old.data.name} is already here. Give it the job with send_message, to '${old.data.name}'. Only pick a new name if the user asked for another agent.`);
  if (taken(name, pid(r))) throw new Error(`The name '${name}' is taken.`);
  if (!plainName(name)) throw new Error("Pick a short name in plain letters and numbers.");
  const res = await ctx.ask({ kind: "helper", target: "new agents", reason: input.role, detail: name });
  if (res !== "allow") throw new Error("The user said no to a new agent.");
  const a = create({ name, keyId: r.data.keyId, model: r.data.model, think: r.data.think, cap: r.data.cap, role: `${input.role}\n${r.data.name} made you for a job. Message ${r.data.name} when it's done.`, project: pid(r) });
  store.updateAgent(a.id, { by: r.data.name });
  rules.pass(r.data.id, a.id);
  post({ from: r.data.name, to: a.name, text: input.job, hop: r.hop + 1, project: pid(r), trail: trail(r, a.name) });
  return { output: `Made ${a.name} and sent it the job. It messages you when it's done.`, label: a.name };
}

export function taskTool(r, name, input) {
  if (name === "list_tasks") return { output: board(pid(r)), label: "board" };
  if (name === "add_task") {
    const t = addTask({ title: input.title, notes: input.notes, to: input.to, by: r.data.name, hop: r.hop + 1, project: pid(r), trail: trail(r, who(input.to, pid(r))) });
    return { output: `Added task #${t.id}${t.to ? ` for ${t.to}` : ""}.`, label: `#${t.id} ${t.title}`, note: t.to ? `for ${t.to}` : "" };
  }
  const t = changeTask(input.id, { status: input.status }, r.data.name, r.hop + 1);
  return { output: `Task #${t.id} is now ${t.status}.`, label: `#${t.id} ${t.title}`, note: t.status };
}

export function ruleTool(r, call) {
  const done = (output, isError) => ({ id: call.id, name: call.name, output, isError });
  try {
    if (!r.said) throw new Error("Only offer a rule right after the user tells you something themselves, once for each message.");
    const o = rules.offer(r.data.id, call.input || {}, r.said);
    r.said = "";
    addEvent(r, { type: "rule", offer: o.id });
    log(r, { kind: "note", text: `Offered a rule: ${o.text}` });
    return done("The user has the card now. It isn't a rule until they add it, so don't tell them it's set.");
  } catch (err) {
    addEvent(r, { type: "tool", name: call.name, label: "", status: "failed", output: err.message });
    return done(err.message, true);
  }
}

export function stopped(r, call, rule) {
  const text = `The user's rule stops this: ${rule.text}\nThe user decided this, so don't look for a way around it.`;
  addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: "One of your rules stops this.", rule: rule.text });
  log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: `Stopped by a rule: ${rule.text}` });
  return { id: call.id, name: call.name, output: text, isError: true };
}

const doing = { run_command: "run a command", write_file: "write a file", edit_file: "edit a file", delete_file: "delete a file", move_file: "move a file", computer: "type on its screen" };

export async function first(r, { name, input }, rule, ctx) {
  ctx.rule = rule.text;
  if (asksItself(r.data, name, input)) return;
  const target = input.command || input.path || (name === "computer" ? input.text : JSON.stringify(input));
  if ((await ctx.ask({ kind: "rule", target, reason: input.reason, detail: doing[name] || `use ${name}` })) !== "allow") throw new Error("The user said no to this.");
}

// denials
export const because = (text, why) => (why ? `${text}\nTheir reason: ${why}` : text);
export const denied = (text, why) => because(`${text} The user decided this, not you.`, why);

export const quietly = new Set(["show_plan", "use_skill", "remember", "forget", "list_tasks", "add_task", "update_task"]);
export const looks = new Set(["show_plan", "use_skill", "list_files", "read_file", "search_files", "fetch_url", "web_search", "remember", "forget", "list_tasks"]);

export async function planTool(r, input, tool) {
  const plan = String(input.plan || "").trim();
  if (!plan) throw new Error("Write the plan first.");
  tool.status = "waiting";
  tool.ask = "plan";
  updateEvent(r, tool, false);
  setStatus(r, "waiting");
  const req = { kind: "plan", target: plan.split("\n")[0].slice(0, 120), detail: plan };
  const { choice, why } = await broker.ask(r.data, req);
  log(r, { ...asks.entry(req), n: tool.n, answer: asks.verdict(req, choice, r.abort?.signal.aborted), ...(why && { why }) });
  goOn(r);
  r.planned = choice === "once";
  tool.why = why;
  const n = plan.split("\n").filter((l) => l.trim()).length;
  return { output: r.planned ? "The user said go ahead. Follow the plan." : why ? `${because("The user said not yet. Don't start.", why)}\nChange the plan to fit and show it again.` : "The user said not yet. Don't start. Ask them what to change.", label: `${n} step${n === 1 ? "" : "s"}`, note: r.planned ? "approved" : "not yet" };
}
