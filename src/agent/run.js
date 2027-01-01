import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import * as broker from "../broker.js";
import { roots, inRepo } from "../roots.js";
import * as asks from "../asks.js";
import { send, clean } from "../bus.js";
import { hasLong, pack, runTool, stay, tools, trees, written } from "../tools.js";
import * as rules from "../rules.js";
import { provider } from "../providers/index.js";
import { textCalls } from "../providers/ollama.js";
import { called } from "../picks.js";
import * as good from "../good.js";
import { mend } from "../providers/mend.js";
import * as plugins from "../plugins.js";
import { pulling } from "../pull.js";
import { explain, disk } from "../errors.js";
import { free } from "../prices.js";
import { adopt } from "../switch.js";
import { once } from "../providers/most.js";
import { refused, oopsModel } from "../log.js";
import { words } from "../hide.js";
import { madeUp, untold } from "../output.js";
import * as slips from "../slips.js";
import * as aid from "../small.js";
import { safe, keep, past } from "./disk.js";
import { setStatus, goOn, addEvent, payer, saveHistory, isLocal, updateEvent, log, pid, members, due, gone, runners, saveInbox, onWake, setNow, afterChange } from "./runners.js";
import { why as plainly } from "../../web/why.js";
import { over, block, blank, sizes, helper, count, bill, turn } from "./spend.js";
import { AGAIN, held, hold } from "./limits.js";
import * as left from "../left.js";
import { nearby } from "./guide.js";
import { skillTool } from "./skills.js";
import { trail, take, deliver } from "./inbox.js";
import { warn } from "./router.js";
import { who, post, unsaid } from "./chat.js";
import { memoryTool } from "./memory.js";
import { systemPrompt, toolsFor } from "./prompt.js";
import { cold, shorten, pays, tidy, small, bulk, lighten, MOST_AT_ONCE, trim, prune, mine } from "./trim.js";
import { compact, LONG, KEEP } from "./compact.js";
import { halt } from "./pause.js";
import { sound, squeeze, unpicture } from "./mend.js";
import { rest, leaving } from "./cut.js";
import { wipe, stop } from "./edit.js";
import { rebuild, saves, snap } from "./branch.js";
import * as setup from "./setup.js";
import * as boss from "./boss.js";
import { pace, lighter, fitter } from "./pace.js";
import * as env from "../env.js";
import { sleepless } from "../wake.js";
import { theirs } from "../../web/asks.js";
import { stopped, because, denied, ruleTool, looks, first, mcpTool, helperTool, planTool, taskTool, quietly } from "./tools.js";

// nothing these answer changes what an agent does after its message went out
// a task alone isn't enough, an agent that said it sent an outline was cut off before it did
const gives = (r, { name, input }) => name === "add_task" && ![null, "user", r.data.name].includes(who(input?.to, pid(r)));
const closing = (r, calls) => {
  const at = calls.findLastIndex((c) => c.name === "send_message");
  return calls.every((c, i) => ["send_message", "offer_rule", "remember", "forget"].includes(c.name) || gives(r, c) || (c.name === "update_task" && c.input?.status === "done") || (i < at && ["write_file", "edit_file", "delete_file"].includes(c.name)));
};

const known = new WeakMap();
const plain = (m) => [m.content, ...(Array.isArray(m.content) ? m.content.map((b) => b.text) : [])].filter((t) => typeof t === "string").join("\n");
const own = new Set(tools.map((t) => t.name));
const alike = (a, b) => a.name === b.name && Object.keys({ ...a.input, ...b.input }).every((k) => k === "reason" || JSON.stringify(a.input[k]) === JSON.stringify(b.input[k]));

