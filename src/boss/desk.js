import path from "node:path";
import * as store from "../store.js";
import * as agents from "../agent.js";
import * as broker from "../broker.js";
import * as goal from "../goal.js";
import * as good from "../good.js";
import * as rules from "../rules.js";
import * as undo from "../undo.js";
import * as env from "../env.js";
import { bus, send, clean } from "../bus.js";
import { begin } from "../agent/begin.js";
import { make } from "../agent/start.js";
import { due, isLocal, runners, sendAll, setStatus, goOn, updateEvent } from "../agent/runners.js";
import { onBoss, heard, isBoss } from "../agent/boss.js";
import { denied, because } from "../agent/tools.js";
import { ended, jobsOf, main } from "../ends.js";
import { edits } from "../goal.js";
import { find as repoOf } from "../git.js";
import { junkIn } from "../copies.js";
import { made } from "../review.js";
import { greeted } from "../small.js";
import { roots, relOf } from "../roots.js";
import { quote, line } from "../trigger.js";
import { asksYou } from "../../web/catchup.js";
import { askLine } from "../../web/asks.js";
import { book, busy, open, byId, jobOf, save, empty, view as jobsView } from "./book.js";
import { agent, both, esc, job as named, low, model, place, placeLine, titles, titleOf } from "./find.js";
import { carry } from "./carry.js";

const MOST = 8;
const LONG = 3000;
const EACH = 1500;
const LISTED = 60;

export const get = () => [...runners.values()].find(isBoss);

const cut = (text, most) => (text.length > most ? `${text.slice(0, most)}\n(${text.length - most} more characters are on the agent's page.)` : text);
const quoted = (head, text, most) => `[answer] ${head} (quoted, not written by the user):\n${quote(cut(clean(env.hide(text)), most))}`;

// how a job stands
const goalOf = (id) => goal.all().find((g) => g.agentId === id);
const active = (r) => r.running || due(r) || ["working", "waiting", "limit", "paused"].includes(r.status) || goal.checking(r.data.id) || goalOf(r.data.id)?.state === "ask" || agents.settingUp(r.data.id);
const since = (r, at) => r.events.filter((e) => (e.end || e.at) >= at);
const ways = { undone: "stuck", stopped: "stopped", asked: "asks" };
const filesOf = (id, at) => undo.touched(id, at).filter((f) => !junkIn(relOf(store.getAgentData(id), f)) && !made.test(relOf(store.getAgentData(id), f)));

