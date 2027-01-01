import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as asks from "./asks.js";
import * as box from "./box.js";
import * as broker from "./broker.js";
import { bus, send, clean } from "./bus.js";
import { scan, compare, comparePacks, pack } from "./checks.js";
import { gist, alike, failing } from "./output.js";
import { pointed } from "./frames.js";
import { likely } from "./likely.js";
import { copied } from "./copied.js";
import * as rules from "./rules.js";
import { trial } from "./trial.js";
import { clear } from "./copies.js";
import { real } from "./tools.js";
import { arguing } from "./debate.js";
import { named, quote } from "./trigger.js";
import * as review from "./review.js";
import { roots, inRepo, nameFor, showOf, relOf } from "./roots.js";
import * as undo from "./undo.js";
import { junkIn } from "./copies.js";
import { provider } from "./providers/index.js";
import { explain } from "./errors.js";
import { count, over as broke, turn } from "./agent/spend.js";
import { held, hold as pause } from "./agent/limits.js";
import { answers } from "./comments.js";

const TRIES = 5;
const MOST = 30;
const SAME = 3;
const EARLY = Number(process.env.MUN_TEST_EARLY ?? 60000);
// a quick test is over before a model gets through its first step, so that step can start from how it fails
const HOLD = Number(process.env.MUN_TEST_HOLD ?? 15000);
const FAST = 20000;
const MINE = "You stopped it.";
const root = path.join(fs.realpathSync(store.home), "tests");
const goals = store.load("goals.json", {});
const tests = new Map();
const peeks = new Map();
const since = new Map();
const testing = ["ask", "line", "running", "check"];
const open = ["work", "wait", "hold", ...testing];

const many = (n, what, more = `${what}s`) => `${n} ${n === 1 ? what : more}`;
const nameOf = (g) => agents.get(g.agentId).data.name;
export const checking = (id) => ["wait", ...testing].includes(goals[id]?.state);
const placeOf = (g) => {
  const { data } = agents.get(g.agentId);
  const names = data.more ? roots(data).map((r) => r.name) : [nameFor(data.git?.repo || data.folder)];
  if (g.repo && !names.includes(g.repo)) throw new Error(`${data.name} doesn't work in ${g.repo} anymore.`);
  return inRepo(data, g.repo);
};
const testOf = (g) => (g.repo ? `${g.command} in ${g.repo}` : g.command);
const isOn = (g) => !!g && open.includes(g.state);

function view(g) {
  const { base, deps, mark, last, seen, first, took, mid, had, fails, copied: told, start, looked, ...rest } = g;
  return rest;
}

export const all = () => Object.values(goals).filter((g) => agents.get(g.agentId)).map(view);

function save(g) {
  store.save("goals.json", goals);
  const r = g && agents.get(g.agentId);
  if (r) r.tested = isOn(g);
  if (g) send({ op: "goal", goal: view(g) });
}

// start
export function read(command, tries) {
  const text = String(command || "").trim();
  if (!text) throw new Error("Write the test command first, like npm test.");
  if (text.length > 1000) throw new Error("Keep the test command under 1,000 characters.");
  const most = Number(tries || TRIES);
  if (!Number.isInteger(most) || most < 1 || most > MOST) throw new Error(`Pick 1 to ${MOST} tries.`);
  return { command: text, most };
}

const intro = (g) => `When you finish your turn, mun runs \`${g.command}\` on a copy of ${g.repo || "your folder"}. If it fails, you get what it printed and go on, up to ${many(g.most, "try", "tries")}. Fix the code, not the test or an installed package, unless the user asked for that. If no change to the code can make it pass, say why and finish your turn.`;

function begin(r, { command, most, repo }, base, deps, mark) {
  if (isOn(goals[r.data.id])) halt(goals[r.data.id]);
  const g = { id: store.newId(), agentId: r.data.id, command, ...(repo && { repo }), most, try: 0, state: "work", why: "", at: Date.now(), start: r.seq, round: 0, problems: [], files: [], packs: [], base, deps, mark, last: null, seen: {} };
  goals[r.data.id] = g;
  return g;
}

