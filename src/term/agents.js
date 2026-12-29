import { spawn } from "node:child_process";
import { askLine, unhide } from "../../web/asks.js";
import { wrong } from "./args.js";
import { asker, keysOf, showAsk, verdict } from "./ask.js";
import { call, follow as listen, leave, quit, reach, wait } from "./door.js";
import { drawer } from "./draw.js";
import { keyboard, typed } from "./keyboard.js";
import { codes, piped } from "./run.js";
import { screen } from "./screen.js";
import { cut, flat, json, safe, span, width } from "./text.js";
import { nowText, wordOf } from "./state.js";

const out = process.stdout;
const live = (o) => !!out.isTTY && !o.json && process.env.TERM !== "dumb";
const paper = (o) => screen(out, { live: live(o), color: live(o) && !process.env.NO_COLOR });
const named = (name) => (/^[\w.-]+$/.test(name) ? name : `"${name}"`);
const files = (n) => `${n} file${n === 1 ? "" : "s"}`;
const signs = { add: "+", edit: "~", gone: "-" };
const nums = (f) => (f.plus === undefined ? "" : `  +${f.plus} -${f.minus}`);
const print = (x) => out.write(`${json(x)}\n`);
const where = (agent, o) => ({ agent, folder: process.cwd(), project: o.project, repo: o.repo });

function hands(o) {
  const stdin = live(o) && !process.env.CI && typed();
  return stdin?.isTTY ? keyboard(stdin) : null;
}

const done = async (door, code = 0) => {
  await new Promise((go) => out.write("", go));
  return leave(door, code, () => {});
};

const one = (words, use) => {
  if (words.length > 1) throw wrong(`That takes one name, like ${use}. Put a name with spaces in quotes.`);
  return words[0];
};

// list
const urgent = { waiting: 0, error: 1, budget: 1, limit: 2, paused: 2, working: 3, testing: 3, checking: 3 };
const order = (a) => (a.ended === "asked" ? 0 : ["check", "undone"].includes(a.ended) ? 1 : urgent[a.status] ?? 4);

export async function agents(words, o, version) {
  if (words.length) throw wrong("mun agents takes no name. For one agent, use mun follow.");
  const s = paper(o);
  const door = await reach(version);
  const got = await call(door, "GET", "/api/term/agents");
  const rows = got.agents.sort((a, b) => order(a) - order(b) || b.at - a.at);
  if (o.json) {
    for (const { at, since, now, ...a } of rows) print({ ...a, asks: got.asks.filter((q) => a.asks.includes(q.id)), since: since || at });
    return done(door);
  }
  if (!rows.length) s.print('You have no agents yet. Make one with mun start "what to do".');
  const wide = Math.min(28, Math.max(0, ...rows.map((a) => width(flat(a.agent)))));
  const pad = (text, n) => `${text}${" ".repeat(Math.max(0, n - width(text)))}`;
  const paint = { waiting: s.yellow, asked: s.yellow, check: s.yellow, error: s.red, budget: s.red, undone: s.red, working: s.blue, passed: s.green };
  const said = rows.map((a) => wordOf(a));
  const far = Math.max(0, ...said.map(width));
  const line = (parts) => s.print({ raw: parts.map((p) => p.raw).join("") });
  rows.forEach((a, i) => {
    const look = paint[a.ended || a.status] || s.dim;
    const lead = [s.bold(pad(cut(flat(a.agent), wide), wide)), { raw: "  " }, look(pad(said[i], far)), { raw: "  " }];
    const asks = got.asks.filter((q) => a.asks.includes(q.id)).map(unhide);
    const text = asks.length ? asks[0] && askLine(asks[0]) : nowText(a) || a.says;
    const place = got.projects > 1 ? ` (${flat(a.project)})` : "";
    const room = s.live ? s.cols() - wide - far - 5 : 1e4;
    line([...lead, { raw: cut(flat(`${text}${place}`.trim()), Math.max(10, room)) }]);
    for (const [n, q] of asks.entries()) {
      if (n) s.print(`    ${askLine(q)}`);
      if (q.target && !["plan", "web"].includes(q.kind)) s.print({ raw: `    ${cut(flat(q.target), s.live ? s.cols() - 5 : 1e4)}` });
      s.print({ raw: `    ${s.dim({ raw: `mun answer ${q.id} ${choices(q)}` }).raw}` });
    }
  });
  return done(door);
}