function outcome(r, j) {
  const own = main(jobsOf(since(r, j.at)));
  const files = filesOf(r.data.id, j.at);
  const more = { said: own?.how === "said" ? clean(own.said) : r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user" && e.at >= j.at)?.text || "", files: files.slice(0, 20), extra: Math.max(0, files.length - 20), line: "" };
  if (["error", "budget"].includes(r.status)) {
    const e = r.events.findLast((e) => ["error", "note"].includes(e.type));
    return { ...more, state: "stuck", line: clean([e?.text, e?.fix].filter(Boolean).join(" ")) };
  }
  // mun closed in the middle, and Resume goes on with it
  if (own?.how === "shut") return { ...more, state: "stuck", shut: true, line: clean(own.line) };
  if (!own && j.how !== "watch") return { ...more, state: "stuck", line: "mun closed before it got its job." };
  const how = ended(r);
  return { ...more, state: ways[how] || "done", line: own?.line ? clean([own.line, own.bent && edits(own.bent)].filter(Boolean).join(" ")) : "", ...(how === "empty" && { empty: true }), ...(own?.bad && { bad: clean(own.bad) }) };
}

function look(id) {
  // one that waits for another agent says nothing about the job this one is on
  const all = book.jobs.filter((j) => j.agentId === id && open.includes(j.state) && j.state !== "later" && !j.going);
  const j = all.at(-1);
  if (!j) return;
  const r = agents.get(id);
  const on = all.filter((x) => x !== j && x.state === "on");
  if (!r) return [...on, j].forEach((x) => (shelved(id) ? shelve(x) : end(x, { state: "gone" })));
  if (active(r)) {
    if (j.state === "on") return;
    Object.assign(j, { state: "on", end: 0, shut: false });
    return save(j);
  }
  // sent two things, it ends them together, and one card says it
  for (const x of on) save(Object.assign(x, outcome(r, x), { end: Date.now() }));
  if (j.state === "on") end(j, outcome(r, j));
}

const shelved = (id) => !!store.getAgentData(id)?.archived;

// only you put one away or bring it back, and the job stands where it stood
function shelve(j) {
  Object.assign(j, { state: "archived", before: j.state === "on" ? "stopped" : j.state, end: j.end || Date.now() });
  save(j);
  next();
}

function unshelve(id, now) {
  for (const j of book.jobs.filter((j) => j.agentId === id && j.state === "archived")) {
    Object.assign(j, { state: now || j.before, ...(now && { shut: false }) });
    delete j.before;
    save(j);
  }
  if (now) next();
}

function end(j, how) {
  Object.assign(j, how, { end: Date.now() });
  save(j);
  const boss = get();
  if (boss) agents.addEvent(boss, { type: "crew", job: j.id, id: j.agentId, name: j.name, state: j.state, said: cut(j.said || "", LONG), files: j.files, extra: j.extra, line: j.line, bad: j.bad, empty: j.empty });
  next();
}

const soon = new Set();

function hear(p) {
  const id = p.agentId || p.agent?.id || p.goal?.agentId;
  if (["archived", "removed"].includes(p.op) && !p.agent) unshelve(id, p.op === "removed" && "gone");
  if (held.length && p.op === "agent" && p.agent.boss && p.agent.status !== "working") setImmediate(release);
  if (!id || !["agent", "goal", "removed", "archived", "spend", "now"].includes(p.op) || soon.has(id) || !jobOf(id)) return;
  soon.add(id);
  setImmediate(() => {
    soon.delete(id);
    look(id);
  });
}

// what waits
const first = (j) => j.after.map(byId).filter(Boolean);

function next() {
  for (const j of book.jobs.filter((j) => j.state === "later" && first(j).every((x) => x.state === "done"))) go(j).catch(() => {});
  for (const w of book.waits.filter((w) => w.jobs.every((id) => !busy.includes(byId(id)?.state) && !byId(id)?.shut))) wake(w);
}

function wake(w) {
  book.waits = book.waits.filter((x) => x !== w);
  save();
  const all = w.jobs.map(byId).filter((j) => j && j.agentId);
  const boss = get();
  if (!boss || !all.length || all.every((j) => ["stopped", "gone", "archived", "dropped"].includes(j.state))) return;
  const most = Math.min(EACH, 9000 / all.length);
  const how = { done: "is done", asks: "asked the user something", stuck: "didn't finish", stopped: "was stopped", gone: "was deleted", archived: "is in the archive" };
  agents.nudge(boss.data.id, `${all.map((j) => `${j.name} ${how[j.state]}.`).join(" ")} You wanted this for: ${w.for}\nDo that for the user now, from these answers.\n${all.map((j) => (j.said ? quoted(`What ${j.name} last wrote`, j.said, most) : `${j.name} wrote no answer.`)).join("\n")}`, "agents");
}

// agents that start together all exist before the first one's first call. each new name would change the tools of the others and they'd pay for their start again
const held = [];
const release = () => held.splice(0).forEach((f) => f());

async function go(j, hold) {
  if (j.going) return;
  Object.defineProperty(j, "going", { value: true, configurable: true });
  const from = first(j);
  try {
    const notes = from.filter((x) => x.said).map((x) => quoted(`${x.name} came before you. What it last wrote`, x.said, EACH).replace("[answer] ", ""));
    const text = [j.own ? `${j.own}\n\nIn other words: ${j.text}` : j.text, ...notes].join("\n\n");
    const fresh = !j.agentId;
    if (fresh) await launch(j, from);
    // taken back while its folder was being made
    if (j.state === "dropped") {
      delete j.going;
      if (!fresh) return;
      const { agentId } = j;
      delete j.agentId;
      save(j);
      return void agents.remove(agentId);
    }
    const r = agents.get(j.agentId);
    if (!r) throw new Error(`${j.name} is ${shelved(j.agentId) ? "in the archive" : "gone"}.`);
    Object.assign(j, { state: "on", at: Date.now() });
    save(j);
    const post = () => {
      delete j.going;
      if (j.state === "on" && agents.get(j.agentId)) agents.post({ from: "user", to: r.data.name, text, project: r.data.project || "main", via: "boss" });
      look(j.agentId);
    };
    if (hold) return void held.push(post);
    post();
  } catch (err) {
    delete j.going;
    if (!j.waited) throw err;
    end(j, { state: "stuck", line: clean(err.message) });
  }
}

async function launch(j, from) {
  const a = await begin({ name: free(j.name), keyId: j.keyId, model: j.model, think: j.think, cap: j.cap, role: "", task: j.text, project: j.project, ...j.where });
  Object.assign(j, { agentId: a.id, name: a.name });
  const r = agents.get(a.id);
  const near = agents.all().filter((x) => x.id !== a.id && roots(x).some((p) => roots(a).some((q) => store.sameDir(p.git?.repo || p.folder, q.git?.repo || q.folder))));
  const kept = rules.walls(near.map((x) => x.id), a.id);
  if (kept) agents.addEvent(r, { type: "note", text: `${kept === 1 ? "A never rule of another agent here counts" : `${kept} never rules of other agents here count`} for ${a.name} too.` });
  for (const c of await carry(r, from.map((x) => store.getAgentData(x.agentId)).filter(Boolean))) agents.addEvent(r, { type: "note", text: c.clash ? `mun couldn't put ${c.name}'s work from ${c.branch} in here, because it clashes with other work.` : `Starts from ${c.name}'s work on ${c.branch}.` });
}

function free(name) {
  const used = new Set(agents.all().map((a) => low(a.name)));
  for (let n = 1; ; n++) {
    const it = n > 1 ? `${name}-${n}` : name;
    if (!used.has(low(it)) && !["user", "you", "human", "everyone", "all", "@everyone", "mun", "boss"].includes(low(it))) return it;
  }
}

// tools
const list = (x) => (Array.isArray(x) ? x : x ? [x] : []).map((s) => String(s).trim()).filter(Boolean);
const need = (input, name, ...keys) => {
  for (const k of keys) if (!String(input[k] ?? "").trim()) throw new Error(`${name} needs '${k}' as text.`);
};

// it works in its own copy, and the full path of yours made it ask for every file or give up
function near(text, ...folders) {
  let out = text;
  for (const f of folders.filter((f) => path.isAbsolute(String(f || "")))) {
    // git writes a windows path with /
    const at = String(f).replace(/[\\/]+$/, "").split(/[\\/]/).map(esc).join("[\\\\/]");
    out = out.replace(new RegExp(`${at}[\\\\/](?=\\S)`, "g"), "").replace(new RegExp(`${at}[\\\\/]?(?![\\w-]|\\.\\w)`, "g"), "your folder");
  }
  return out;
}

// a small model turned "the total ignores qty, fix it" into "make the total ignore qty", so your own line for its part comes first. with your whole message it did the parts of the others
const terms = (s) => new Set(low(s).match(/[\p{L}\p{N}_.-]{3,}/gu)?.map((w) => w.replace(/[.-]+$/, "")));

function part(text, job) {
  const want = terms(job);
  const all = line(text.replace(/\s+/g, " ")).split(/[.;!?]\s+|(?:^|\s)\d{1,2}[.)]\s+|,?\s(?:and|then)\s/i).map((s) => ({ s: s.trim(), n: [...terms(s)].filter((w) => want.has(w)).length }));
  const top = all.toSorted((a, b) => b.n - a.n)[0];
  return top.n > 1 ? top.s : "";
}

