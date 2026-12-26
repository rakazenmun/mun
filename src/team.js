import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as git from "./git.js";
import { providers } from "./providers/index.js";
import { cleaner } from "./share.js";
import { tellProjects } from "./bus.js";
import { LOOSE, NET } from "./wall/wall.js";
import { looksKey } from "../web/secret.js";

const shipped = fileURLToPath(new URL("../teams/", import.meta.url));
const levels = ["off", "low", "medium", "high"];
const acts = ["list", "read", "write", "delete"];
const MOST = 20;
const reserved = ["user", "you", "human", "everyone", "all", "@everyone", "mun"];

// path rules point at the sharer's own folders
const open = (r) => !["path", "text"].includes(r.kind) && ![LOOSE, NET].includes(r.act) && cleaner([]).hide(r.target) === r.target;

export function pack(projectId) {
  const p = store.getProject(projectId);
  if (!p) throw new Error("That project is gone.");
  const list = agents.all().filter((a) => store.inProject(a, projectId));
  if (!list.length) throw new Error("This project has no agents to share.");
  return {
    mun: 1,
    name: p.name,
    agents: list.map((a) => ({
      name: a.name, role: a.role, provider: a.provider === "custom" ? "" : a.provider, model: a.model, cheap: a.cheap || "", think: a.think, lead: a.lead,
      full: a.full, plan: a.plan, screen: a.screen, cap: a.cap,
      allow: store.rulesFor(a.id).filter(open).map(({ kind, target, act, walled }) => ({ kind, target, ...(act && { act }), ...(walled && { walled }) })),
    })),
  };
}

export function read(team) {
  if (typeof team === "string") {
    try {
      team = JSON.parse(team);
    } catch {
      throw new Error("That file isn't a mun team file.");
    }
  }
  if (team?.mun !== 1 || !Array.isArray(team.agents)) throw new Error("That file isn't a mun team file.");
  if (!team.agents.length || team.agents.length > MOST) throw new Error(`A team needs 1 to ${MOST} agents.`);
  const names = new Set();
  const list = team.agents.map((a) => {
    const name = String(a.name || "").trim().slice(0, 40);
    if (!name) throw new Error("Every agent in the file needs a name.");
    if (reserved.includes(name.toLowerCase())) throw new Error(`An agent can't be called ${name}. Change its name in the file.`);
    if (names.has(name.toLowerCase())) throw new Error(`The file has two agents called ${name}.`);
    names.add(name.toLowerCase());
    return {
      name, role: String(a.role || "").slice(0, 4000), provider: providers.includes(a.provider) ? a.provider : "", model: String(a.model || ""), cheap: String(a.cheap || ""),
      think: levels.includes(a.think) ? a.think : "medium", lead: a.lead === true, full: a.full === true, plan: a.plan === true, screen: a.screen === true,
      cap: Number(a.cap) > 0 ? Number(a.cap) : 0,
      allow: (Array.isArray(a.allow) ? a.allow : []).filter((r) => typeof r?.kind === "string" && typeof r?.target === "string" && !["path", "text"].includes(r.kind) && ![LOOSE, NET].includes(r.act)).map((r) => ({ kind: r.kind, target: r.target, ...(acts.includes(r.act) && { act: r.act }), ...(r.walled === true && { walled: true }) })),
    };
  });
  return { mun: 1, name: String(team.name || "Team").trim().slice(0, 60) || "Team", about: String(team.about || "").slice(0, 400), agents: list };
}

export function builtin() {
  if (!fs.existsSync(shipped)) return [];
  return fs.readdirSync(shipped).filter((f) => f.endsWith(".mun")).sort().map((f) => ({ id: path.basename(f, ".mun"), ...read(fs.readFileSync(path.join(shipped, f), "utf8")) }));
}

export async function unpack(input, { keyId, model, repo }) {
  const t = read(input);
  const key = store.getKey(keyId);
  if (!key) throw new Error("Pick a key for the team.");
  const other = t.agents.some((a) => a.provider !== key.provider || !a.model);
  if (other && !String(model || "").trim()) throw new Error("Pick a model for the agents made for another provider.");
  if (looksKey(model)) throw new Error("That's an API key, not a model. Add it with Add API Key, then pick a model.");
  const top = repo?.trim() && (await git.find(repo));
  if (top) await git.current(top);
  let project = store.current();
  if (agents.all().some((a) => store.inProject(a, project))) {
    const taken = new Set(store.listProjects().map((p) => p.name.toLowerCase()));
    let name = t.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${t.name} ${n}`;
    project = store.addProject(name).id;
    store.openProject(project);
  }
  const made = t.agents.map((a) => {
    const { allow, provider, ...rest } = a;
    const same = provider === key.provider;
    const r = agents.create({ ...rest, keyId: key.id, model: same && a.model ? a.model : model.trim(), cheap: same ? a.cheap : "", project });
    for (const rule of allow) store.addRule(r.id, { ...rule, at: Date.now() });
    return r;
  });
  if (top) for (const [i, a] of made.entries()) made[i] = await agents.useGit(a.id, top);
  tellProjects();
  return { project, agents: made };
}
