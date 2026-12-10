import path from "node:path";
import * as store from "./store.js";
import { send } from "./bus.js";

const pending = new Map();

function covered(rule, kind, target) {
  if (rule.kind !== kind) return false;
  if (kind === "path") {
    const rel = path.relative(rule.target, target);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }
  return rule.target === target;
}

export function ask(agent, { kind, target, reason, detail }) {
  if (store.rulesFor(agent.id).some((r) => covered(r, kind, target))) return Promise.resolve("allow");
  const req = { id: store.newId(), agentId: agent.id, agent: agent.name, kind, target, reason: reason || "", detail: detail || "", at: Date.now() };
  return new Promise((resolve) => {
    pending.set(req.id, { req, resolve });
    send({ op: "request", request: req });
  });
}

export function answer(id, choice) {
  const item = pending.get(id);
  if (!item) return false;
  pending.delete(id);
  const { req, resolve } = item;
  if (choice === "always") store.addRule(req.agentId, { kind: req.kind, target: req.target, at: Date.now() });
  send({ op: "answered", id, choice });
  resolve(choice === "deny" ? "deny" : "allow");
  return true;
}

export function dropFor(agentId) {
  for (const [id, { req }] of pending) if (req.agentId === agentId) answer(id, "deny");
}

export function list() {
  return [...pending.values()].map((p) => p.req);
}