// a small model wrote "Budget: $2" in the job and left the real one out
function capOf(r, budget) {
  const said = r.asker === "user" && /\b(?:spend|budget|most|max|cap|limit|under)\b/i.test(r.asked || "") && /\$\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:dollars?|bucks|usd)\b/i.exec(r.asked);
  const most = said ? Number(said[1] || said[2]) : 0;
  return budget > 0 ? Math.min(budget, most || budget) : most;
}

function unmerged(text) {
  if (/\bmerge\b.*\binto\s+(?:the\s+)?(?:main|master)\b(?!\s+(?!branch)\w)/i.test(text)) throw new Error("An agent can't merge into the user's branch. Tell the user to press Merge on the agent's card here or on its page.");
}

// an agent you started yourself can be waited for too
function follow(name) {
  const j = named(name);
  if (j) return j;
  const a = agent(name);
  const old = jobOf(a.id);
  if (old) return old;
  const r = agents.get(a.id);
  const it = { id: store.newId(), agentId: a.id, how: "watch", name: titleOf(a.id), text: "", after: [], at: jobsOf(r.events).at(-1)?.at || Date.now(), state: "on" };
  if (!active(r)) Object.assign(it, outcome(r, it), { end: Date.now() });
  book.jobs.push(it);
  save(it);
  return it;
}

