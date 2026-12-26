import * as store from "../store.js";
import * as agents from "../agent.js";
import * as git from "../git.js";
import * as goal from "../goal.js";
import * as fix from "./fix.js";
import { bus, send, clean } from "../bus.js";
import { eachRepo } from "../roots.js";

const lines = new Map();
const over = ["done", "dropped"];

export const list = () => [...lines.values()];

function save(l) {
  send({ op: "line", line: l });
}

export async function ready(project) {
  const out = [];
  for (const a of store.listAgents().filter((a) => !a.race && (a.project || "main") === project)) {
    for (const x of eachRepo(a).filter((x) => x.git)) {
      const g = await git.info(x).catch(() => null);
      if (!g?.ahead) continue;
      const { landed, clash, fix: open } = await fix.state(a.id, x.spot, g.behind);
      if (!landed) out.push({ id: a.id, name: a.name, spot: x.spot || "", repo: g.repo, base: g.base, branch: g.branch, ahead: g.ahead, busy: !!agents.get(a.id).running, clash: clash?.length > 0, fix: open?.id || "", hint: goal.hint(a.id, x.spot) });
    }
  }
  return { branches: out };
}

export function begin({ project = "main", branches = [], command = "" }) {
  if (lines.get(project)?.on) throw new Error("mun is already merging these. Wait until it's done, or stop it first.");
  if (!branches.length) throw new Error("Pick at least one branch.");
  const test = command.trim() && goal.read(command).command;
  const l = { project, test, on: true, why: "", list: branches.map(({ id, spot = "" }) => ({ id, spot, name: agents.get(id)?.data.name || "", state: "waits", merge: "" })) };
  lines.set(project, l);
  save(l);
  go(l).catch((err) => stopAt(l, clean(err.message)));
  return l;
}

function stopAt(l, why) {
  Object.assign(l, { on: false, why });
  const at = l.list.find((x) => x.state === "on");
  if (at) at.state = "stuck";
  save(l);
}

const calm = (id) => new Promise((done) => {
  const see = () => {
    const m = fix.list().find((m) => m.id === id);
    if (m && !over.includes(m.status) && m.status !== "open") return;
    bus.off("out", see);
    done(m);
  };
  bus.on("out", see);
  see();
});

// each branch is tried on top of what the ones before it left on main
async function go(l) {
  for (const x of l.list.filter((x) => x.state !== "done")) {
    if (!l.on) return;
    x.state = "on";
    save(l);
    let m = await fix.begin(x.id, { spot: x.spot, ...(l.test && { test: l.test }) });
    x.merge = m.id;
    save(l);
    m = await calm(m.id);
    if (!l.on) return;
    const fine = m?.status === "open" && !m.left && !m.extra?.length && !m.names?.length && m.test?.state === "pass";
    if (fine) m = await fix.keep(m.id);
    if (m?.status !== "done" || !m.merged) return stopAt(l, m?.why || (m?.left ? `${x.name}'s branch has conflicts for you to look at.` : m?.test?.state === "pass" ? `${x.name}'s branch needed a fix. Look at it before it goes in.` : `The test didn't pass with ${x.name}'s branch in.`));
    Object.assign(x, { state: "done", merge: "" });
    save(l);
  }
  Object.assign(l, { on: false, why: "" });
  save(l);
}

export function more(project) {
  const l = lines.get(project);
  if (!l || l.on) throw new Error("There's nothing left to merge.");
  for (const x of l.list) if (x.merge && fix.list().find((m) => m.id === x.merge)?.merged) Object.assign(x, { state: "done", merge: "" });
  Object.assign(l, { on: true, why: "" });
  save(l);
  go(l).catch((err) => stopAt(l, clean(err.message)));
  return l;
}

export function stop(project) {
  const l = lines.get(project);
  if (!l) return {};
  if (l.on) {
    const at = l.list.find((x) => x.state === "on");
    stopAt(l, "You stopped it.");
    if (at?.merge) fix.stop(at.merge).catch(() => {});
  } else {
    lines.delete(project);
    send({ op: "line", line: { project, list: [] } });
  }
  return l;
}
