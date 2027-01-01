import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import * as broker from "../broker.js";
import * as seen from "../seen.js";
import { send, tellProjects } from "../bus.js";
import { nameFor } from "./named.js";
import { endLeft } from "../tools.js";
import * as box from "../box.js";
import * as git from "../git.js";
import { clear as sweep } from "../copies.js";
import { close as closePage } from "../page/view.js";
import { eachRepo, clash } from "../roots.js";
import { addEvent, sendAll, summary, runners, pid, members, wake, saveHistory, log, saveInbox, setStatus, spenders } from "./runners.js";
import { unblock, blank, add, land } from "./spend.js";
import { load, make, untold } from "./start.js";
import { caught, talk } from "./router.js";
import { taken, who } from "./chat.js";
import { pause, resume } from "./pause.js";
import { halt } from "./setup.js";
import { forgetOld } from "./back.js";
import { forget } from "../env.js";
import * as undo from "../undo.js";
import { looksKey } from "../../web/secret.js";
import { closeAll as closeShells } from "../shell/run.js";

const levels = ["off", "low", "medium", "high"];
export const ROUNDS = 5;

export function checker(input) {
  if (!input?.keyId) return null;
  if (!store.getKey(input.keyId)) throw new Error("Pick one of your keys for the check.");
  const model = String(input.model || "").trim();
  if (!model) throw new Error("Pick a model for the check.");
  const rounds = Number(input.rounds || 2);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > ROUNDS) throw new Error(`Pick 1 to ${ROUNDS} rounds.`);
  return { keyId: input.keyId, model, rounds };
}

function noKeys({ name, model, cheap }) {
  if (looksKey(name)) throw new Error("That's an API key, not a name. Give the agent a name.");
  if (looksKey(model) || looksKey(cheap)) throw new Error("That's an API key, not a model. Add it with Add API Key, then pick a model.");
}

export function create(input) {
  const project = store.getProject(input.project) ? input.project : store.current();
  const name = String(input.name || "").replace(/\s+/g, " ").trim() || (typeof input.task === "string" ? nameFor(input.task, (n) => taken(n, project)) : "");
  if (!name) throw new Error("Give the agent a name.");
  if (name.length > 80) throw new Error("Keep the name under 80 characters.");
  noKeys({ ...input, name });
  if (taken(name, project)) throw new Error(`The name '${name}' is taken.`);
  if (!store.getKey(input.keyId)) throw new Error("Pick an API key.");
  if (!input.model) throw new Error("Pick a model.");
  const check = checker(input.check);
  const r = make(store.addAgent({ ...input, task: undefined, name, project }));
  if (check) store.updateAgent(r.data.id, { check });
  if (input.lead === true) edit(r.data.id, { lead: true });
  sendAll();
  return summary(r);
}

export function racer(id, race, folder, off, ready, more) {
  const { keyId, name, model, cheap, role, full, think, plan, mcp, mcpOff } = runners.get(id).data;
  const a = store.addAgent({ keyId, name, model, cheap, role, full, think, plan, mcp, mcpOff, folder, project: `race-${store.newId()}` });
  const r = make(Object.assign(a, { as: id, race, off, ...(ready && { ready }), ...more }));
  store.updateAgent(a.id, {});
  return r;
}

export function edit(id, patch) {
  const r = runners.get(id);
  const clean = {};
  noKeys({ model: patch.model, cheap: patch.cheap });
  if (patch.project && patch.project !== pid(r)) {
    const to = store.getProject(patch.project);
    if (!to) throw new Error("That project is gone.");
    if (who(r.data.name, to.id)) throw new Error(`${to.name} already has an agent called '${r.data.name}'.`);
    stop(id);
    Object.assign(clean, { project: to.id, lead: !members(to.id).length });
  }
  if (patch.model) clean.model = String(patch.model);
  if (typeof patch.cheap === "string") clean.cheap = patch.cheap.trim();
  if (typeof patch.role === "string") clean.role = patch.role;
  if (patch.keyId && store.getKey(patch.keyId)) clean.keyId = patch.keyId;
  if (patch.folder?.trim()) clean.folder = store.place(patch.folder);
  if (clean.folder && clean.folder !== r.data.folder && r.data.more) clash(r.data, clean.folder, true);
  if (typeof patch.full === "boolean") clean.full = patch.full;
  if (typeof patch.screen === "boolean") clean.screen = patch.screen;
  if (typeof patch.plan === "boolean") clean.plan = patch.plan;
  if (Array.isArray(patch.mcp)) clean.mcp = patch.mcp.map(String);
  if (Array.isArray(patch.mcpOff)) clean.mcpOff = patch.mcpOff.map(String);
  if (levels.includes(patch.think)) clean.think = patch.think;
  if (typeof patch.lead === "boolean" && !clean.project) clean.lead = patch.lead;
  if (patch.check !== undefined) clean.check = checker(patch.check);
  if (patch.cap !== undefined) clean.cap = Number(patch.cap) > 0 ? Number(patch.cap) : 0;
  if (patch.lead === true) for (const x of members(pid(r))) if (x !== r && x.data.lead) store.updateAgent(x.data.id, { lead: false });
  store.updateAgent(id, clean);
  sendAll();
  if (clean.cap !== undefined) unblock(pid(r));
  if (clean.keyId || clean.model) r.nudge?.();
  if (r.until && !r.running && !r.paused && (clean.keyId || clean.model)) wake(r);
  return summary(r);
}