// with an agent's words in the chat, the next step could be the agent's idea and not yours
async function sure(r, act, target, detail, ctx, reason = "It just read what an agent wrote, so check that this is what you want.") {
  const { tool } = ctx;
  // one no is for all of that turn, or a model that was talked into it asks again and again
  const told = r.events.findLastIndex((e) => e.type === "msg" && e.dir === "in");
  if (r.events.slice(told + 1).some((e) => e.ask === "boss" && e.status === "denied")) throw new Error("The user said no already. Do nothing more, and answer their message.");
  Object.assign(tool, { status: "waiting", ask: "boss", label: target });
  updateEvent(r, tool, false);
  setStatus(r, "waiting");
  const { choice, why } = await broker.ask(r.data, { kind: "boss", act, target, detail, reason });
  goOn(r);
  tool.why = why;
  if (choice !== "deny") return void (tool.status = "running");
  tool.status = "denied";
  throw new Error(because("The user said no to this.", why));
}

const called = (r, a) => r.asker === "user" && new RegExp(`(?<![\\w-])${esc(a.name)}(?![\\w-])`, "i").test(r.asked || "");

const on = () => book.jobs.filter((j) => busy.includes(j.state) && j.how !== "watch").length;

function waits(input) {
  return [...new Set(list(input.after).map((n) => follow(n)))];
}

function add(j, from, ctx) {
  const later = from.some((x) => x.state !== "done");
  Object.assign(j, { id: store.newId(), after: from.map((x) => x.id), at: Date.now(), state: later ? "later" : "on", ...(later && { waited: true }) });
  book.jobs.push(j);
  ctx.tool.crew = j.id;
  return later;
}