// follow
async function watching(door, body, o, begin) {
  const keys = o["no-ask"] ? null : hands(o);
  const watch = !!keys;
  const s = paper(o);
  const answer = (r, choice, why, command) => call(door, "POST", `/api/requests/${r.id}`, { choice, why, command }).then(() => "", (err) => err.message);
  const ui = o.json ? { on: (x) => !["line", "status", "beat"].includes(x.type) && print(x), say: () => {}, end: () => {} } : drawer(s, { keyboard: keys, answer });
  let name = "";
  let id = "";
  let stops = 0;
  const stop = () => {
    stops++;
    if (!door.busy) {
      ui.end();
      if (name && !o.json) console.log(`${safe(name)} goes on. To stop it: mun stop ${named(name)}`);
      return quit(door, 130);
    }
    if (stops > 1 || !id) return quit(door, 130);
    ui.say("Stopping. Press Ctrl+C again to quit right away.");
    call(door, "POST", "/api/term/halt", { agent: id }).catch(() => {});
  };
  keys?.on((key) => key === "\x03" && stop());
  out.on("error", () => quit(door, 1));
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, stop);
  const from = begin ? await begin() : body;
  let ask = "";
  const end = await listen(door, { ...from, watch, lines: s.live }, (x) => {
    if (x.type === "start") [id, name] = [x.id, x.agent];
    if (x.type === "ask") ask ||= x.id;
    ui.on(x);
  }, "/api/term/follow");
  ui.end();
  if (!end) throw new Error("mun closed before the job was done. If the app closed, open it to see how far it got.");
  if (end.state === "refused" && !o.json) console.error(safe(end.why));
  if (end.state === "waiting" && !o.json) s.print(`mun answer ${ask} allow, or mun asks to see them all.`);
  return done(door, codes[end.state]);
}

export async function follow(words, o, version) {
  const agent = one(words, "mun follow ada");
  return watching(await reach(version), where(agent, o), o);
}

// start
const alone = "mun isn't open and nobody can answer its asks here. Start mun serve first, or use mun run with --allow.";

async function job(words) {
  const text = words.length === 1 && words[0] === "-" ? await piped() : words.join(" ");
  return text.trim();
}

export async function start(words, o, version) {
  const text = await job(words);
  if (!text) throw wrong('Say what to do, like mun start "fix the failing test".');
  const door = await reach(version);
  const here = !!door.busy;
  if (here && (!live(o) || process.env.CI || !process.stdin.isTTY)) throw new Error(alone);
  const s = paper(o);
  const make = () => call(door, "POST", "/api/term/start", { folder: process.cwd(), job: text, name: o.name, project: o.project, model: o.model, key: o.key, branch: o.branch, budget: o.budget, test: o.test, tries: o.tries, check: o.check, rounds: o.rounds, old: o.old });
  if (here) {
    s.print("mun isn't open, so this runs here until it's done. To leave agents working, start mun serve first.");
    s.print();
    return watching(door, null, o, async () => ({ agent: (await make()).id }));
  }
  const a = await make();
  if (o.json) print({ type: "started", ...a });
  else {
    s.head(`${a.agent} started${a.branch ? ` on ${a.branch}, from ${a.base}` : ""} in ${a.folder} with ${a.model} (${a.key})`, s.bold);
    if (a.issue) s.head(`${a.issue.called}: ${a.issue.title}, by ${a.issue.by}`);
  }
  if (o.follow) return s.print(), watching(door, { agent: a.id }, o);
  if (!o.json) s.head(`To watch it: mun follow ${named(a.agent)}`, s.dim);
  return done(door);
}

export async function say(words, o, version) {
  const [agent, ...rest] = words;
  const text = await job(rest);
  if (!agent || !text) throw wrong('Say who and what, like mun say ada "use the old parser".');
  const door = await reach(version);
  const here = !!door.busy;
  if (here && (!live(o) || process.env.CI || !process.stdin.isTTY)) throw new Error(alone);
  const send = () => call(door, "POST", "/api/term/say", { ...where(agent, o), text });
  if (here) return watching(door, null, o, async () => ({ agent: (await send()).id }));
  const a = await send();
  if (o.follow) return watching(door, { agent: a.id }, o);
  if (o.json) print({ type: "sent", ...a });
  else if (a.paused) console.log(`Sent. ${safe(a.agent)} is paused, so it reads this when you resume it in the app.`);
  else console.log(a.later ? `Sent. ${safe(a.agent)} reads it at its next step.` : `Sent. ${safe(a.agent)} is on it.`);
  return done(door);
}