export function wipe(r) {
  undo.gone(r.data.id);
  sweep(r.dir);
  store.unspare(r.dir);
}

function passOn(r) {
  const p = store.getProject(pid(r));
  if (!p || !(r.spend.total.input + r.spend.total.output)) return;
  const past = { ...blank(), ...p.past };
  add(past, r.spend.total);
  if (r.spend.total.priced === false) past.priced = false;
  store.setProject(p.id, { past });
  tellProjects();
}

// what it spent counts for its project while it's away
export async function shelve(id) {
  const r = runners.get(id);
  closePage(id);
  closeShells(id);
  await endLeft(id);
  passOn(r);
  runners.delete(id);
  store.updateAgent(id, { archived: Date.now(), passed: { ...r.spend.total } });
  sendAll();
}

export function unshelve(id, said) {
  const { name, project = "main", lead, passed } = store.getAgentData(id);
  let to = name;
  for (let n = 2; taken(to, project); n++) to = `${name} ${n}`;
  const p = passed && store.getProject(project);
  if (p?.past) store.setProject(p.id, { past: Object.fromEntries(Object.entries(p.past).map(([k, v]) => [k, typeof v === "number" ? Math.max(0, v - (passed[k] || 0)) : v])) });
  store.updateAgent(id, { archived: undefined, freed: undefined, passed: undefined, name: to, lead: lead && !members(project).some((x) => x.data.lead) });
  store.last(id);
  const r = make(store.getAgentData(id));
  if (to !== name) said = [...said, `There's another ${name} now, so this one is ${to}.`];
  for (const text of said) addEvent(r, { type: "note", text });
  tellProjects();
  sendAll();
  return r;
}

export function remove(id) {
  const data = store.getAgentData(id);
  const r = runners.get(id) || (data?.archived && load(data));
  const left = Promise.resolve(stop(id));
  for (const a of r ? eachRepo(r.data) : []) if (a.git) git.drop(a, left).then(() => forget(a.folder));
  box.remove(id).catch(() => {});
  if (r && !r.data.race && !r.data.archived) passOn(r);
  closePage(id);
  closeShells(id);
  runners.delete(id);
  store.removeAgent(id);
  if (r && !r.running) left.then(() => wipe(r));
  send({ op: "removed", agentId: id });
  sendAll();
}

export function fresh(id) {
  const r = runners.get(id);
  Object.assign(r, { history: [], marks: [], told: untold(), memo: null, sumAt: 0, roster: null, inbox: [], again: false, owe: undefined });
  saveHistory(r);
  saveInbox(r);
  forgetOld(r);
  seen.forget(id);
}

export function clear(id) {
  const r = runners.get(id);
  stop(id);
  fresh(id);
  r.events = [];
  store.put(path.join(r.dir, "events.jsonl"), "");
  send({ op: "cleared", agentId: id });
}

export function stop(id) {
  const r = runners.get(id);
  if (!r) return;
  if (r.running || r.paused) log(r, { kind: "note", text: "Stopped by the user." });
  r.inbox = [];
  saveInbox(r);
  r.paused = false;
  caught(r);
  r.again = false;
  r.cut = false;
  r.until = 0;
  r.abort?.abort();
  land();
  r.release?.();
  r.release = null;
  halt(id);
  const left = endLeft(id);
  broker.dropFor(id);
  if (!r.running) setStatus(r, "idle");
  send({ op: "stopped", agentId: id });
  return left;
}

// projects
export function dropProject(id) {
  if (store.listProjects().length < 2) throw new Error("Keep at least one project.");
  for (const a of [...members(id).map((r) => r.data), ...store.shelf().filter((a) => store.inProject(a, id))]) remove(a.id);
  store.removeProject(id);
  delete talk[id];
  if (store.settings().project === id) store.setSettings({ project: store.listProjects()[0].id });
}

export function every(p, act) {
  for (const r of spenders(p)) {
    if (act === "pause" && (r.running || r.inbox.length || r.again)) pause(r.data.id);
    if (act === "resume" && (r.paused || r.cut)) resume(r.data.id);
    if (act === "stop") stop(r.data.id);
  }
}