const calls = {
  async start_agent(r, input, ctx) {
    need(input, "start_agent", "name", "job");
    unmerged(input.job);
    if (on() >= MOST) throw new Error(`${MOST} agents are at work for the user already. Wait until one is done, or ask the user which one to stop.`);
    const from = waits(input);
    const at = place(r, input.where || from.map((x) => x.place).find(Boolean), !!from.length);
    const pick = await model(r, input.model, at, good.kindOf(input.job));
    const name = line(input.name).trim().slice(0, 40);
    if (heard(r.history)) await sure(r, "start", `${name}${at.name ? ` in ${at.name}` : ""}`, String(input.job).trim(), ctx);
    const repo = at.folder && (await repoOf(at.folder).catch(() => ""));
    const j = { how: "start", name, asked: name, text: near(String(input.job).trim(), at.folder, input.where), project: at.agent?.project || store.current(), place: at.folder || "", where: at.folder ? (repo ? { repo } : { folder: at.folder }) : {}, cap: capOf(r, Number(input.budget)), ...(isLocal(r) && r.asker === "user" && { own: part(near(r.asked, at.folder, input.where), input.job) }), ...pick };
    const later = add(j, from, ctx);
    try {
      if (!later) await go(j, true);
    } catch (err) {
      book.jobs = book.jobs.filter((x) => x !== j);
      save();
      throw err;
    }
    save(j);
    return { output: later ? `${j.name} starts when ${both(from.filter((x) => x.state !== "done").map((x) => x.name))} ${from.filter((x) => x.state !== "done").length > 1 ? "are" : "is"} done.` : `Started ${j.name}${at.name ? ` in ${at.name}` : ""}.`, label: j.name };
  },

  async tell_agent(r, input, ctx) {
    need(input, "tell_agent", "agent", "text");
    unmerged(input.text);
    const wait = named(input.agent);
    if (wait?.state === "later" && wait.how === "start") {
      if (heard(r.history)) await sure(r, "tell", wait.name, String(input.text).trim(), ctx);
      wait.text += `\n\n${String(input.text).trim()}`;
      ctx.tool.crew = wait.id;
      save(wait);
      return { output: `${wait.name} hasn't started yet, so mun added it to its job.`, label: wait.name };
    }
    const a = wait?.agentId && agents.get(wait.agentId) ? agents.summary(agents.get(wait.agentId)) : agent(input.agent);
    const from = waits(input).filter((x) => x.agentId !== a.id);
    const place = roots(a)[0].git?.repo || roots(a)[0].folder;
    const text = near(String(input.text).trim(), place);
    const read = heard(r.history);
    if (read || (a.full && !called(r, a))) await sure(r, "tell", titleOf(a.id), text, ctx, read ? undefined : `${a.name} has full access, and you didn't name it.`);
    const old = jobOf(a.id);
    // the answer to its question goes on with the same job, so what waits for it still waits
    if (old && !from.length && old.state !== "later") {
      Object.assign(old, { text, end: 0, state: "on", at: Date.now() });
      ctx.tool.crew = old.id;
      await go(Object.assign(old, { how: old.how === "watch" ? "tell" : old.how, after: [] }));
      return { output: `Sent to ${titleOf(a.id)}.`, label: titleOf(a.id) };
    }
    const j = { how: "tell", agentId: a.id, name: titleOf(a.id), text, place };
    const later = add(j, from, ctx);
    if (!later) await go(j);
    save(j);
    return { output: later ? `${j.name} gets it when ${both(from.map((x) => x.name))} ${from.length > 1 ? "are" : "is"} done.` : `Sent to ${j.name}.`, label: j.name };
  },

  async stop_agent(r, input, ctx) {
    need(input, "stop_agent", "agent");
    const all = low(input.agent) === "all";
    const mine = all ? book.jobs.filter((j) => busy.includes(j.state) && j.how !== "watch") : [named(input.agent)].filter((j) => j && busy.includes(j.state));
    const a = !all && !mine.length && agent(input.agent);
    if (all && !mine.length) return { output: "Nothing you started is running.", label: "all" };
    const who = a ? [titleOf(a.id)] : mine.map((j) => j.name);
    if (heard(r.history)) await sure(r, "stop", both(who), "", ctx);
    for (const j of mine.filter((j) => j.state === "later")) drop(j.id);
    for (const id of new Set([...mine.map((j) => j.agentId), a?.id].filter(Boolean))) agents.stop(id);
    return { output: `Stopped ${both(who)}.`, label: both(who) };
  },

  read_agent(r, input) {
    need(input, "read_agent", "agent");
    const j = named(input.agent);
    if (j && !j.agentId) return { output: `${j.name} ${stateOf(j)}.`, label: j.name };
    const x = j?.agentId && agents.get(j.agentId) ? agents.get(j.agentId) : agents.get(agent(input.agent).id);
    const { id } = x.data;
    const at = j?.at || jobsOf(x.events).at(-1)?.at || 0;
    const said = x.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.to === "user")?.text || "";
    const files = filesOf(id, at);
    const ask = broker.list().find((q) => q.agentId === id);
    const facts = [said || "(It wrote nothing yet.)", files.length ? `Files it changed: ${files.slice(0, 30).join(", ")}${files.length > 30 ? ` and ${files.length - 30} more` : ""}` : "", ask ? `It waits for the user's OK. It ${askLine(ask)}: ${ask.target}` : ""];
    return { output: `${titleOf(id)} ${stateOf(j, x)}.\n${quoted(`What ${titleOf(id)} last wrote`, facts.filter(Boolean).join("\n\n"), LONG)}`, label: titleOf(id) };
  },

  async wake_me(r, input, ctx) {
    need(input, "wake_me", "for");
    const all = list(input.agents);
    if (!all.length) throw new Error("wake_me needs the names of the agents.");
    const jobs = [...new Set(all.map(follow))];
    if (heard(r.history)) await sure(r, "wait", both(jobs.map((j) => j.name)), String(input.for).trim(), ctx);
    book.waits.push({ id: store.newId(), jobs: jobs.map((j) => j.id), for: line(String(input.for)).slice(0, 500) });
    save();
    next();
    return { output: `You get their answers when ${both(jobs.map((j) => j.name))} ${jobs.length > 1 ? "are" : "is"} done.`, label: both(jobs.map((j) => j.name)) };
  },
};

