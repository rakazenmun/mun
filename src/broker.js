import * as store from "./store.js";
import { send, clean } from "./bus.js";

const pending = new Map();

const reads = ["list", "read"];

const own = (agent, target) => store.under(store.home, agent.folder) && store.within(agent.folder, target);

function covered(agent, rule, kind, target, act) {
  if (rule.kind !== kind) return false;
  if (kind === "path" && store.under(store.home, target) && !own(agent, target)) return false;
  if (kind === "path") return (rule.act ? rule.act === act : reads.includes(act)) && store.within(rule.target, target);
  if (kind === "command" && act && rule.act !== act) return false;
  return rule.target === target;
}

export function allowed(agent, kind, target, act) {
  return store.rulesFor(agent.as || agent.id).some((r) => covered(agent, r, kind, target, act));
}

export function ask(agent, { kind, target, act, reason, detail, test, git, rule }) {
  const req = { id: store.newId(), agentId: agent.id, ...(agent.race && { race: agent.race }), ...(test && { test }), ...(git && { git }), ...(rule && { rule }), agent: agent.name, kind, target, act, reason: reason || "", detail: detail || "", at: Date.now() };
  return new Promise((resolve) => {
    pending.set(req.id, { req, resolve, keep: agent.as || agent.id });
    send({ op: "request", request: req });
  });
}

export function answer(id, choice, note) {
  if (!["once", "always", "deny"].includes(choice)) return false;
  const item = pending.get(id);
  if (!item || (choice === "always" && item.req.rule)) return false;
  pending.delete(id);
  const { req, resolve } = item;
  if (choice === "always") store.addRule(item.keep, { kind: req.kind, target: req.target, ...(req.act && { act: req.act }), at: Date.now() });
  const why = choice === "deny" ? clean(note).replace(/\s+/g, " ").trim().slice(0, 500) : "";
  send({ op: "answered", id, choice, ...(why && { why }) });
  resolve({ choice, why });
  return true;
}

export function dropFor(agentId) {
  for (const [id, { req }] of pending) if (req.agentId === agentId) answer(id, "deny");
}

export function list() {
  return [...pending.values()].map((p) => p.req);
}
