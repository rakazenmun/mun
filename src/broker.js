import fs from "node:fs";
import * as store from "./store.js";
import { send, clean } from "./bus.js";
import { runs } from "./checks.js";
import { roots, inRepo } from "./roots.js";
import { up, facts, asks, LOOSE } from "./wall/wall.js";
import { gone } from "./shown.js";
import { hit } from "./rules.js";
import * as kinds from "./kinds.js";
import { canEdit, each, isOdd, theirs } from "../web/asks.js";

const pending = new Map();

const reads = ["list", "read"];

const own = (agent, target) => roots(agent).some((r) => store.under(store.home, r.folder) && store.within(r.folder, target));

function covered(agent, rule, kind, target, act) {
  if (rule.kind !== kind) return false;
  if (kind === "path" && store.under(store.home, target) && !own(agent, target)) return false;
  if (kind === "path") return (rule.act ? rule.act === act : reads.includes(act)) && store.within(rule.target, target);
  if (kind === "command" && ((act && rule.act !== act) || (rule.repo || "") !== (agent.extra || ""))) return false;
  return rule.target === target && !stale(agent, rule);
}

const open = (agent, rule) => !!rule.walled && !up(agent);

const stale = (agent, rule) => open(agent, rule) || (!!rule.runs && rule.runs !== runs(agent.folder, rule.target));

export function allowed(agent, kind, target, act) {
  return store.rulesFor(agent.as || agent.id).some((r) => covered(agent, r, kind, target, act)) || (kind === "web" && kinds.hasSite(agent, target));
}

// the wall on windows holds less, and no wall means no skipped ask
const holds = (agent) => process.platform !== "win32" && up(agent);

export function held(agent, command) {
  if (!holds(agent)) return "";
  return store.settings().wallFree === true ? "wall" : kinds.fits(agent, command) ? "kind" : "";
}

// only the ask shows this, telling the agent would say which files exist outside its folder
const missing = (kind, target, act) => kind === "path" && reads.includes(act) && !fs.existsSync(target);

const size = (target) => {
  const f = fs.statSync(target, { throwIfNoEntry: false });
  return f?.isFile() ? f.size : undefined;
};

export function saw(agent, target, act) {
  return store.rulesFor(agent.as || agent.id).some((r) => r.saw && covered(agent, r, "command", target, act));
}

export function ask(agent, { kind, target, act, repo, reason, detail, test, git, rule, guide, command, whole, server, mine, shows }) {
  if (repo) agent = inRepo(agent, repo);
  repo = kind === "command" && agent.spot;
  const old = kind === "command" && !rule && store.rulesFor(agent.as || agent.id).find((r) => r.kind === kind && r.target === target && r.act === act && (r.repo || "") === (agent.extra || "") && stale(agent, r));
  const kin = kind === "command" && !act && !rule && !old && process.platform !== "win32" && kinds.has(agent, target);
  const again = old ? (open(agent, old) ? "wall" : true) : kin && (!up(agent) ? "wall" : kinds.changed(agent, target));
  const walled = kind === "command" && act !== LOOSE && !rule && up(agent) && facts(agent);
  const like = walled && !act && holds(agent) && kinds.kindOf(target);
  const req = { id: store.newId(), agentId: agent.id, ...(agent.race && { race: agent.race }), ...(agent.fix && { fix: agent.fix }), ...(repo && { repo }), ...(test && { test }), ...(git && { git }), ...(rule && { rule }), ...(guide && { guide }), ...(again && { again }), ...(walled && { walled }), ...(like && { like, where: kinds.where(agent) }), ...(kind === "web" && !rule && kinds.where(agent) && { where: kinds.where(agent) }), ...(agent.by && { by: agent.by }), ...(missing(kind, target, act) && { missing: true }), ...(whole && size(target) !== undefined && { over: size(target) }), ...(command && { command }), ...(server && { server }), ...(mine && { mine }), ...(shows && { shows }), agent: agent.name, kind, target, act, reason: reason || "", detail: detail || "", at: Date.now() };
  return new Promise((resolve) => {
    pending.set(req.id, { req, resolve, agent, keep: agent.as || agent.id, extra: repo && agent.extra, runs: kind === "command" ? runs(agent.folder, target) : undefined });
    send({ op: "request", request: req });
  });
}

asks({
  has: (agent, key) => allowed(agent, "web", key),
  ask: async (agent, target, detail, command, rule) => (await ask(agent, { kind: "web", target, detail, command, rule })).choice !== "deny",
});

export const keeps = {};

export function answer(id, choice, note, edited, person = false, wide = false) {
  const item = pending.get(id);
  if (!item || !["once", "deny", item.req.guide ? "off" : "always"].includes(choice)) return false;
  if (choice === "always" && (item.req.rule || each(item.req))) return false;
  if (choice !== "deny" && theirs(item.req) && !person) return false;
  const { req, resolve } = item;
  const command = choice === "deny" ? undefined : change(item, edited);
  pending.delete(id);
  const target = command ?? req.target;
  const like = choice === "always" && wide && req.like && kinds.kindOf(target);
  if (choice === "always" && keeps[req.kind]) keeps[req.kind](req);
  else if (like) kinds.add(item.agent, like);
  else if (choice === "always" && wide && person && req.kind === "web" && req.where) kinds.addSite(item.agent, target);
  else if (choice === "always") store.addRule(item.keep, { kind: req.kind, target, ...(req.act && { act: req.act }), ...(item.extra && { repo: item.extra }), runs: command ? runs(item.agent.folder, command) : item.runs, ...(req.walled && { walled: true }), ...(person && req.kind === "command" && { saw: true }), at: Date.now() });
  const why = choice === "deny" ? clean(note).replace(/\s+/g, " ").trim().slice(0, 500) : "";
  send({ op: "answered", id, choice, ...(why && { why }), ...(command && { command }) });
  resolve({ choice, why, ...(person && choice !== "deny" && { saw: true }), ...(command && { command }), ...(item.dropped && { dropped: true }) });
  return true;
}

function change({ req, agent }, edited) {
  if (edited === undefined || edited === null || edited === req.target) return undefined;
  if (!canEdit(req)) throw new Error("Only a command can be changed.");
  const text = String(edited);
  if (!text.trim()) throw new Error("Write a command first.");
  if (clean(req.target) !== req.target && text.includes(gone)) throw new Error("This command has a saved key in it, so change it in the app.");
  if (isOdd(text)) throw new Error("That has hidden characters in it. Take them out first.");
  const stop = hit(agent, { name: "run_command", input: { command: text } });
  if (stop?.how === "never") throw new Error(`Your rule stops this: ${stop.text}`);
  return text;
}

export function dropFor(agentId) {
  for (const [id, item] of pending) {
    if (item.req.agentId !== agentId) continue;
    item.dropped = true;
    answer(id, "deny");
  }
}

export function list() {
  return [...pending.values()].map((p) => p.req);
}