function inside(text, names) {
  const all = { has: (n) => own.has(n) || names.has(n) };
  const calls = [...(textCalls(text, all)?.calls || []), ...(text.includes("<tool_call>") ? mend(text.slice(text.indexOf("<tool_call>")), tools) : [])];
  return { calls, any: calls.length > 0 || [...text.matchAll(/["']name["']\s*:\s*["']([\w-]+)["']/g)].some((x) => all.has(x[1])) };
}

// ollama turns the ways qwen coder, glm and gpt-oss write a call into a real one, so mun looks for its words instead
const changing = new Set(["run_command", "write_file", "delete_file", "move_file"]);
function spelled(text, { name, input }) {
  if (!changing.has(name) || !text.includes(name)) return false;
  const said = Object.entries(input).flatMap(([k, v]) => (k !== "reason" && typeof v === "string" && v.trim() ? [v.trim()] : []));
  return said.length > 0 && said.every((v) => text.includes(v) || text.includes(JSON.stringify(v).slice(1, -1)));
}

const copied = (history, names, call) => history.some((m) => {
  if (m.role === "assistant") return false;
  if (!known.has(m)) known.set(m, inside(plain(m), names));
  const k = known.get(m);
  const mine = { ...call, input: call.input || {} };
  return call.text ? k.any || spelled(plain(m), mine) : k.calls.some((c) => alike(c, mine)) || spelled(plain(m), mine);
});

const MAX_STEPS = 40;
const LIVE = 6000;
const MAX_WAITS = 3;
const MAX_SAME = 5;
const OFFLINE = Number(process.env.MUN_OFFLINE_SECONDS || 60) * 1000;
const NIGHT = Number(process.env.MUN_OFFLINE_HOURS || 12) * 36e5;

function blindNote(r) {
  const say = (kind, text) => {
    r.blindTo ||= new Set();
    const id = `${kind} ${r.data.model}`;
    if (r.blindTo.has(id)) return;
    r.blindTo.add(id);
    if (!r.events.some((e) => e.type === "note" && e.text === text)) addEvent(r, { type: "note", text });
  };
  const last = r.events.findLast((e) => e.type === "msg" && e.dir === "in");
  if (last?.from === "user" && last.files?.some((f) => f.image)) say("picture", `${r.data.model} can't see pictures, so ${r.data.name} doesn't know what's in yours. Say it in words, or pick a model that reads images.`);
  if (r.events.at(-1)?.name === "computer") say("screen", `${r.data.model} can't see pictures. On its screen ${r.data.name} only gets the names of the windows and the terminal's text, so it can't click things or read Firefox. For that, pick a model that reads images.`);
}

// a new message or key ends the wait early
function nap(r, ms, signal) {
  return new Promise((done) => {
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", over);
      r.nudge = null;
      done();
    };
    const timer = setTimeout(over, ms);
    signal.addEventListener("abort", over);
    r.nudge = over;
  });
}

const CLOSED = "mun closed before this finished.";

async function wake(r) {
  if (r.running) return r.nudge?.();
  if (r.leaving || r.hushed) return;
  if (r.paused) return setStatus(r, "paused");
  r.cut = false;
  const key = store.getKey(r.data.keyId);
  if (!key) {
    addEvent(r, { type: "error", text: "This agent's API key was removed. Pick another key for it." });
    return setStatus(r, "error");
  }
  r.until = held(key, r.data.model);
  if (r.until) return setStatus(r, "limit");
  const why = over(payer(r));
  if (why) return block(r, why);
  let api;
  try {
    api = provider(key);
  } catch (err) {
    addEvent(r, { type: "error", text: err.message });
    return setStatus(r, "error");
  }
  // who it answers was only in memory so after a crash its plain reply went nowhere
  const asked = r.again && r.owe === undefined && r.events.findLast((e) => e.type === "msg" && e.dir === "in");
  if (asked) Object.assign(r, { owe: { to: asked.from, up: [] }, asker: asked.from, back: asked.from, room: asked.to === "everyone" });
  if (adopt(r, api)) safe(() => saveHistory(r));
  r.run = { ...blank(), at: Date.now(), model: r.data.model, steps: 0 };
  r.spend.runs.push(r.run);
  if (r.spend.runs.length > 50) r.spend.runs.splice(0, r.spend.runs.length - 50);
  r.running = true;
  left.fresh(key);
  r.fail = null;
  const near = isLocal(r) && (!key.url || /\/\/(localhost|127\.|\[::1\])/.test(key.url));
  const doing = (kind, more) => setNow(r, api.loops ? "app" : kind, api.loops ? { at: r.run.at } : more);
  doing("start");
  r.long = isLocal(r) && roots(r.data).some((x) => hasLong(x.folder));
  store.put(path.join(r.dir, "working"), "");
  if (!r.again) r.room = false;
  const feed = r.events;
  r.abort = new AbortController();
  const signal = r.abort.signal;
  const shut = () => signal.aborted && leaving();
  const wait = async () => {
    await stay();
    await halt(r);
    if (signal.aborted) throw new Error("Stopped.");
  };
  let open = null;
  let said = null;
  let out = 0;
  let heard = null;
  let waiting = [];
  let results = [];

  const on = (kind, text) => {
    if (kind === "line") {
      r.line = text;
      if (r.now) doing(text ? "line" : "model", { model: r.now.model, near });
      return setStatus(r, r.status);
    }
    if (kind === "cold") return doing("model", { model: r.now?.model, near, cold: true });
    if (r.now?.kind === "model") doing("answer", { model: r.now.model });
    heard = (heard || 0) + (text?.length || 0);
    if (kind === "break" || (open && open.type !== kind)) {
      if (open) {
        open.end = Date.now();
        updateEvent(r, open);
      }
      open = null;
      if (kind === "break") return;
    }
    // a reply that starts with two line breaks left an empty row with its own Copy button
    if (!text || (!open && !text.trim())) return;
    if (kind !== "thinking") out += text.length;
    if (!open) open = addEvent(r, { type: kind, text: "" }, true);
    if (kind === "text") said = open;
    open.text += text;
    send({ op: "delta", agentId: r.data.id, n: open.n, text, at: open.text.length - text.length });
  };

  if (isLocal(r)) r.help ||= aid.kit();
  const help = isLocal(r) && !api.loops && !r.data.boss ? r.help : null;
  // one that only chats has no tool to call, and its answer got lost when mun asked for one
  const lacks = (text, sent) => (help && !good.talks(r.data) && r.owe?.to === "user" && !r.debating ? aid.more(help, text, { sent, plan: r.data.plan, race: r.data.race, read: (f) => (rules.shut(r.data)?.(f) ? "" : written(r.data, f)), wrong: (full) => slips.wrong(r.data, full), there: (f) => trees(r.data).some((x) => x === f || x.endsWith(`/${f}`)), files: () => trees(r.data) }) : "");

  const ctx = {
    signal,
    help,
    local: isLocal(r) && !r.long,
    get shut() {
      return rules.shut(r.data);
    },
    get sees() {
      return r.sees;
    },
    stops: (command) => !!rules.hit(r.data, { name: "run_command", input: { command } }),
    ask: async (req) => {
      if (req.kind === "path" && !req.git && r.data.off?.some((d) => store.under(d, req.target))) throw new Error("That folder is off limits for this job. Your own folder already has a copy of every file, so work there.");
      const entry = asks.entry(req);
      const { reads, ...rest } = req;
      req = rest;
      const rule = ctx.rule;
      ctx.rule = "";
      ctx.edited = undefined;
      ctx.saw = false;
      ctx.held = false;
      if (rule) req = { ...req, rule };
      else if (r.data.full && !theirs(req)) {
        log(r, { ...entry, answer: "allowed, full access" });
        return "allow";
      }
      const at = req.repo ? inRepo(r.data, req.repo) : r.data;
      if (!rule && broker.allowed(at, req.kind, req.target, req.act)) {
        ctx.saw = req.kind === "command" && broker.saw(at, req.target, req.act);
        log(r, { ...entry, answer: "allowed always" });
        return "allow";
      }
      const held = !rule && !reads && req.kind === "command" && !req.act && broker.held(req.repo ? inRepo(r.data, req.repo) : r.data, req.target);
      if (held) {
        ctx.held = true;
        log(r, { ...entry, answer: held === "kind" ? "allowed always" : "allowed, the wall holds it" });
        return "allow";
      }
      if (!rule && reads) {
        log(r, { ...entry, answer: "allowed, it only reads" });
        return "allow";
      }
      const tool = ctx.tool;
      if (tool) {
        tool.status = "waiting";
        tool.ask = req.kind;
        updateEvent(r, tool, false);
      }
      setStatus(r, "waiting");
      const n = tool?.n || r.seq + 1;
      const { choice, why, command, saw } = await broker.ask(r.data, req);
      ctx.why = why;
      ctx.saw = saw;
      ctx.edited = command;
      const res = choice === "deny" ? "deny" : "allow";
      log(r, { ...entry, ...(command && { target: command, was: req.target }), n, answer: asks.verdict(req, choice, signal.aborted), ...(why && { why }) });
      if (tool) {
        tool.status = res === "allow" ? "running" : "denied";
        tool.why = why;
        if (command) Object.assign(tool, { label: req.repo ? `${req.repo}: ${command}` : command, was: req.target });
        updateEvent(r, tool, false);
      }
      goOn(r);
      return res;
    },
    show: (text) => {
      const { tool } = ctx;
      if (tool?.status !== "running") return;
      tool.output = clean(env.hide(text)).slice(-LIVE);
      send({ op: "output", agentId: r.data.id, n: tool.n, text: tool.output });
    },
    stuck: (on) => (on ? setStatus(r, "waiting") : goOn(r)),
    message: (name, text, list) => {
      let to = String(name ?? "").trim() || r.back;
      if (typeof (text ?? "") === "object") throw new Error("send_message needs 'text' as text.");
      if (!String(text ?? "").trim()) throw new Error("send_message needs some text.");
      if (!who(to, pid(r))) throw new Error(`No one is called '${to}'. Use 'user', 'everyone' or one of: ${members(pid(r)).map((x) => x.data.name).join(", ")}.`);
      if (who(to, pid(r)) === r.data.name) throw new Error(`You can't send a message to yourself. Use 'user', 'everyone' or another agent${members(pid(r)).length > 1 ? `: ${members(pid(r)).filter((x) => x !== r).map((x) => x.data.name).join(", ")}` : ""}.`);
      if (r.ask && who(to, pid(r)) === "everyone") to = "user";
      const re = r.ask && who(to, pid(r)) === "user" ? r.ask : undefined;
      let files;
      try {
        files = pack(r.data, list);
      } catch (err) {
        // an agent read this as a lost attachment and told the user its message had gone out
        throw new Error(`${err.message} Your message wasn't sent. Fix files or leave it out, then send it again.`);
      }
      post({ from: r.data.name, to, text, hop: r.hop + 1, room: r.room && who(to, pid(r)) === "user", project: pid(r), re, files, trail: trail(r, who(to, pid(r))) });
      return { text: files.length ? `Sent with ${files.map((f) => f.name).join(", ")}.` : "Sent.", files };
    },
  };

  const hush = () => {
    for (const x of results) x.output = env.hide(x.output);
  };

  setStatus(r, "working");
  let capped = null;
  let moved = false;
  let drops = 0;
  let away = 0;
  let squeezed = 0;
  try {
    if (setup.settingUp(r.data.id)) {
      await setup.wait(r, signal);
      await wait();
    }
    await rebuild(r);
    const news = setup.news(r);
    if (news) api.addUser(r.history, news);
    if (r.first) await Promise.race([r.first, new Promise((go) => signal.addEventListener("abort", go, { once: true }))]);
    r.first = null;
    run: while ((r.again || due(r)) && !signal.aborted) {
      if (due(r)) {
        boss.forget(r);
        if (cold(r, key)) r.memo = null;
        if (key.provider === "ollama") shorten(r.history, r.marks.at(-1)?.at || 0);
        else if (cold(r, key) || pays(r.history, key, r.data.model)) shorten(r.history, r.history.length);
        // without this a chat model took up the coding job mun had kept from it at your next hello
        if (r.held) api.addReply?.(r.history, "mun didn't give me that job, because I get that kind wrong too often.", []);
        r.held = false;
        await take(r, api, signal);
        saveHistory(r);
        if (help) aid.begin(help, r.asked);
      }
      r.again = false;
      const work = r.events.findLast((e) => e.type === "msg" && e.dir !== "out");
      r.work = good.goesOn(r.data.model, r.work, good.jobOf(r, work?.text));
      if (!r.tested) good.check(key, r.data.model, r.work);
      const got = key.provider === "ollama" && pulling(key.id, r.data.model);
      if (got) {
        addEvent(r, { type: "note", text: `${r.data.name} starts when ${called(r.data.model)} is downloaded.` });
        await Promise.race([got, new Promise((ok, no) => signal.addEventListener("abort", () => no(new Error("Stopped.")), { once: true }))]);
      }
      let told = false;
      let since = false;
      let failed = false;
      let nudged = false;
      let blank = false;
      let broken = 0;
      let longer = 0;
      let start = "";
      let misses = 0;
      let same = 0;
      let before = "";
      let warm = false;
      let force = false;
      let last = false;
      let i = 0;
      for (; i < MAX_STEPS; i++) {
        await wait();
        moved = r.data.keyId !== key.id;
        if (moved) {
          r.again = true;
          saveHistory(r);
          break run;
        }
        capped = over(payer(r));
        if (capped) {
          r.again = true;
          saveHistory(r);
          break run;
        }
        said = null;
        out = 0;
        r.sees = await api.sees?.(r.data.model).catch(() => undefined);
        if (r.sees === false) blindNote(r);
        if (i > 0 && !api.loops) tidy(r.history, key.provider === "ollama" || ((await api.room?.(r.data.model)) || Infinity) < 60000 ? small : bulk);
        if (!api.loops) lighten(r.history);
        if (boss.mayCut(r)) await compact(r, api, key, LONG, KEEP, signal).catch(() => false);
        await plugins.settle(r.data);
        sound(r.history);
        const sent = { system: systemPrompt(r).length, tools: JSON.stringify(toolsFor(r)).length, ...sizes(r.history) };
        let easy = !!helper(r, key) && i > 0 && !failed && !held(key, r.data.cheap);
        const ask = async (cheap) => {
          heard = null;
          const model = cheap ? r.data.cheap : r.data.model;
          const main = cheap && r.data.model;
          doing("model", { model, near });
          try {
            const step = (signal, on) => api.step({ agent: r.data, model, system: sound(systemPrompt(r)), history: r.history, tools: last ? toolsFor(r).filter((t) => t.name === "send_message") : toolsFor(r), signal, on, warm, force, long: !!r.tested, firm: help?.turn.told.size > 1, think: cheap && r.data.think !== "off" ? "low" : good.level(r.data, r.work), cacheKey: cheap ? `${r.data.id}-cheap` : r.data.id });
            const res = await (isLocal(r) || api.loops ? step(signal, on) : sleepless(signal, (signal, beat) => step(signal, (...a) => (beat(), on(...a)))));
            on("break");
            count(key, model, res.usage, r, main, "step", sent, out + JSON.stringify(res.calls || []).length);
            return res;
          } catch (err) {
            if (heard !== null && !free(bill(key))) count(key, model, null, r, main, "step", sent, heard);
            throw err;
          }
        };
        const end = await turn(r, key, easy ? [r.data.cheap, r.data.model] : [r.data.model], sent, wait);
        if (!end) {
          await wait();
          r.again = true;
          continue run;
        }
        let res;
        let lost = false;
        let big = null;
        try {
          res = await ask(easy);
        } catch (err) {
          const why = explain(err, key, r.data.model);
          // Claude Code and Codex run tools before their answer is over so asking them again could run one twice
          if (away && !why.away) drops = away = 0;
          big = !api.loops && !easy && !signal.aborted && squeezed < 3 && why.line.startsWith("This chat is too long for") && err;
          const night = why.away && Date.now() - (away || Date.now()) < NIGHT;
          lost = why.lost && !signal.aborted && !api.loops && (drops < AGAIN.length || night) && why;
          if (!big && !lost && (!easy || why.lost || signal.aborted)) throw err;
          if (!big && !lost) {
            on("break");
            // a limit ends, and without the cheap model every step after it cost the full price
            if (why.until) hold(key, r.data.cheap, why.until);
            else r.cheapOff = r.data.cheap;
            addEvent(r, { type: "note", text: why.until ? `The cheap model ${r.data.cheap} hit its limit, so ${r.data.name} uses ${r.data.model} until it resets.` : `The cheap model ${r.data.cheap} failed, so ${r.data.name} uses ${r.data.model} for every step until you change it. ${clean(explain(err, key, r.data.cheap).line)}` });
            easy = false;
            res = await ask(false);
          }
        } finally {
          end();
        }
        if (big) {
          on("break");
          squeezed++;
          if (!(await squeeze(r, api, key, signal))) throw big;
          i--;
          continue;
        }
        if (lost) {
          if (open) open.cut = true;
          on("break");
          const what = lost.away || lost.busy ? lost.line : "The connection dropped.";
          const secs = AGAIN[drops++];
          if (secs) {
            addEvent(r, { type: "note", text: `${what} Trying again in ${secs} seconds, ${drops} of ${AGAIN.length}.` });
            log(r, { kind: "note", text: `${what} mun tried again (${drops} of ${AGAIN.length}).` });
          } else if (!away) {
            away = Date.now();
            addEvent(r, { type: "note", text: `${what} mun tries again every minute until it's back.` });
            log(r, { kind: "note", text: `${what} mun tries again every minute.` });
          }
          doing("nap", { until: Date.now() + (secs ? secs * 1000 : OFFLINE) });
          await nap(r, secs ? secs * 1000 : OFFLINE, signal);
          if (due(r)) {
            await take(r, api, signal);
            told = false;
          }
          saveHistory(r);
          i--;
          continue;
        }
        drops = away = squeezed = 0;
        r.waits = 0;
        if (key.provider === "ollama") await pace(r, key, res.took);
        if (res.notools && r.warned !== r.data.model) {
          r.warned = r.data.model;
          addEvent(r, { type: "note", text: `${r.data.model} can't use tools, so it can only chat. Its replies go to whoever wrote to it. Pick a model with tool support to let it work with files and commands.` });
        }
        if (res.reply) {
          ctx.message(r.back, res.reply);
          addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(r.back, pid(r)), text: res.reply });
          log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(r.back, pid(r)), text: res.reply });
          r.last = `message to ${who(r.back, pid(r)) === "user" ? "you" : who(r.back, pid(r))}`;
        }
        const clear = help && said && aid.saying(untold(said.text));
        if (clear && clear !== said.text) {
          said.text = clear;
          updateEvent(r, said);
        }
        const fake = said ? madeUp(said.text) : -1;
        if (fake >= 0) {
          said.text = said.text.slice(0, fake).trimEnd();
          updateEvent(r, said);
          addEvent(r, { type: "note", text: "mun cut the end of this reply, because it had a line that looks like a message or test result from mun." });
        }
        if (res.loop && said) {
          said.text = once(said.text).trimEnd();
          updateEvent(r, said);
          addEvent(r, { type: "note", text: `${r.data.name} kept repeating itself, so mun cut its reply there.` });
        }
        if (help && aid.echo(help, said?.text)) said = null;
        // a small model's cut off thoughts went out as its answer and ended the job
        if (!res.calls.length && res.stop === "length" && said?.text.trim() && !told && !res.reply && !r.debating && longer < 2) {
          longer++;
          start += said.text;
          api.addUser(r.history, "[mun] Your reply hit the length limit and was cut off. Go on from where it stopped. If the job isn't done, make the next tool call now and keep the words short.");
          continue;
        }
        // its words before a broken call went out as the answer, and a second broken one ended the job
        if (res.lost && !res.stuck && !res.calls.length && !told && broken < 3) {
          broken++;
          api.addUser(r.history, res.stop === "length" ? "[mun] Your tool call hit the length limit before it was complete, so nothing happened. Send it again with less text, and add the rest with more calls." : res.lost === "tags" ? "[mun] Your tool call was broken, so nothing happened. Send it again and close each tag in the order you opened them." : "[mun] Your tool call was broken, so nothing happened. Send it again as valid JSON, with line breaks written as \\n and quotes as \\\".");
          continue;
        }
        if (res.talk && !res.calls.length && broken < 3) {
          broken++;
          api.addUser(r.history, "[mun] You wrote a lot and did nothing yet, so mun stopped you there. Don't work it all out in words. Make the smallest change that could fix it now, and mun runs the test and shows you what it did.");
          force = "act";
          continue;
        }
        if (!res.calls.length) {
          const todo = said?.text.trim() && !told && !res.reply && !last && lacks(start + said.text);
          if (todo) {
            api.addUser(r.history, env.hide(todo));
            start = "";
            force = help.act ? "act" : "any";
            continue;
          }
          if (since && r.owe?.to === "user") told = false;
          const to = r.owe && (!r.owe.small || r.worked) && who(r.owe.to, pid(r));
          if (said?.text.trim() && !told && !res.reply && to) {
            const text = (start + said.text).trim();
            ctx.message(to, text);
            Object.assign(said, { type: "msg", dir: "out", from: r.data.name, to, text });
            updateEvent(r, said);
            log(r, { kind: "msg", dir: "out", from: r.data.name, to, text });
            r.last = `message to ${to === "user" ? "you" : to}`;
          } else if (failed && !told && !res.reply && !nudged) {
            nudged = true;
            api.addUser(r.history, "[mun] Your last tool call failed and nothing was sent. Fix it and try once more.");
            continue;
          } else if (!said?.text.trim() && !told && !res.reply && !r.debating) {
            if (!blank && !nudged) {
              blank = true;
              api.addUser(r.history, res.stuck ? "[mun] Your last turn repeated itself without an end, so mun stopped it and nothing happened. Make one short tool call, or answer in a few lines." : "[mun] You ended your turn with no reply and no tool call. Answer now with send_message, or use a tool.");
              continue;
            }
            const why = res.full ? " Its thinking filled the whole context window." : "";
            addEvent(r, { type: "note", text: `${r.data.name} finished without a reply.${why}` });
            log(r, { kind: "error", text: `${r.data.name} finished without a reply.${why}` });
          }
          break;
        }
        start = "";
        force = false;
        blank = false;
        broken = 0;
        waiting = res.calls;
        results = [];
        const shots = [];
        const edits = [];
        const loaded = [];
        const offered = new Set(toolsFor(r).map((t) => t.name));
        for (const call of res.calls) {
          await wait();
          if (fake >= 0) {
            const text = "This call didn't run. You wrote a [chat], [test] or [mun] line yourself, but nobody sent it and no test ran, so don't act on it. If the job is done, end your turn with your answer.";
            addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "failed", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
            continue;
          }
          // before the rules look at it, so a file they shut stays shut
          if (help) {
            aid.home(help, call);
            aid.rooted(call, (p) => fs.existsSync(p) || roots(r.data).length > 1, (p) => fs.existsSync(path.join(r.data.folder, p)));
          }
          const rule = rules.hit(r.data, call);
          if (rule?.how === "never") {
            results.push(stopped(r, call, rule));
            if (help) aid.saw(help, call, {}, true);
            continue;
          }
          ctx.rule = "";
          if ((call.text && call.quoted) || ((call.text || isLocal(r)) && copied(r.history, offered, call))) {
            ctx.tool = null;
            if ((await ctx.ask({ kind: "text", target: call.name, detail: JSON.stringify(call.input) })) !== "allow") {
              const no = `The user denied ${call.name}.`;
              const text = because(no, ctx.why);
              addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || call.input?.to || "", status: "denied", output: text, why: ctx.why });
              log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: text });
              results.push({ id: call.id, name: call.name, output: denied(no, ctx.why), isError: true });
              if (help) aid.saw(help, call, {}, true);
              continue;
            }
          }
          if (call.name === "send_message") {
            if (help && typeof call.input?.text === "string") call.input.text = aid.unfold(call.input.text);
            try {
              const to = String(call.input?.to ?? "").trim() || r.back;
              const todo = who(to, pid(r)) === "user" && String(call.input?.text ?? "").trim() && !last && lacks(call.input.text, true);
              if (todo) {
                results.push({ id: call.id, name: call.name, output: `Not sent yet. ${todo.replace("[mun] ", "")}` });
                continue;
              }
              const sent = ctx.message(to, call.input?.text, call.input?.files);
              const output = sent.text;
              const files = sent.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, image: f.image }));
              addEvent(r, { type: "msg", dir: "out", from: r.data.name, to: who(to, pid(r)), text: String(call.input.text ?? ""), ...(files.length && { files }) });
              log(r, { kind: "msg", dir: "out", from: r.data.name, to: who(to, pid(r)), text: String(call.input.text ?? "") });
              results.push({ id: call.id, name: call.name, output });
              told = true;
              since = false;
              r.last = `message to ${who(to, pid(r)) === "user" ? "you" : who(to, pid(r))}`;
            } catch (err) {
              addEvent(r, { type: "error", text: clean(disk(err) || err.message) });
              refused("Message", err);
              log(r, { kind: "error", text: clean(err.message) });
              results.push({ id: call.id, name: call.name, output: clean(err.message), isError: true });
            }
            continue;
          }
          if (!offered.has(call.name) || !call.input) {
            const text = offered.has(call.name) ? (res.stop === "length" ? "Your answer hit its length limit in the middle of this call, so it didn't run. Do it in smaller parts: write the first part of a long file, then add the rest with more calls." : "The tool input was not valid JSON.") : `There is no tool called ${call.name}.`;
            addEvent(r, { type: "tool", name: call.name, label: "", status: "failed", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
            continue;
          }
          if (call.name === "offer_rule") {
            results.push(ruleTool(r, call));
            continue;
          }
          if (r.data.plan && !r.planned && !looks.has(call.name) && !(["view_page", "use_site"].includes(call.name) && !call.input?.do?.length)) {
            const text = "Show your plan with show_plan and wait for the user's OK before you change anything.";
            addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: text });
            results.push({ id: call.id, name: call.name, output: text, isError: true });
            continue;
          }
          if (help && !r.worked && r.owe?.to === "user" && aid.greeted(help, r.data.name)) {
            results.push({ id: call.id, name: call.name, output: "The user only said hello or thanks, so there is nothing to do. Answer with one short line and no tool." });
            continue;
          }
          const blocked = await plugins.check(r.data, call);
          if (blocked) {
            addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || "", status: "denied", output: blocked });
            log(r, { kind: "tool", tool: call.name, target: "", status: "denied", output: blocked });
            results.push({ id: call.id, name: call.name, output: blocked, isError: true });
            continue;
          }
          // a coding job reads files and runs commands on its way
          const does = r.work === "coding" ? "coding" : good.kindOfCall(call);
          good.check(key, r.data.model, does);
          if (does === "coding") r.work = does;
          const tool = addEvent(r, { type: "tool", name: call.name, label: call.input?.path || call.input?.command || call.input?.url || String(call.input?.page || ""), status: "running" });
          ctx.tool = tool;
          doing("tool", { name: call.name, label: String(tool.label).slice(0, 200) });
          try {
            if (rule) await first(r, call, rule, ctx);
            const out = boss.has(r, call.name) ? await boss.call(r, call, ctx) : call.name.startsWith("mcp_") ? await mcpTool(r, call, ctx) : plugins.has(call.name) ? await plugins.call(r.data, call, ctx) : call.name === "make_agent" ? await helperTool(r, call.input, ctx) : call.name === "show_plan" ? await planTool(r, call.input, tool) : call.name.endsWith("_tasks") || call.name.endsWith("_task") ? taskTool(r, call.name, call.input) : call.name === "use_skill" ? await skillTool(r, call.input, signal, api.loops) : ["remember", "forget"].includes(call.name) ? memoryTool(r, call.name, call.input) : await runTool(r.data, call.name, call.input, ctx);
            await stay();
            r.worked = true;
            r.fail = null;
            if (!quietly.has(call.name)) since = true;
            const no = tool.status === "denied";
            Object.assign(tool, { status: no ? "denied" : "done", label: out.label ?? tool.label, note: out.note || "", ...(out.change && { change: out.change }), ...(out.mine && { mine: true }), ...((out.wide || call.name === "make_agent" || call.name.startsWith("mcp_") || plugins.has(call.name)) && { wide: true }), output: no ? because(clean(out.output), tool.why) : clean(env.hide(out.output)) });
            results.push({ id: call.id, name: call.name, output: no ? denied(out.output, tool.why) : out.output });
            if (shut() && call.name === "run_command") for (const x of [tool, results.at(-1)]) x.output += CLOSED;
            if (help) {
              aid.saw(help, call, out, no);
              results.at(-1).output += aid.hint(help, call, out) + aid.tip(call, out, (f) => (ctx.shut?.(f) ? "" : written(r.data, f)));
            }
            if (out.image && r.sees !== false) shots.push(out.image);
            else if (out.image) results.at(-1).output += "\n[mun] There was a picture too, but you can't see pictures.";
            for (const e of out.edits || (out.edit ? [out.edit] : [])) edits.push({ ...e, id: call.id, tool });
            if (out.follow) loaded.push(out.follow);
            if (out.files) send({ op: "files", agentId: r.data.id });
          } catch (err) {
            await stay();
            const text = shut() ? CLOSED : signal.aborted ? "Stopped by the user." : clean(env.hide(err.message));
            const no = tool.status === "denied" && !signal.aborted;
            Object.assign(tool, { status: tool.status === "denied" ? "denied" : "failed", output: no ? because(text, tool.why) : text });
            results.push({ id: call.id, name: call.name, output: no ? denied(text, tool.why) : text, isError: true });
            if (help && no) aid.saw(help, call, {}, no);
            if (help && !["remember", "forget"].includes(call.name)) help.turn.tripped = true;
            if (!no && !signal.aborted) r.fail = { name: call.name, label: String(tool.label).slice(0, 200), why: plainly(call.name, text) };
          }
          updateEvent(r, tool);
          log(r, { kind: "tool", tool: call.name, target: tool.label, status: tool.status, output: tool.output || "" });
          const wide = tool.wide || call.name === "computer";
          if (roots(r.data).some((x) => x.git) && tool.status !== "denied" && (wide || saves.has(call.name))) {
            const kept = await snap(r, `${saves.get(call.name) || "run:"} ${tool.label || call.name}`, wide && tool.at);
            if (kept) results.at(-1).output += `\n\n${kept}`;
          }
          r.last = `${call.name.replace("_", " ")} ${tool.label}`.trim();
        }
        for (const tool of await slips.tell(r.data, edits, results, ctx.shut)) updateEvent(r, tool);
        const now = r.tested && edits.length && !signal.aborted && (await afterChange(r, signal, edits));
        if (now) results.findLast((x) => x.id === edits.at(-1).id).output += `\n\n${now}`;
        if (now && help) aid.tested(help, now.includes("and it passes"));
        hush();
        waiting = [];
        failed = results.some((x) => x.isError);
        misses = results.some((x) => x.isError && x.name === "send_message") ? misses + 1 : 0;
        const step = JSON.stringify([res.calls.map((c) => [c.name, c.input]), results.map((x) => x.output)]);
        same = step === before ? same + 1 : 1;
        before = step;
        if (help && aid.stuck(help, res.calls, results) > 1) same = Math.max(same, ...help.turn.steps.values());
        warm = !!help && same > 1;
        if (warm) results.at(-1).output += "\n\nYou already did this and got the same answer. Do something else.";
        if (r.tested && same === 3) results.at(-1).output += "\n\nYou did this 3 times and got the same answer. Do something else, or say what's stopping you and finish your turn.";
        // a small model read for twelve steps and never tried anything
        if (help && r.tested && r.quick && !help.turn.wrote.size && i >= 6 && i % 4 === 2) results.at(-1).output += `\n\n[mun] You looked at ${i + 1} things and changed nothing yet. A wrong try costs nothing: mun runs the test right after each change and shows you what it did. So make the change that seems most likely now.`;
        let size = 0;
        for (const x of results) if ((size += String(x.output).length) > MOST_AT_ONCE) x.output = trim(x.output);
        if (r.events === feed) api.addResults(r.history, results);
        // old tool results get cut in a long job, and the text an agent works by has to stay
        if (r.events === feed && loaded.length) api.addUser(r.history, loaded.join("\n"));
        if (signal.aborted) throw new Error("Stopped.");
        if (misses > 1) {
          addEvent(r, { type: "error", text: `${r.data.name} failed to send a message twice in a row, so it stopped. Try again or pick a stronger model.` });
          break;
        }
        if (help && !last && !told && r.owe?.to === "user" && same >= (failed ? 3 : MAX_SAME)) {
          api.addUser(r.history, "[mun] That won't work, so stop trying. Tell the user now in one or two sentences what you couldn't do and why.");
          last = true;
          force = "any";
          same = 0;
          help.turn.steps.clear();
          saveHistory(r);
          continue;
        }
        if ((r.tested || help) && same >= MAX_SAME) {
          addEvent(r, { type: "note", text: `${r.data.name} did the same thing ${MAX_SAME} times in a row, so its turn ended.` });
          break;
        }
        if (shots.length) {
          api.addUser(r.history, `[screen] The screenshot from your last action. mun put it here, not the user.${help?.ask ? ` The user asked: ${JSON.stringify(help.ask.slice(0, 500))}. Go on with that.` : ""}`, shots.slice(-1));
          prune(r.history);
        }
        const more = boss.more(r, res.calls, due(r));
        if (!api.loops && !due(r) && ((told && closing(r, res.calls)) || (boss.closes(r, res.calls) && !more)) && results.every((x) => !x.isError)) break;
        if (due(r)) {
          // a message near the last step was read and then never answered
          if (r.inbox.some((m) => m.from === "user")) i = -1;
          await take(r, api, signal);
          told = false;
        } else {
          const notes = more || await nearby(r, res.calls.filter((c, n) => !results[n].isError), signal);
          if (notes) api.addUser(r.history, notes);
        }
        saveHistory(r);
      }
      if (i === MAX_STEPS) addEvent(r, { type: "note", text: `Paused after ${MAX_STEPS} steps. Post a message to keep it going.` });
      if (i === MAX_STEPS && r.asker === "user" && !r.tested && !r.data.race) warn(pid(r), `${r.data.name} stopped after ${MAX_STEPS} steps. Send it a message to keep it going.`, { about: r.data.id });
      safe(() => saveHistory(r));
    }
    if (capped) block(r, capped);
    else if (!moved) setStatus(r, "idle");
  } catch (err) {
    // Clear empties the chat before the run is over and a late tool result with no call broke every message after it
    if (r.events !== feed || gone(r)) return;
    if (open) updateEvent(r, Object.assign(open, { end: Date.now(), cut: true }));
    const got = new Set(results.map((x) => x.id));
    hush();
    if (waiting.length) api.addResults(r.history, [...results, ...waiting.filter((c) => !got.has(c.id)).map((c) => ({ id: c.id, name: c.name, output: "Stopped before this ran.", isError: true }))]);
    safe(() => saveHistory(r));
    if (r.why) rest(r, r.why);
    else if (signal.aborted) {
      addEvent(r, { type: "note", text: "Stopped.", stopped: true });
      setStatus(r, "idle");
    } else {
      const why = explain(err, key, r.data.model);
      if (err.kind) r.held = true;
      const out = api.loops ? null : unpicture(r, err, key);
      if (out) {
        Object.assign(why, out, { odd: false });
        safe(() => saveHistory(r));
      }
      const swap = err.kind ? await fitter(r, key, err.kind) : why.heavy ? await lighter(r, key) : {};
      if (err.kind) why.raw = "";
      if (key.provider === "openrouter" && [402, 403].includes(err.status)) why.fix = (await left.ends(key)) || why.fix;
      if (why.lost && drops) why.fix = `mun tried ${drops} more times. ${why.fix}`;
      if (why.until && ++r.waits > MAX_WAITS) {
        why.until = 0;
        why.fix = `It waited for the limit ${MAX_WAITS} times and it's still there, so it stopped. Press Retry or send a message to try again.`;
      }
      addEvent(r, { type: "error", text: clean(why.line), fix: clean(why.fix), until: why.until, raw: clean(why.raw), ...(why.odd && { odd: true }), ...(why.way && { way: why.way }), ...swap });
      if (!why.until) oopsModel(err, key, r.data.model, words(systemPrompt(r), r.history, r.events.filter((e) => e.type !== "error"), toolsFor(r).map((t) => t.name).filter((n) => !tools.some((t) => t.name === n))));
      log(r, { kind: "error", text: clean(why.line), output: clean(why.raw) });
      if (r.asker === "user" && !why.until && !r.data.race) warn(pid(r), `${r.data.name} stopped. ${clean(why.line)}${why.fix ? ` ${clean(why.fix)}` : ""}`, (why.way || swap.swap) && { way: why.way, agentId: r.data.id, ...swap });
      if (why.until) {
        hold(key, r.data.model, why.until);
        r.until = why.until;
        r.again = true;
      }
      setStatus(r, why.until ? "limit" : "error");
    }
  } finally {
    r.running = false;
    r.abort = null;
    r.fail = null;
    r.why = "";
    setNow(r, null);
    if (gone(r)) return wipe(r);
    store.drop(path.join(r.dir, "working"));
    r.run.end = Date.now();
    if (!r.run.steps) r.spend.runs.pop();
    keep(r, "spend.json", r.spend, { sure: true });
    store.firm(path.join(r.dir, "events.jsonl"));
    send({ op: "spend", agentId: r.data.id, spend: r.spend });
    if (moved && !signal.aborted) wake(r);
    if (signal.aborted) due(r) && !r.leaving ? wake(r) : setStatus(r, r.paused ? "paused" : "idle");
  }
}