// asks
const verbs = { once: "allow", always: "always", deny: "deny", off: "off" };
const picks = (r) => Object.values(keysOf(r)).map(([k]) => k).filter((k) => verbs[k]);
const choices = (r) => picks(r).map((k) => verbs[k]).join("|");
const none = "Nothing waits for your answer.";

export async function asks(words, o, version) {
  if (words.length) throw wrong("mun asks takes no name. To answer one agent, use mun answer ada.");
  const s = paper(o);
  const door = await reach(version);
  const { asks } = await call(door, "GET", "/api/term/agents");
  if (o.json) for (const q of asks) print({ ...q, line: `${q.agent} ${askLine(unhide(q))}`, choices: picks(q).map((k) => verbs[k]) });
  else if (!asks.length) s.print(none);
  else for (const q of asks) {
    showAsk(s, q);
    s.print({ raw: `  ${s.dim({ raw: `mun answer ${q.id} ${choices(q)}` }).raw}` });
  }
  return done(door);
}

async function each(door, words, o) {
  const keys = hands(o);
  if (!keys) throw wrong("Say which ask and what you answer, like mun answer 3f9c2a81bd07 allow. mun asks shows them with their numbers.");
  const s = paper(o);
  let now = null;
  let next = () => {};
  const send = (r, choice, why, command) => call(door, "POST", `/api/requests/${r.id}`, { choice, why, command }).then(() => {
    ask.close();
    s.block(`${verdict(r, { choice })}${why ? ` ${why}` : ""}`, "  ", choice === "deny" || choice === "off" ? s.yellow : s.green);
    next();
    return "";
  }, (err) => err.message);
  const ask = asker(s, keys, send);
  const stop = () => {
    s.close();
    quit(door, 130);
  };
  keys.on((key) => key === "\x03" && stop());
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, stop);
  const waiting = async () => {
    const got = await call(door, "GET", "/api/term/agents");
    if (!words.length) return got.asks;
    const mine = got.agents.filter((a) => a.id === words[0] || a.agent.toLowerCase() === words[0].toLowerCase());
    if (!mine.length) throw new Error(`mun has no agent and no ask called ${words[0]}. mun asks shows what waits.`);
    return got.asks.filter((q) => mine.some((a) => a.id === q.agentId));
  };
  let n = 0;
  for (let list = await waiting(); list.length; list = await waiting()) {
    now = list[0];
    n++;
    const over = new Promise((go) => (next = go));
    ask.open(now);
    const timer = setInterval(async () => {
      const left = await waiting().catch(() => []);
      if (ask.id() !== now.id || ask.mine() || left.some((q) => q.id === now.id)) return;
      ask.close();
      s.block("Answered somewhere else.", "  ", s.yellow);
      next();
    }, 1000);
    await over;
    clearInterval(timer);
  }
  if (!n) s.print(none);
  s.close();
  return done(door);
}

export async function answer(words, o, version) {
  const [id, said, ...rest] = words;
  if (!said && !/^[\da-f]{12}$/.test(id || "")) return each(await reach(version), words, o);
  const choice = Object.keys(verbs).find((k) => verbs[k] === said);
  if (!choice) throw wrong(`Say what you answer: mun answer ${id} allow, always or deny.`);
  if (rest.length && choice !== "deny") throw wrong(`Only a deny takes a reason. To allow it, run mun answer ${id} ${said}.`);
  if (o.change && choice === "deny") throw wrong("--change goes with allow or always.");
  const door = await reach(version);
  const { asks } = await call(door, "GET", "/api/term/agents");
  const r = asks.find((q) => q.id === id);
  if (!r) throw new Error(`Nothing waits under ${id} anymore. It was answered, or its agent stopped.`);
  if (!picks(r).includes(choice)) throw wrong(`This one takes ${picks(r).map((k) => verbs[k]).join(" or ")}.`);
  const why = rest.join(" ");
  await call(door, "POST", `/api/requests/${id}`, { choice, why, command: o.change, script: !(process.stdin.isTTY && out.isTTY) });
  const q = unhide(r);
  if (o.json) print({ type: "answer", id, agent: r.agent, choice, target: r.target, ...(why && { why }), ...(o.change && { command: o.change }) });
  else console.log(safe(`${verdict(r, { choice })} ${q.agent} ${askLine(q)}${o.change ? `: ${o.change}` : q.target && !["plan", "web"].includes(q.kind) ? `: ${q.target}` : ""}`));
  return done(door);
}