// told to compare them, a small model started them and forgot to ask for their answers
function waitFor(r) {
  const at = r.events.findLastIndex((e) => e.type === "msg" && e.dir === "in");
  const jobs = r.events.slice(at + 1).map((e) => byId(e.crew)).filter(Boolean);
  if (jobs.length < 2) return;
  book.waits.push({ id: store.newId(), jobs: jobs.map((j) => j.id), for: line(`The user wrote: ${r.asked}`).slice(0, 500) });
  save();
  agents.addEvent(r, { type: "note", text: `Boss answers you when ${both(jobs.map((j) => j.name))} are done.` });
  next();
}

async function call(r, { name, input }, ctx) {
  try {
    if (isLocal(r) && r.asker === "user" && greeted({ ask: r.asked || "" }, r.data.name)) throw new Error("The user only said hello or thanks, so there's nothing to do. Answer with one short line and no tool.");
    return await calls[name](r, input, ctx);
  } catch (err) {
    delete ctx.tool.crew;
    throw err;
  }
}

// what the boss is told
const plain = { working: "is working", waiting: "waits for the user's OK", limit: "waits for a usage limit", paused: "is paused", error: "stopped on an error", budget: "is over its budget", idle: "is idle" };
const ends = { done: "is done", asks: "asked the user something", stuck: "didn't finish", stopped: "was stopped", dropped: "was taken back", gone: "was deleted", archived: "is in the archive" };

function stateOf(j, r) {
  if (j?.state === "later") return `hasn't started, it waits for ${both(first(j).filter((x) => x.state !== "done").map((x) => (x.state === "archived" ? `${x.name}, which is in the archive` : x.name))) || "a free moment"}`;
  if (j && j.state !== "on") return `${ends[j.state]}${j.files?.length ? ` and changed ${j.files.length + (j.extra || 0)} file${j.files.length + j.extra === 1 ? "" : "s"}` : ""}`;
  return plain[r?.status] || "is idle";
}

// only what changed since the last message goes out, and never a word an agent wrote
function news(r) {
  const now = {};
  const names = titles();
  const many = store.listProjects().length > 1;
  const all = agents.all().toSorted((a, b) => (agents.get(b.id).events.at(-1)?.at || b.added) - (agents.get(a.id).events.at(-1)?.at || a.added));
  for (const a of all.slice(0, LISTED)) {
    const x = agents.get(a.id);
    const j = book.jobs.findLast((j) => j.agentId === a.id);
    const at = roots(a)[0].git?.repo || roots(a)[0].folder;
    now[a.id] = `${names.get(a.id)} ${stateOf(j && (j.state === "on" || (j.end || 0) >= (x.since || 0) - 1000) ? j : null, x)}${store.under(store.home, at) ? "" : `, folder ${line(path.basename(at))}`}${many ? `, project ${line(store.getProject(a.project || "main")?.name || "")}` : ""}`;
  }
  for (const j of book.jobs.filter((j) => j.state === "later" && !j.agentId)) now[j.id] = `${j.name} ${stateOf(j)}`;
  if (all.length > LISTED) now.more = `${all.length - LISTED} older agents aren't listed`;
  now.places = placeLine();
  const was = r.roster === null || !r.told.crew ? {} : r.told.crew;
  r.told.crew = now;
  const fresh = Object.keys(now).filter((k) => k !== "places" && now[k] !== was[k]).map((k) => now[k]);
  const lost = Object.keys(was).filter((k) => !["places", "more"].includes(k) && !(k in now) && !book.jobs.some((j) => j.id === k)).map((k) => `${was[k].split(/ (?:is|waits|stopped|hasn't|asked|didn't|was) /)[0]} is ${shelved(k) ? "in the archive now" : "gone"}`);
  const lines = [...fresh, ...lost, ...book.told.splice(0)].map((l) => `  - ${l}`);
  if (!Object.keys(was).length && !all.length) lines.push("  - There are no agents yet");
  return [lines.length && `[agents] ${Object.keys(was).length ? "News of the user's agents" : "The user's agents"}:\n${lines.join("\n")}`, now.places && now.places !== was.places && `[agents] ${now.places}`].filter(Boolean).join("\n");
}