// again
export const half = (r) => r.cut || r.status === "error" || due(r) || !!r.events.findLast((e) => e.type === "note" || e.type === "msg")?.stopped;

export function retry(id) {
  const r = runners.get(id);
  const last = r.history.at(-1);
  // Retry on an old error sent a finished chat again, which some companies refuse
  if (r.running) return true;
  if (!due(r) && (!last || mine(last))) return false;
  r.waits = 0;
  r.again = true;
  // the old error stayed last with its button, so it read as still broken
  if (!r.paused && !r.data.race) addEvent(r, { type: "note", text: r.cut ? "Resumed." : "Trying again." });
  wake(r);
  return true;
}

const oldNews = "That message is too old to edit. Older messages were summarized.";

const shortened = (r) => /\[summary\] Older messages were cut|\[mun\] The saved copy of this chat was damaged/.test(JSON.stringify(r.history[0] || "").slice(0, 400));

function place(r, ev) {
  const mark = r.marks.find((x) => x.msgs.some((m) => m.id === ev.msg));
  const read = r.marks.at(-1)?.msgs.at(-1).id;
  const old = (mark?.msgs || r.inbox).find((m) => m.id === ev.msg);
  // one you stopped before it was read isn't old, it can just go out again
  if (!mark && !old && shortened(r) && !r.events.some((e) => e.msg === read && e.n < ev.n)) throw new Error(oldNews);
  return { mark, old };
}

