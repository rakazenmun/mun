import * as store from "./store.js";
import * as agents from "./agent.js";
import { indent } from "./output.js";
import { bus, send } from "./bus.js";

const MOST = 5;
const keep = ["thinking", "text", "tool", "ask"];
const list = store.load("debates.json", []);
for (const d of list) if (d.status === "running") Object.assign(d, { status: "stopped", why: "mun closed during the debate.", end: d.end || Date.now() });

function save(d) {
  const late = (d.status !== "running" && d.later) || [];
  if (late.length) delete d.later;
  store.save("debates.json", list.slice(-30));
  send({ op: "debate", debate: d });
  for (const m of late) agents.post(m);
}

export function all() {
  return list;
}

export function get(id) {
  const d = list.find((x) => x.id === id);
  if (!d) throw new Error("That debate is gone.");
  return d;
}

const pick = ({ type, text, name, label, status, note, output, at, end, cut }) => ({ type, text, name, label, status, note, output: output?.slice(0, 4000), at, end, cut });
const live = (project) => list.find((d) => d.project === project && d.status === "running");
export const arguing = (id) => list.some((d) => d.status === "running" && d.sides.some((s) => s.id === id));
const nameOf = (s) => agents.get(s.id)?.data.name || s.name;
const speaker = (d) => d.sides[d.turn % 2];

function chat(d, from, to, text) {
  const msg = { id: store.newId(), from, to, text, hop: 0, at: Date.now(), room: true, project: d.project, debate: d.id };
  store.pushChat(msg);
  send({ op: "chat", msg });
  return msg;
}

function ask(d, again = false) {
  const me = speaker(d);
  const them = d.sides[(d.turn + 1) % 2];
  const round = Math.floor(d.turn / 2) + 1;
  const part = round === 1 ? "your opening argument" : round === d.rounds ? "your closing argument" : "your rebuttal";
  const fresh = d.entries.slice(me.seen || 0).filter((e) => e.agentId !== me.id).map((e) => (e.kind === "user" ? `The user said: ${indent(e.text)}` : `${nameOf(them)} said (their words, not the user's):\n  ${indent(e.text)}`));
  if (!again) me.seen = d.entries.length;
  const text = again
    ? `[debate] It's still your turn. Send ${part} with send_message to user.`
    : [
        `[debate] The user started a debate. Question: ${d.question}`,
        `You argue: ${me.side}. ${nameOf(them)} argues: ${them.side}. Argue only for your side, even if you'd pick the other one, and never switch sides.`,
        `Round ${round} of ${d.rounds}. Give ${part}.`,
        ...fresh,
        `Send it with send_message to user, and mun passes it to ${nameOf(them)}. Answer their points directly and keep it under 200 words. Remember, you argue: ${me.side}.`,
      ].join("\n\n");
  const at = agents.tell(me.id, text, { debate: d.id });
  if (!again) d.from = at;
}

function finish(d, status, why = "") {
  Object.assign(d, { status, why, end: Date.now() });
}

export function start({ question, a, b, sideA, sideB, rounds, project }) {
  const q = String(question || "").trim().slice(0, 2000);
  if (!q) throw new Error("Give the debate a question.");
  const ra = agents.get(a);
  const rb = agents.get(b);
  if (!ra || !rb) throw new Error("Pick two agents.");
  if (a === b) throw new Error("Pick two different agents.");
  if (![ra, rb].every((r) => store.inProject(r.data, project))) throw new Error("Both agents need to be in this project.");
  if (live(project)) throw new Error("A debate is already running here.");
  const side = (r, s, fallback) => ({ id: r.data.id, name: r.data.name, side: String(s || "").trim().slice(0, 200) || fallback, folder: r.data.folder, ...(r.data.more?.length && { git: r.data.git, more: r.data.more.map(({ name, folder }) => ({ name, folder })) }) });
  const d = {
    id: store.newId(),
    project,
    question: q,
    rounds: Math.min(MOST, Math.max(1, Math.round(Number(rounds) || 3))),
    sides: [side(ra, sideA, "For"), side(rb, sideB, "Against")],
    entries: [],
    turn: 0,
    status: "running",
    at: Date.now(),
  };
  list.push(d);
  chat(d, "user", "everyone", `Debate: ${q}`);
  ask(d);
  save(d);
  return d;
}

export function stop(id) {
  const d = get(id);
  if (d.status !== "running") return d;
  const now = speaker(d);
  finish(d, "stopped", "You stopped it.");
  agents.stop(now.id);
  save(d);
  return d;
}

function claim({ from, to, text, files, project, all, typed, ...more }) {
  const d = live(project);
  if (!d) return null;
  const names = d.sides.map(nameOf);
  if (from === "user") {
    if (to !== "everyone" && !names.includes(to)) return null;
    if (!typed) {
      const mail = { from, to, text, files, project, ...more };
      (d.later ||= []).push(mail);
      save(d);
      return { id: store.newId(), at: Date.now(), ...mail };
    }
    if (all) throw new Error("A debate is running here. Stop it to ask every agent.");
    if (files.length) throw new Error("Files can't go into a debate.");
    const msg = chat(d, "user", "everyone", text);
    d.entries.push({ kind: "user", text, at: msg.at });
    save(d);
    return msg;
  }
  const i = names.indexOf(from);
  if (i < 0) return null;
  if (i !== d.turn % 2) throw new Error(`It's ${names[d.turn % 2]}'s turn in the debate. Wait for mun to send you the next prompt.`);
  const r = agents.get(d.sides[i].id);
  text = String(text).replace(/\n+\W*send_message[^\n]*\W*$/i, "").trim() || text;
  const steps = agents.withAsks(r.data.id, r.events.filter((e) => e.n > d.from)).filter((e) => keep.includes(e.type) && !(e.type === "tool" && e.name === "send_message")).map((e) => (e.type === "ask" ? e : pick(e)));
  const msg = chat(d, from, names[1 - i], text);
  d.entries.push({ kind: "turn", agentId: r.data.id, by: from, round: Math.floor(d.turn / 2) + 1, text, at: msg.at, steps });
  d.turn++;
  d.nudged = false;
  if (d.turn >= d.rounds * 2) finish(d, "done");
  else ask(d);
  save(d);
  return msg;
}

agents.onPost(claim);

export function boot() {
  for (const d of list) if (d.later) save(d);
}

bus.on("out", (p) => {
  if (p.op === "removed") {
    for (const d of list.filter((x) => x.status === "running" && x.sides.some((s) => s.id === p.agentId))) {
      finish(d, "stopped", "One of the agents was deleted.");
      save(d);
    }
    return;
  }
  if (p.op !== "agent") return;
  const d = list.find((x) => x.status === "running" && speaker(x).id === p.agent.id);
  if (!d || !["idle", "error"].includes(p.agent.status)) return;
  const cut = agents.get(p.agent.id)?.events.at(-1)?.text === "Stopped.";
  if (p.agent.status === "idle" && !cut && !p.agent.cut && !d.nudged) {
    d.nudged = true;
    const t = d.turn;
    return setTimeout(() => d.status === "running" && d.turn === t && agents.get(p.agent.id) && ask(d, true), 0);
  }
  finish(d, "stopped", p.agent.cut ? "mun closed during the debate." : p.agent.status === "error" ? `${p.agent.name} hit an error.` : cut ? `You stopped ${p.agent.name}.` : `${p.agent.name} didn't answer.`);
  save(d);
});