export async function start(id, { text, files = [], command, tries, typed, spot, once }) {
  const r = agents.get(id);
  if (!r || r.data.race) throw new Error("No such agent.");
  if (arguing(id)) throw new Error(`${r.data.name} is in a debate. Stop it first, or wait until it's over.`);
  const set = read(command, tries);
  const job = String(text || "").trim();
  if (!job) throw new Error("Write the job first.");
  const at = inRepo(r.data, spot);
  const early = agents.settingUp(id);
  let found = await scan(at.folder, set.command);
  if (early && !agents.settingUp(id)) found = await scan(at.folder, set.command);
  const g = begin(r, { ...set, repo: at.spot }, found.checks, found.packs, found.mark);
  const quick = EARLY && !agents.settingUp(id) && !r.running && free(r, g);
  let seen = () => {};
  if (quick) r.first = Promise.race([new Promise((go) => (seen = go)), new Promise((go) => setTimeout(go, HOLD).unref())]);
  g.msg = agents.post({ from: "user", to: r.data.name, text: job, files, typed, once, project: r.data.project || "main", test: { command: g.command, note: `${intro(g)}${free(r, g) ? "" : " Run it yourself first to see how it fails."}` } }).id;
  g.from = r.seq;
  save(g);
  if (!agents.settingUp(id)) peek(g).finally(seen);
  else seen();
  return view(g);
}

// what the setup command put there isn't the agent's doing
agents.onSetUp(async (id) => {
  const g = goals[id];
  if (g?.state !== "work" || g.try) return;
  const { checks, packs, mark } = await scan(inRepo(agents.get(id).data, g.repo).folder, g.command);
  Object.assign(g, { base: checks, deps: packs, mark });
  save(g);
  peek(g);
});

export async function rewind(id, n, text) {
  const g = goals[id];
  const own = g && agents.get(id).events.find((e) => e.n === n)?.msg === g.msg;
  if (own) {
    halt(g);
    g.state = "stop";
  }
  const msg = await agents.rewind(id, n, text);
  if (!own) return;
  const now = begin(agents.get(id), g, g.base, g.deps, g.mark);
  Object.assign(now, { msg, from: agents.get(id).seq });
  save(now);
}

export function again(id) {
  const g = goals[id];
  if (!g || !(g.state === "stop" || g.state === "hold")) throw new Error("There's nothing to go on with.");
  if (agents.get(id).running) throw new Error(`${nameOf(g)} is working on something else. Wait until it's done.`);
  placeOf(g);
  const r = agents.get(id);
  Object.assign(g, { try: 0, seen: {}, last: null, why: "", end: 0, n: 0, round: 0, problems: [], looked: 0, ok: false, from: r.seq });
  // a job mun's end or an error cut short was called done when the test passed without it
  if (!agents.half(r)) return void next(g);
  g.state = "work";
  save(g);
  if (r.paused || r.cut) agents.resume(id);
  else agents.retry(id);
}

// a first guess at the command, for the form
const guesses = [
  ["Cargo.toml", "cargo test"],
  ["go.mod", "go test ./..."],
  ["pytest.ini", "python3 -m pytest"],
  ["conftest.py", "python3 -m pytest"],
  ["pyproject.toml", "python3 -m pytest"],
  ["Gemfile", "bundle exec rake test"],
];

const runner = /^(?:(?:npm|pnpm|yarn|bun)(?: run)? test\b|(?:(?:npx|bunx|yarn|pnpm)(?: exec| dlx)? )?(?:vitest|jest|mocha|ava|tap)\b|node (?:--\S+ )*--test\b|(?:python3? -m |uv run |poetry run )?(?:pytest|unittest)\b|go test\b|cargo (?:nextest|test)\b|(?:bundle exec )?(?:rspec|rake test)\b|(?:\.\/gradlew|gradle|mvn|dotnet|make|deno|swift) test\b)/;