export function spotOf(r, msg) {
  const ev = r.events.find((e) => e.type === "msg" && e.dir === "in" && e.msg === msg);
  return ev && !place(r, ev).old?.late ? ev.n : 0;
}

// what comes in while it stops isn't part of what you take back, and it used to go with it
export async function hush(r) {
  if (r.hushed) throw new Error(`${r.data.name} is already going back.`);
  r.hushed = true;
  stop(r.data.id);
  while (r.running) await new Promise((done) => setTimeout(done, 20));
  return r.inbox;
}

export function unhush(r, go) {
  r.hushed = false;
  if (go) setImmediate(() => due(r) && !r.running && wake(r));
}

export async function unsay(id, n) {
  const r = runners.get(id);
  const ev = r.events.find((e) => e.n === n);
  if (!ev?.msg || ev.from !== "user") throw new Error("That message can't be edited.");
  const { mark, old } = place(r, ev);
  const rest = mark ? mark.msgs.slice(0, mark.msgs.indexOf(old)) : r.inbox.filter((m) => m !== old);
  const came = await hush(r);
  try {
    if (mark) {
      r.history.splice(mark.at);
      if (mark.last) r.history[mark.at - 1] = mark.last;
      Object.assign(r.told, { files: mark.told || {}, skills: mark.skills || {}, used: mark.used });
      r.marks = r.marks.slice(0, r.marks.indexOf(mark));
      r.roster = null;
    }
    const stays = (e) => (mark ? e.n < n || came.some((m) => m.id === e.msg) : e.n !== n);
    r.events = r.events.filter(stays);
    store.write(path.join(r.dir, "events.jsonl"), past(r).filter(stays).map((e) => JSON.stringify(e) + "\n").join(""));
    saveHistory(r);
    log(r, { kind: "note", text: "You edited a message, so the chat went back to it." });
    send({ op: "cleared", agentId: id });
    r.inbox = [...rest, ...came];
    saveInbox(r);
  } finally {
    unhush(r, r.inbox.length);
  }
  return { ev, old };
}

export async function rewind(id, n, text) {
  const r = runners.get(id);
  if (!String(text || "").trim()) throw new Error("Write a message first.");
  const { ev, old } = await unsay(id, n);
  if (ev.to === r.data.name) unsaid(ev.msg, [ev.to], pid(r));
  const msg = { id: store.newId(), from: "user", to: ev.to, text: String(text).trim(), hop: 0, at: Date.now(), room: ev.to === "everyone", typed: old?.typed, ...(old?.test && { test: old.test }), project: pid(r), files: ev.files || [] };
  store.pushChat(msg);
  send({ op: "chat", msg });
  deliver(r, msg);
  return msg.id;
}

onWake(wake);