// diff
const tint = (s) => (l) => (/^(diff |index |--- |\+\+\+ |new file|deleted file|Binary)/.test(l) ? s.bold : l[0] === "+" ? s.green : l[0] === "-" ? s.red : l.startsWith("@@") ? s.blue : (x) => x);

async function paged(text, rows) {
  const pager = process.env.MUN_PAGER ?? process.env.PAGER ?? (process.platform === "win32" ? "" : "less");
  if (!pager || pager === "cat" || text.split("\n").length < rows) return void out.write(text);
  const child = spawn(pager, { shell: true, stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, LESS: process.env.LESS || "FRX" } });
  child.stdin.on("error", () => {});
  child.stdin.end(text);
  const code = await new Promise((go) => child.on("close", go).on("error", () => go(127)));
  if (code === 127) out.write(text);
}

export async function diff(words, o, version) {
  const agent = one(words, "mun diff ada");
  const door = await reach(version);
  const got = await call(door, "POST", "/api/term/diff", { ...where(agent, o), last: o.last });
  const s = paper(o);
  const parts = got.parts.map((p) => ({ ...p, bytes: Buffer.from(p.bytes, "latin1") }));
  const n = parts.reduce((sum, p) => sum + p.files.length, 0);
  if (o.json) for (const { bytes, loose, ...p } of parts) print({ agent: got.agent, ...p, unsaved: loose, ...(!o.files && { patch: bytes.toString("utf8") }) });
  else if (o.files) for (const p of parts) for (const f of p.files) s.print(`${signs[f.how]} ${p.repo ? `${p.repo}:` : ""}${f.path}${nums(f)}`);
  else if (!live(o)) for (const p of parts) out.write(p.bytes);
  else {
    const look = tint(s);
    const rows = parts.flatMap((p) => [...(p.repo && p.files.length ? [s.bold(`${p.repo}, ${p.branch}`).raw] : []), ...p.bytes.toString("utf8").replace(/\n$/, "").split("\n").map((l) => look(l)({ raw: safe(l) }).raw)]);
    if (n) await paged(`${rows.join("\n")}\n`, s.rows());
  }
  if (!n && !o.json) console.error(`${safe(got.agent)} hasn't changed any files${o.last ? " since your last message" : ""}.`);
  const loose = parts.reduce((sum, p) => sum + p.loose, 0);
  if (loose && !o.json) console.error(`${files(loose)} changed just now and ${loose === 1 ? "isn't" : "aren't"} on the branch yet, so ${loose === 1 ? "it isn't" : "they aren't"} here.`);
  return done(door);
}

// undo
export async function back(words, o, version) {
  const agent = one(words, "mun undo ada");
  const door = await reach(version);
  const got = await call(door, "POST", "/api/term/back", where(agent, o));
  const s = paper(o);
  if (o.json) print({ type: "undone", ...got });
  else {
    s.head(`Undid ${got.agent}'s work on "${got.job}". Put back ${files(got.files.length)}.`);
    for (const f of got.files) s.print(`  ${f}`);
    for (const f of got.skipped) s.print(s.yellow(`Couldn't put back ${f}.`));
  }
  return done(door, got.skipped.length ? 1 : 0);
}

export async function halt(words, o, version) {
  const agent = one(words, "mun stop ada");
  const door = await reach(version);
  const got = await call(door, "POST", "/api/term/halt", where(agent, o));
  if (o.json) print({ type: "stopped", ...got });
  else console.log(safe(got.was ? `Stopped ${got.agent}.` : `${got.agent} wasn't working.`));
  return done(door);
}

// merge
async function sure(s, keys) {
  s.bottom("y merge   n cancel", s.bold);
  const from = Date.now();
  const yes = await new Promise((go) => keys.on((key) => {
    if (key === "\x03") return go(null);
    if (Date.now() - from < 500) return;
    if (/^[yn]$/i.test(key)) go(key.toLowerCase() === "y");
  }));
  s.bottom("");
  await wait(20);
  return yes;
}