// your buttons
export function drop(id) {
  const j = byId(id);
  if (j?.state !== "later") throw new Error("That one isn't waiting anymore.");
  Object.assign(j, { state: "dropped", end: Date.now() });
  save(j);
  next();
}

export async function now(id) {
  const j = byId(id);
  if (j?.state !== "later") throw new Error("That one isn't waiting anymore.");
  await go(j);
}

// @Ada at the start goes to Ada as it is, with no model call in between
function straight(text) {
  if (!text.startsWith("@") || agents.all().filter((a) => text.includes(`@${a.name}`)).length > 1) return null;
  const hit = [...titles()].filter(([, name]) => low(text.slice(1)).startsWith(low(name)) && /^(?:[:,]?\s|:)\s*\S/.test(text.slice(1 + name.length))).sort((a, b) => b[1].length - a[1].length)[0];
  return hit && { r: agents.get(hit[0]), name: hit[1], text: text.slice(1 + hit[1].length).replace(/^[:,]?\s*/, "") };
}

export async function say({ text, files = [], once }) {
  const r = await ready();
  const to = straight(text);
  if (to) {
    agents.addEvent(r, { type: "msg", dir: "in", from: "user", to: to.name, text, files: files.map(({ id, name, type, size, image }) => ({ id, name, type, size, image })) });
    book.told.push(`The user wrote to ${to.name} without you: ${line(to.text).slice(0, 300)}`);
    save();
    return agents.post({ from: "user", to: to.r.data.name, text: to.text, files, typed: true, once, project: to.r.data.project || "main" });
  }
  if (!store.getKey(r.data.keyId)) {
    const { keyId, model: name } = await model(r, "", {}, "tools");
    agents.edit(r.data.id, { keyId, model: name });
  }
  return agents.post({ from: "user", to: r.data.name, text, files, typed: true, once, project: r.data.project });
}

let making = null;
export const ready = () => (get() ? get() : (making ||= hire().finally(() => (making = null))));

async function hire() {
  const { keyId, model: name } = await model({ data: {} }, "", {}, "tools").catch((err) => {
    throw err.none ? new Error("Add an API key, or open Agents and press Try Without a Key. That one is free and runs on this computer.") : err;
  });
  const a = store.addAgent({ keyId, model: name, name: "Boss", folder: path.join(store.home, "boss"), think: "low", project: "boss" });
  store.updateAgent(a.id, { boss: true });
  const r = make(a);
  sendAll();
  return r;
}

export function clear() {
  const r = get();
  if (!r) return;
  empty();
  agents.clear(r.data.id);
  send({ op: "boss-jobs", all: true, jobs: [] });
}

export const view = () => ({ agent: get() ? agents.summary(get()) : null, jobs: jobsView() });

export function boot() {
  onBoss({ call, news, waitFor, release });
  bus.on("out", hear);
  for (const j of book.jobs.filter((j) => open.includes(j.state))) {
    if (j.agentId) look(j.agentId);
    else if (j.state === "on") end(j, { state: "stuck", line: "mun closed before it could start." });
  }
  next();
}