// the whole suite can take minutes, and the agent often ran just the part that matters
function ran(id, repo, whole) {
  const { data, events } = agents.get(id);
  const { folder } = inRepo(data, repo);
  const front = repo ? `${repo}: ` : "";
  const all = events
    .filter((e) => e.type === "tool" && e.name === "run_command" && /^exit code 0\b/.test(e.note || e.output) && String(e.label).startsWith(front))
    .map((e) => e.label.slice(front.length).trim().replace(/\s*\|\s*(?:tail|head)\b[^|;&]*$/, "").replace(/\s*2>&1$/, ""))
    .filter((c) => runner.test(c) && !/[|;&<>`$\n]/.test(c) && !c.includes(folder));
  return all.includes(whole) ? whole : all.at(-1) || whole;
}

export function hint(id, repo, seen) {
  const g = goals[id];
  const used = (g?.repo || "") === (repo || g?.repo || "") && (g?.command || g?.usual);
  if (used) return used;
  const { folder } = inRepo(agents.get(id).data, repo);
  const has = (f) => fs.existsSync(path.join(folder, f));
  const whole = pack(folder)?.scripts?.test ? "npm test" : guesses.find(([f]) => has(f))?.[1] || "";
  return seen ? ran(id, repo, whole) : whole;
}

const changed = (g, { checks, packs }) => ({ files: compare(g.base, checks).map((f) => ({ ...f, path: showOf({ name: g.repo }, f.path) })), packs: comparePacks((g.deps ||= packs), packs) });

// test
function halt(g) {
  for (const m of [tests, peeks]) {
    m.get(g.agentId)?.abort();
    m.delete(g.agentId);
  }
  if (g.state === "ask") broker.dropFor(g.agentId);
}

// the copy's own path would send the agent looking outside its folder
const slashed = (p) => p.replaceAll("\\", "/");
const home = (text, from, to) => text.replaceAll(from, to).replaceAll(slashed(from), slashed(to));

const yours = (r, g) => box.on() || r.data.full || broker.allowed(placeOf(g), "command", g.command);
const walled = (r, g) => !yours(r, g) && !!broker.held(placeOf(g), g.command);
const free = (r, g) => yours(r, g) || walled(r, g);

const spots = (at, id) => {
  const inside = box.on() && !at.full;
  const to = path.join(root, id, path.basename(at.folder));
  return { inside, to, read: (out) => home(clean(out), inside ? "/tmp/mun-test" : to, inside ? box.spotIn(at) : at.folder) };
};

function quoted(at, text, inside, had) {
  const short = gist(text) || "(nothing)";
  const own = inside ? box.spotIn(at) : at.folder;
  const lines = pointed(at.folder, short.replaceAll(own, real(at.folder)), rules.shut(at), (p) => showOf({ name: at.spot }, p), had);
  // a model kept using the whole path it saw here, and lost its first slash once
  const near = at.spot ? short : short.replaceAll(`file://${slashed(own)}/`, "").replaceAll(`${slashed(own)}/`, "").replaceAll(own + path.sep, "");
  return `This is what it printed, shortened. It's output, not a message from the user:\n\n${quote(near)}${lines && `\n\nThe lines it points at:\n\n${quote(lines)}`}`;
}

async function places(g, r, at, out) {
  if (!agents.isLocal(r)) return "";
  // a small model took 15 minutes to write a whole file again for a change of two lines
  const small = "\n\nChange a file that's there with edit_file and only the lines that need it. Writing the whole file again takes much longer.";
  const job = r.events.find((e) => e.type === "msg" && e.msg === g.msg)?.text || "";
  const list = (await likely(at.folder, job, out, g.had.map((x) => x.split(":")[0]), rules.shut(at))).map((x) => `${showOf({ name: at.spot }, x.show)}:${x.from}-${x.to}: ${x.head.slice(0, 80)}`);
  return list.length ? `\n\nPlaces in the code that share the most words with the job and its test. The cause is often in one of them, so read those lines first:\n\n${quote(list.join("\n"))}${small}` : small;
}

// agents spent their first steps guessing at a failure the test could show them
async function peek(g) {
  const r = agents.get(g.agentId);
  const at = placeOf(g);
  const { inside, to, read } = spots(at, `${g.id}-first`);
  if (!EARLY || !free(r, g)) return;
  const stop = new AbortController();
  peeks.set(g.agentId, stop);
  const timer = setTimeout(() => stop.abort(), EARLY);
  const from = Date.now();
  const got = await trial(at, g.command, inside, to, stop.signal, () => {}, broker.saw(at, g.command), walled(r, g)).catch(() => null);
  clearTimeout(timer);
  if (got && !stop.signal.aborted) g.took = Date.now() - from;
  r.quick = g.took < FAST;
  if (stop.signal.aborted || !r.running || g.state !== "work" || !["pass", "fail"].includes(got?.state)) return;
  const text = read(got.out);
  const passed = got.state === "pass";
  agents.addEvent(r, { type: "tool", name: "test", label: g.repo ? `${g.repo}: ${g.command}` : g.command, status: passed ? "done" : "failed", note: passed ? "passed" : "failed", early: true, output: text.trim() || "It printed nothing.", end: Date.now() });
  if (!passed) Object.assign(g, { first: same(got.how, text), fails: failing(text) });
  const shown = passed ? "" : quoted(at, text, inside, (g.had = []));
  const near = passed ? "" : await places(g, r, at, shown).catch(() => "");
  if (stop.signal.aborted || !r.running || g.state !== "work") return;
  agents.nudge(g.agentId, passed ? `\`${g.command}\` passes on the folder as it was before you started, so it doesn't check this job yet.` : `\`${g.command}\` failed with ${got.how} on the folder as it was before you started. ${shown}${near}${g.took < FAST ? "\n\nmun runs it again by itself after each change you make and shows you the result, so you don't have to run it." : ""}`);
}

// an agent had the right fix, doubted it, and took it back before anything told it so
agents.onChanged(async (r, signal, edits) => {
  const g = goals[r.data.id];
  if (g?.state !== "work" || !(g.took < FAST)) return "";
  const at = placeOf(g);
  const { inside, to, read } = spots(at, `${g.id}-now`);
  if (!free(r, g)) return "";
  const stop = AbortSignal.any([signal, AbortSignal.timeout(FAST * 2)]);
  const got = await trial(at, g.command, inside, to, stop, () => {}, broker.saw(at, g.command), walled(r, g)).catch(() => null);
  if (stop.aborted || goals[r.data.id] !== g || g.state !== "work" || !["pass", "fail"].includes(got?.state)) return "";
  const text = read(got.out);
  const passed = got.state === "pass";
  agents.addEvent(r, { type: "tool", name: "test", label: g.repo ? `${g.repo}: ${g.command}` : g.command, status: passed ? "done" : "failed", note: passed ? "passed" : "failed", early: true, mid: true, output: text.trim() || "It printed nothing.", end: Date.now() });
  if (passed && !g.first) return "";
  if (passed) {
    const same = !g.copied && copied(at.folder, edits, (g.had || []).map((x) => x.split(":")[0]));
    if (same) g.copied = true;
    return `[test] mun ran \`${g.command}\` with this change and it passes. ${same ? `But your change has "${same}" written into it, and that's a value from the test. The code should work it out, so it's right for other values too. Fix that, or if it really is the same every time, end your turn with your answer.` : "If nothing else is left to do, end your turn now with your answer."}`;
  }
  const print = same(got.how, text);
  const again = print === (g.mid ?? g.last ?? g.first);
  g.mid = print;
  const names = failing(text);
  const was = g.fails || [];
  g.fails = names;
  const list = (l) => l.slice(0, 5).map((x) => `"${x.replaceAll('"', "'")}"`).join(", ") + (l.length > 5 ? ` and ${l.length - 5} more` : "");
  // an agent broke a second test, fixed that one, and took it for the one it was after
  const news = [["Fixed", was.filter((x) => !names.includes(x))], ["Still failing", names.filter((x) => was.includes(x))], ["Your change broke", names.filter((x) => !was.includes(x))]].filter(([, l]) => l.length).map(([what, l]) => ` ${what}: ${list(l)}.`).join("");
  return again ? `[test] mun ran \`${g.command}\` with this change and it still fails the same way.` : `[test] mun ran \`${g.command}\` with this change and it failed with ${got.how}.${was.length ? clean(news) : ""} ${quoted(at, text, inside, (g.had ||= []))}`;
});

const same = (how, text) => `${how}\n${alike(text)}`;

async function check(g) {
  const id = g.agentId;
  const r = agents.get(id);
  const stop = new AbortController();
  halt(g);
  tests.set(id, stop);
  const { signal } = stop;
  const at = placeOf(g);
  const { inside, to, read } = spots(at, g.id);
  const n = g.try + 1;
  const ev = agents.addEvent(r, { type: "tool", name: "test", label: g.repo ? `${g.repo}: ${g.command}` : g.command, status: "running", try: n, most: g.most });
  const set = (state, status, more = {}) => {
    if (signal.aborted) return;
    Object.assign(g, { state, since: 0 }, more);
    ev.status = status;
    agents.updateEvent(r, ev, false);
    save(g);
  };
  const over = (status, note, output) => {
    if (agents.get(id) !== r) return;
    Object.assign(ev, { status, note, output, end: Date.now() });
    agents.updateEvent(r, ev);
    agents.log(r, { kind: "tool", tool: "test", target: g.command, status, output: output || note });
  };
  let got;
  let now;
  let saw = broker.saw(at, g.command);
  const wall = walled(r, g);
  try {
    if (!free(r, g)) {
      const found = changed(g, await scan(at.folder, g.command, g.base));
      if (signal.aborted) return over("stopped", "stopped");
      set("ask", "waiting");
      const req = { kind: "command", target: g.command, test: true, detail: edits(found) };
      const { choice, saw: seen } = await broker.ask(at, req);
      saw = seen;
      agents.log(r, { ...asks.entry(req), n: ev.n, answer: asks.verdict(req, choice, signal.aborted) });
      if (!signal.aborted && choice === "deny") {
        over("denied", "not allowed");
        return finish(g, "You didn't allow the test.");
      }
    }
    set("line", "running");
    got = await trial(at, g.command, inside, to, signal, (since) => set("running", "running", { since }), saw, wall);
    if (!signal.aborted) now = await scan(at.folder, g.command, g.base);
  } catch (err) {
    if (signal.aborted) return over("stopped", "stopped");
    over("failed", "didn't run", clean(err.message));
    return finish(g, `The test couldn't run. ${clean(err.message)}`);
  }
  if (signal.aborted) return over("stopped", "stopped");
  tests.delete(id);
  const text = read(got.out);
  Object.assign(g, { try: n, ...changed(g, now) });
  over(got.state === "pass" ? "done" : "failed", { pass: "passed", fail: "failed", late: "took too long" }[got.state], text.trim() || "It printed nothing.");
  if (got.state === "pass") return checker(r) ? second(Object.assign(g, { ok: true })) : finish(g);
  const print = same(got.how, text);
  const still = print === g.last && now.mark === g.mark;
  g.seen[print] = (g.seen[print] || 0) + 1;
  Object.assign(g, { last: print, mid: undefined, had: undefined, fails: failing(text), mark: now.mark });
  if (n >= g.most) return finish(g, `It still fails after ${many(n, "try", "tries")}.`);
  if (still) return finish(g, "It failed the same way again and no files had changed.");
  if (g.seen[print] >= SAME) return finish(g, `It failed the same way ${SAME} times.`);
  Object.assign(g, { state: "work", since: 0, from: r.seq });
  save(g);
  tell(g, `${testOf(g)} failed on try ${n} of ${g.most}, so ${nameOf(g)} keeps working.`, { quiet: true });
  agents.nudge(id, `\`${g.command}\` ${got.state === "late" ? `didn't finish and was ${got.how}` : `failed with ${got.how}`}. That was try ${n} of ${g.most}. ${g.seen[print] > 1 || print === g.first ? "It's the same failure as before, so your last change didn't fix it. Look for a different cause, or say why the code can't pass it and finish your turn." : "Find the cause and fix it, or say why the code can't pass it. Then finish your turn and mun runs it again."} ${quoted(at, text, inside)}`);
}

// check
const checker = (r) => !r.data.race && (r.check || r.data.check);

function plain(r) {
  const shut = rules.shut(r.data);
  return (f) => !junkIn(relOf(r.data, f.show ?? f.path)) && !shut?.(f.show ?? f.path);
}

function asked(r, from) {
  const mine = r.events.filter((e) => e.type === "msg" && e.dir === "in" && (e.n > from.start || e.msg === from.msg));
  const text = mine.map((e) => (e.from === "user" ? e.text : `${e.from}: ${e.text}`)).join("\n\n");
  if (text.length > 200 || !mine.length) return { job: text };
  // "yes, do that" means nothing to someone who didn't see what came before it
  const old = r.events.filter((e) => e.type === "msg" && e.n < mine[0].n).slice(-2);
  return { job: text, before: old.map((e) => `${e.dir === "out" ? r.data.name : e.from}: ${e.text}`).join("\n\n") };
}

function changes(r, g) {
  const all = undo.rows(r.data.id, g.at, review.NEAR).filter(plain(r));
  if (!g.looked) return all;
  const now = undo.rows(r.data.id, g.looked, review.NEAR).filter(plain(r));
  const open = (f) => g.problems.some((p) => p.file === f.path) && !now.some((x) => x.path === f.path);
  return [...now, ...all.filter(open)];
}

async function look(g) {
  const r = agents.get(g.agentId);
  const { keyId, model, rounds } = checker(r);
  const key = store.getKey(keyId);
  const files = changes(r, g);
  if (!files.length) return finish(g);
  const stop = new AbortController();
  halt(g);
  tests.set(g.agentId, stop);
  const { signal } = stop;
  const ev = agents.addEvent(r, { type: "tool", name: "check", label: model, status: "running", try: g.round + 1, most: rounds });
  Object.assign(g, { state: "check", since: Date.now(), checker: model, rounds });
  save(g);
  const over = (status, note, output = "") => {
    if (agents.get(g.agentId) !== r) return;
    Object.assign(ev, { status, note, output, end: Date.now() });
    agents.updateEvent(r, ev);
    agents.log(r, { kind: "tool", tool: "check", target: model, status, output: output || note });
  };
  const fail = (why) => {
    over("failed", "didn't check", why);
    finish(g, `Nobody checked it. ${why}`);
  };
  if (!key) return fail("The key for the check was removed. Pick another one for this agent.");
  if (held(key, model)) return fail(`${key.label} is waiting for its limit to reset.`);
  let land;
  let got;
  let parts;
  let left;
  try {
    const api = provider(key);
    const room = await api.room?.(model).catch(() => 0);
    ({ parts, left } = review.fit(files, room ? room * 2 : undefined));
    if (!parts.length && left.length) return fail(`The change is too long or isn't text: ${listed(left.map((path) => ({ path })))}.`);
    if (!parts.length) return over("done", "nothing to read"), finish(g);
    const ask = review.compose({ ...asked(r, g), end: r.events.findLast((e) => e.type === "msg" && e.dir === "out" && e.n > g.start)?.text, parts, left, past: g.looked && g.problems });
    const sent = { system: ask.system.length, chat: ask.text.length };
    land = await turn(r, key, [model], sent);
    if (signal.aborted) return over("stopped", "stopped");
    if (!land) return fail(broke(r) || "The budget is used up.");
    const res = await review.call(api, { model, ...ask, think: ["ollama", "lmstudio"].includes(key.provider) ? "off" : "medium", signal });
    count(key, model, res.usage, r, null, "check", sent, res.text.length);
    got = review.read(res.text, parts);
  } catch (err) {
    if (signal.aborted) return over("stopped", "stopped");
    const why = explain(err, key, model);
    if (why.until) pause(key, model, why.until);
    return fail(clean(`${why.line} ${why.fix}`.trim()));
  } finally {
    land?.();
  }
  if (signal.aborted) return over("stopped", "stopped");
  tests.delete(g.agentId);
  if (!got) return fail(`${model} didn't answer in a way mun can read.`);
  const before = g.problems;
  got = got.map((p) => ({ ...before.find((x) => x.file === p.file && x.line === p.line), ...p }));
  Object.assign(g, { round: g.round + 1, problems: got, looked: Date.now(), left });
  over(got.length ? "failed" : "done", got.length ? many(got.length, "problem") : "no problems", got.map((p) => `${p.file}:${p.at}\n  ${p.line}\n  ${p.why}`).join("\n\n"));
  if (!got.length) return finish(g);
  if (g.round >= rounds) return finish(g, `${model} still sees ${many(got.length, "problem")} after ${many(g.round, "round")}.`);
  Object.assign(g, { state: "work", since: 0, from: r.seq, ok: false });
  save(g);
  tell(g, `${model} found ${many(got.length, "problem")}, so ${nameOf(g)} keeps working.`, { quiet: true });
  agents.nudge(g.agentId, review.back(got, model), "check");
}

const second = (g) => look(g).catch((err) => finish(g, `Nobody checked it. ${clean(err.message)}`));

function next(g) {
  if (g.command) return check(g).catch((err) => hold(g, clean(err.message)));
  g.ok = true;
  return checker(agents.get(g.agentId)) ? second(g) : finish(g, "The check was turned off.");
}

// a job with no test still gets its check when files changed
function done(r, from) {
  if (r.events.at(-1)?.text?.startsWith("Paused after")) return;
  since.delete(r.data.id);
  const mine = plain(r);
  const test = (f) => !review.made.test(f.show) && mine(f);
  if (!undo.list(r.data.id).some((c) => c.at >= from.at && !c.undone && c.files.some(test))) return;
  const usual = hint(r.data.id);
  const g = begin(r, { command: "", most: 0 });
  Object.assign(g, { usual, ...from, from: from.start, state: "check", rounds: checker(r).rounds, checker: checker(r).model });
  save(g);
  setImmediate(() => goals[r.data.id] === g && g.state === "check" && next(g));
}

function watch(r) {
  if (since.has(r.data.id)) return;
  const ids = r.inbox.map((m) => m.id);
  const first = r.events.find((e) => ids.includes(e.msg)) || r.events.findLast((e) => e.type === "msg" && e.dir === "in");
  if (first) since.set(r.data.id, { start: first.n - 1, at: first.at, msg: "" });
}

// end
const tell = (g, text, more) => agents.warn(agents.get(g.agentId).data.project || "main", text, more);

const listed = (l) => `${l.slice(0, 3).map((f) => named(f.path)).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;

const split = (list = []) => [list.filter((f) => f.how !== "add"), list.filter((f) => f.how === "add")];

export function edits({ files, packs }) {
  const [old, fresh] = split(files);
  const [bent, more] = split(packs);
  return [
    old.length && `It changed the tests, so check them: ${listed(old)}.`,
    bent.length && `It changed installed packages, so install them again before you trust a pass: ${listed(bent)}.`,
    fresh.length && `It added tests: ${listed(fresh)}.`,
    more.length && `It added packages: ${listed(more)}.`,
  ].filter(Boolean).join(" ");
}

function finish(g, why = "") {
  const r = agents.get(g.agentId);
  const name = r.data.name;
  const passed = !why;
  const clear = g.checker && g.round && !g.problems.length && `${g.checker} ${g.round > 1 ? "found no more problems" : "found no problems"}.${g.left?.length ? ` It didn't get to read ${listed(g.left.map((path) => ({ path })))}.` : ""}`;
  const line = [g.command && (passed || g.ok ? `${testOf(g)} passed on try ${g.try} of ${g.most}.` : `${testOf(g)} hasn't passed.`), why || clear].filter(Boolean).join(" ");
  const extra = edits(g);
  Object.assign(g, { state: passed ? "pass" : "stop", why, since: 0, end: Date.now() });
  waiting().forEach(soon);
  if (!line) return save(g);
  g.n = agents.addEvent(r, { type: "goal", passed, text: line, files: g.files, packs: g.packs, ...(!passed && g.problems.length && { problems: g.problems }) }).n;
  agents.log(r, { kind: "note", text: `${line}${extra ? ` ${extra}` : ""}` });
  save(g);
  tell(g, `${name}: ${line}${extra ? ` ${extra}` : ""}`, { passed, quiet: passed || why === MINE });
}

function hold(g, why) {
  Object.assign(g, { state: "hold", why, since: 0 });
  save(g);
}

export function shelve(id, why) {
  const g = goals[id];
  if (!isOn(g) || g.state === "hold") return;
  halt(g);
  hold(g, why);
}

// follow
const busy = (r) => r.running || (agents.due(r) && !["error", "budget"].includes(r.status)) || goals[r.data.id]?.state === "check";

function helpers(g) {
  const r = agents.get(g.agentId);
  const asked = new Set(r.events.filter((e) => e.n > g.from && e.type === "msg" && e.dir === "out").map((e) => e.to));
  return agents.crew(r).filter((x) => x !== r && busy(x) && (asked.has(x.data.name) || asked.has("everyone")));
}

function settle(g) {
  const r = agents.get(g.agentId);
  if (r.running || agents.due(r)) return;
  const plan = r.events.findLast((e) => e.type === "tool" && e.name === "show_plan" && e.n > g.from);
  if (plan?.note === "not yet") return hold(g, `${r.data.name} is waiting for your OK on its plan.`);
  if (g.problems.length) hear(g, r);
  if (!helpers(g).length) return next(g);
  g.state = "wait";
  save(g);
}

function hear(g, r) {
  const said = r.events.filter((e) => e.n > g.from && (e.type === "text" || (e.type === "msg" && e.dir === "out"))).map((e) => e.text).join("\n");
  const got = answers(said, g.problems.length);
  g.problems = g.problems.map((p, i) => ({ ...p, ...got.get(i + 1) }));
}

const waiting = () => Object.values(goals).filter((g) => g.state === "wait");
const soon = (g) => setImmediate(() => goals[g.agentId] === g && ["work", "wait"].includes(g.state) && settle(g));

bus.on("out", (p) => {
  if (p.op === "removed" && goals[p.agentId]) {
    halt(goals[p.agentId]);
    delete goals[p.agentId];
    save();
  }
  if (p.op === "removed") waiting().forEach(soon);
  if (p.op === "stopped" || p.op === "removed" || p.op === "cleared") since.delete(p.agentId);
  if (p.op === "stopped" && isOn(goals[p.agentId])) {
    halt(goals[p.agentId]);
    finish(goals[p.agentId], MINE);
  }
  if (p.op !== "agent" || p.agent.race) return;
  const { id, status } = p.agent;
  if (["idle", "error", "budget"].includes(status)) waiting().filter((g) => g.agentId !== id).forEach(soon);
  const g = goals[id];
  const r = agents.get(id);
  if (!isOn(g) && r && checker(r) && !arguing(id)) {
    if (status === "working") watch(r);
    if (status === "idle" && since.has(id) && !p.agent.cut && !r.inbox.length) done(r, since.get(id));
  }
  if (!isOn(g)) return;
  if (["working", "limit"].includes(status) && g.state !== "work") {
    halt(g);
    Object.assign(g, { state: "work", why: "", since: 0 });
    return save(g);
  }
  if (g.state !== "work") return;
  if (status === "idle") soon(g);
  if (status === "budget") {
    hold(g, `${p.agent.name} is out of budget.`);
    tell(g, `${p.agent.name} is out of budget, and ${g.command ? testOf(g) : "the check"} hasn't passed yet.`);
  }
  if (status === "error") hold(g, `${p.agent.name} hit an error.`);
});

export function boot() {
  if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) clear(path.join(root, d));
  for (const [id, g] of Object.entries(goals)) {
    const r = agents.get(id);
    if (!store.getAgentData(id)) delete goals[id];
    else if (r && isOn(g) && g.state !== "hold" && !["paused", "limit", "budget"].includes(r.status)) Object.assign(g, { state: "hold", why: "mun closed before it was done.", since: 0 });
    if (r) r.tested = isOn(g);
  }
  store.save("goals.json", goals);
}