export async function merge(words, o, version) {
  const agent = one(words, "mun merge ada");
  if (!agent && (o.yes || o.undo)) throw wrong("Say whose branch, like mun merge ada.");
  const ask = !o.yes && hands(o);
  if (!o.yes && !ask) throw wrong(`Nobody can say yes here, so add --yes: mun merge ${named(agent || "ada")} ${o.undo ? "--undo " : ""}--yes`);
  const door = await reach(version);
  const s = paper(o);
  const p = await call(door, "POST", "/api/term/look", { ...where(agent, o), undo: o.undo });
  const url = `/api/agents/${p.id}/git`;
  if (o.undo) {
    if (ask) {
      s.head(`Take ${p.agent}'s last merge back out of ${p.base} in ${p.repo}?`);
      if (!(await sure(s, ask))) return s.print("Nothing changed."), done(door, 130);
    }
    await call(door, "POST", `${url}/unmerge`, { spot: p.spot });
    if (o.json) print({ type: "unmerged", agent: p.agent, repo: p.repo, base: p.base });
    else s.head(`${p.base} is back to how it was before the merge.`);
    return done(door);
  }
  if (p.wait && !o.title) {
    if (s.live) s.bottom("Writing the title from the change...", s.dim);
    Object.assign(p, await call(door, "POST", `${url}/words`, { spot: p.spot }).catch(() => ({})));
    if (s.live) s.bottom("");
  }
  const several = p.raw ? p.count > 1 : !!p.jobs;
  const how = !several || o.title || o.text || (p.one && !o.all) ? "one" : p.raw ? "all" : "jobs";
  const left = how === "all" ? [] : p.files.filter((f) => !f.on);
  const names = left.map((f) => f.path);
  const title = o.title || p.title;
  const text = o.text || (o.title ? "" : p.text);
  if (left.length && left.length === p.files.length) throw new Error(`Everything ${p.agent} changed looks like a leftover, so nothing goes in: ${left.map((f) => `${f.path}, ${f.why}`).slice(0, 3).join("; ")}. Open mun to pick files yourself.`);
  if (how === "one" && !title) throw wrong('Give the commit a title: --title "fix: dates"');
  if (!o.json) {
    s.head(`${p.branch} into ${p.base} in ${p.repo}, ${how === "one" ? "as one commit" : `as ${p.raw ? p.count : p.jobs.length} commits`}:`, s.bold);
    if (how === "one") for (const t of [title, text]) t && s.block(t, "  ");
    if (how === "jobs") for (const g of p.jobs) s.block(`${g.title} (${g.hand ? "by hand, " : ""}${files(g.files)})`, "  ");
    if (p.by && how !== "all" && !o.title) s.block(`${p.by} wrote this from the change.`, "  ", s.dim);
    for (const f of p.files.filter((f) => !left.includes(f))) s.item(signs[f.how], `${f.path}${nums(f)}`);
    for (const f of left) s.block(`${f.path} stays on the branch${f.why ? `, ${f.why}` : ""}.`, "  ", s.yellow);
    for (const f of p.kept || []) s.block(`${f} has a value from a hidden file, so it isn't on the branch.`, "  ", s.yellow);
    if (p.red) s.block(`The test hasn't passed yet: ${p.red}`, "  ", s.yellow);
  }
  if (ask && !(await sure(s, ask))) return s.print("Nothing changed."), done(door, 130);
  await call(door, "POST", `${url}/merge`, { spot: p.spot, how, title, text, titles: p.jobs?.map((g) => g.title), skip: names, sha: p.sha }).catch((err) => {
    throw new Error(err.message.replace("Press Fix Conflicts,", "Open mun and press Fix Conflicts,"));
  });
  if (o.json) print({ type: "merged", agent: p.agent, repo: p.repo, base: p.base, branch: p.branch, ...(how === "one" && { title }), ...(how === "jobs" && { titles: p.jobs.map((g) => g.title) }), files: p.files.filter((f) => !left.includes(f)), left: names });
  else s.head(`Merged into ${p.base}. To take it back: mun merge ${named(p.agent)} --undo`, s.green);
  return done(door);
}
