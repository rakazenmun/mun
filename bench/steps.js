#!/usr/bin/env node
// the same sensible team steps every time on fake companies, so only what mun sends can change
// node bench/steps.js [--on anthropic,openai,gemini] [--app ../other-mun] [--jobs slug,bikes,notice] [--v]
// tokens are characters / 3.6 on anthropic and / 4 on the others, prices are list prices
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { jobs, pages } from "./chats.js";
import { split } from "./bill.js";
import { flags, open } from "./watch.js";
import { fakeClouds } from "../test/fakes.js";

const args = flags(process.argv.slice(2));
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.resolve(args.app || here);
const only = (args.jobs || "slug,bikes,notice").split(",");
const RATE = 3.6;
const models = { openai: "gpt-6.2-sol", gemini: "gemini-3.5-flash" };

// the steps
const slug = `module.exports = function slug(text) {\n  return String(text).normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\n};\n`;
const tests = `const test = require("node:test");\nconst assert = require("node:assert/strict");\nconst slug = require("./slug.js");\n\n${[["Hello World", "hello-world"], ["  Rock & Roll!  ", "rock-roll"], ["a--b__c", "a-b-c"], ["Déjà vu", "deja-vu"], ["!!!", ""]].map(([a, b]) => `test(${JSON.stringify(a)}, () => assert.equal(slug(${JSON.stringify(a)}), ${JSON.stringify(b)}));`).join("\n")}\ntest("signs only", () => assert.equal(slug("C++ & C#"), "c-c"));\n`;
const table = (web) => `| Bike | Price | Weight | Range | Warranty |\n|---|---|---|---|---|\n| [Heron Fold](${web}/heron.html) | €1,890 | 17.2 kg | 55 km | 2 years |\n| [Wren City](${web}/wren.html) | €1,650, lights €60 | 15.8 kg | 35 km | 3 years |\n| [Tern Haul](${web}/tern.html) | €2,290 | 23.5 kg | 80 km | 5 years |`;
const pick = "Buy the Heron Fold. It's the only one that covers 45 km on a charge and stays under 2,000 euros, and at 17.2 kg you can carry it up two floors. The Wren City is lighter and cheaper but stops at 35 km. The Tern Haul goes 80 km, but it weighs 23.5 kg and costs 2,290 euros.";
const notice = "**Water off on Thursday, March 11, 9 AM to 2 PM**\n\nDear neighbors,\n\nOn Thursday, March 11, the water in our building will be off from 9 AM to 2 PM. The main pipe is being replaced, so no tap, shower or toilet tank will refill during those hours.\n\nPlease do two things:\n\n- **The night before:** fill a few bottles for drinking, cooking and flushing.\n- **Before 9 AM:** close every tap, so nothing overflows when the water comes back.\n\nThe laundry room stays shut until Friday morning, so plan your washing around it.\n\nWhen the water returns, let the cold tap run for a minute until it's clear.\n\nIf you have a question or need help carrying bottles, ask Dana in flat 3.\n\nThank you for your patience. A new pipe means fewer surprises for all of us.";
const say = (to, text, files) => ({ tool: "send_message", input: { to, text, ...(files && { files }) } });
const done = (id) => ({ tool: "update_task", input: { id, status: "done" } });
const run = { tool: "run_command", input: { command: "node --test", reason: "Run the tests" } };
const read = (...list) => list.map((p) => ({ tool: "read_file", input: { path: p } }));
// skips opening a file whose text already came with the message
const unless = (bit, step) => (body) => (JSON.stringify(body).includes(JSON.stringify(bit).slice(1, -1)) ? null : step);
// what an agent does depends on what mun tells it
const told = (bit, yes, no) => (body) => (JSON.stringify(body).includes(bit) ? yes : no) || null;
const both = "do both in one reply";
const direct = "tell an agent who to send its work to";
// a last word when mun asks again after a message with nothing new in it
const bye = (body) => (/\[chat\]/.test(JSON.stringify(body.messages?.at(-1) || (body.input || body.contents).slice(-1))) ? null : [{ text: "Done." }]);
const task = (body) => [...JSON.stringify(body).matchAll(/New task #(\w+)/g)].at(-1)?.[1];

const plays = {
  slug: () => {
    const job = (to) => ({ tool: "add_task", input: { title: "Build slug.js with tests", to: "Coder", notes: `- CommonJS module that exports slug(text), lowercase\n- Drop accents, turn every run of other characters into one dash, no dash at the start or end\n- Write slug.test.js with node:test and run it\nSend ${to} both files when the tests pass.` } });
    const hello = say("user", "Coder is building `slug.js` with its tests, and Reviewer checks it next.");
    const review = "Please review `slug.js` and `slug.test.js`. Check accents, runs of other characters and dashes at the ends.";
    const built = "`slug.js` is done and all 6 tests pass. It drops accents with `normalize`, then turns every run of other characters into one dash.";
    const files = ["slug.js", "slug.test.js"];
    return {
      Planner: [
        told(direct, [job("Reviewer"), hello], [job("me"), hello]),
        bye,
        told(direct, null, [say("Reviewer", `${review} Send Coder what to fix, or tell me it's good.`, ["attachments/slug.js", "attachments/slug.test.js"])]),
        [say("user", "`slug.js` is done, with 7 tests that pass in `slug.test.js`. Reviewer checked accents and dashes. Both files are in Coder's folder.")],
      ],
      Coder: [
        (body) => [...(JSON.stringify(body).includes("Move it to doing") ? [{ tool: "update_task", input: { id: task(body), status: "doing" } }] : []), { tool: "write_file", input: { path: "slug.js", content: slug } }, { tool: "write_file", input: { path: "slug.test.js", content: tests } }],
        [run],
        (body) => [done(task(body)), told(direct, say("Reviewer", `${built} ${review}`, files), say("Planner", built, files))(body)],
        bye,
        [{ tool: "edit_file", input: { path: "slug.test.js", old: 'test("signs only"', new: 'test("no text", () => assert.equal(slug(""), ""));\ntest("signs only"' } }],
        [run],
        [say("Reviewer", "Added a test for empty text. All 7 pass.", ["slug.test.js"])],
      ],
      Reviewer: [
        unless("module.exports = function slug", read("attachments/slug.js", "attachments/slug.test.js")),
        [{ tool: "run_command", input: { command: "cd attachments && node --test", reason: "Run the tests" } }],
        [say("Coder", "The code is right. One case has no test: `slug(\"\")` should give an empty string. Add it and send me the test file.")],
        unless('test("no text"', read("attachments/slug.test-2.js")),
        [say("Planner", "It's good. All 7 tests pass, and accents and dashes are right.")],
      ],
    };
  },
  bikes: (web) => {
    const pages = (reason) => ["heron", "wren", "tern"].map((n) => ({ tool: "fetch_url", input: { url: `${web}/${n}.html`, reason } }));
    const notes = { tool: "write_file", input: { path: "notes.md", content: `# E-bike notes\n\n${table(web)}\n\n- The Heron folds in 12 seconds and has lights and mudguards in the price.\n- The Wren folds in about 20 seconds.\n- The Tern doesn't fold.\n` } };
    const over = say("Writer", "Notes are in `notes.md`. The user carries the bike up two floors, rides 45 km between charges and has 2,000 euros at most. Only the Heron fits all three.", ["notes.md"]);
    const draft = { tool: "write_file", input: { path: "write-up.md", content: `# Which e-bike to buy\n\n${pick}\n\n${table(web)}\n` } };
    const check = say("Checker", "The write-up is ready to check.", ["write-up.md"]);
    return {
      Researcher: [pages("Read the bike's page"), told(both, [notes, over], [notes]), told(both, null, [over])],
      Writer: [unless("# E-bike notes", read("attachments/notes.md")), told(both, [draft, check], [draft]), told(both, null, [check])],
      Checker: [unless("# Which e-bike to buy", read("attachments/write-up.md")), pages("Check the claims"), [say("user", `${pick}\n\n${table(web)}\n\nI checked every number against the three pages.`)]],
    };
  },
  notice: () => {
    const draft = { tool: "write_file", input: { path: "draft.md", content: notice } };
    const final = { tool: "write_file", input: { path: "notice.md", content: notice } };
    const over = say("Editor", "The draft is ready for you.", ["draft.md"]);
    return {
      Outliner: [[say("Writer", "Outline for a notice of about 150 words to the people in the building, friendly and clear.\n\n- **Title:** water off on Thursday, March 11, 9 AM to 2 PM\n- **Why:** the main pipe gets replaced\n- **What to do:** fill a few bottles the night before, close every tap\n- **Laundry room:** shut until Friday morning\n- **Questions:** Dana in flat 3")]],
      Writer: [told(both, [draft, over], [draft]), told(both, null, [over])],
      Editor: [unless("Dear neighbors", read("attachments/draft.md")), told(both, [final, say("user", notice)], [final]), told(both, null, [say("user", notice)])],
    };
  },
};

// companies
const queue = {};
const next = (name, body) => {
  while (queue[name]?.length) {
    const s = queue[name].shift();
    const got = typeof s === "function" ? s(body) : s;
    if (got) return got;
  }
  return [{ text: "Done." }];
};
const picks = { slug: "Planner", bikes: "Researcher", notice: "Outliner" };
let job = "";
const chosen = (names, newest) => names.filter((n) => n === picks[job] && !/Thanks, that's all/.test(newest));
const verdict = (names, newest) => JSON.stringify(Object.fromEntries(names.map((n) => [n, chosen(names, newest).includes(n) ? { reason: "It's first in line for this.", step_in: true } : { reason: "Not its turn.", step_in: false }])));

const calls = [];
let kept = new Set();
const mark = (b) => !!b?.cache_control;
function read1(body) {
  const bits = [];
  const marks = [];
  const add = (s, on) => {
    bits.push(s);
    if (on) marks.push(bits.length);
  };
  for (const t of body.tools || []) add(JSON.stringify([t.name, t.description, t.input_schema]), mark(t));
  for (const s of typeof body.system === "string" ? [{ text: body.system }] : body.system || []) add(s.text, mark(s));
  for (const m of body.messages) for (const b of typeof m.content === "string" ? [m.content] : m.content) add(JSON.stringify(b), false);
  if (mark(body)) marks.push(bits.length);
  let so = body.model;
  let size = 0;
  let hit = 0;
  bits.forEach((s, i) => {
    so += `\n${s}`;
    size += s.length;
    if (kept.has(so)) hit = size;
    if (marks.includes(i + 1)) (body.fresh ||= []).push(so);
  });
  for (const k of body.fresh || []) kept.add(k);
  delete body.fresh;
  return { input: Math.round(size / RATE), cached: Math.round(hit / RATE) };
}

const claude = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    const router = !body.stream;
    const system = typeof body.system === "string" ? body.system : body.system.map((s) => s.text).join("");
    // opus and sonnet 5.5 refuse this and think unless effort is low
    if (body.thinking?.type === "disabled") return res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "thinking.type: 'disabled' is not supported for this model" } }));
    const { input, cached } = read1(body);
    const name = /You are ([^,]+), an AI agent/.exec(system)?.[1] || "router";
    const text = router && body.messages[0].content;
    const list = router ? [{ text: verdict([...text.matchAll(/^- (.+?)(?: \(lead\))?: /gm)].map((m) => m[1]), text.split("Newest message, from ")[1]) }] : next(name, body);
    const output = Math.round(JSON.stringify(list).length / RATE) + ({ low: 60 }[body.output_config?.effort] || 200);
    calls.push({ name, body, input, cached, output, next: list });
    const usage = { input_tokens: marked(body) ? 0 : input, cache_read_input_tokens: cached, cache_creation_input_tokens: marked(body) ? input - cached : 0, output_tokens: output };
    if (router) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, content: list.map((b) => ({ type: "text", text: b.text })), stop_reason: "end_turn", usage }));
    const ev = [{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } }];
    list.forEach((p, index) => ev.push({ type: "content_block_start", index, content_block: p.tool ? { type: "tool_use", id: `t${calls.length}_${index}`, name: p.tool, input: {} } : { type: "text", text: "" } }, { type: "content_block_delta", index, delta: p.tool ? { type: "input_json_delta", partial_json: JSON.stringify(p.input) } : { type: "text_delta", text: p.text } }, { type: "content_block_stop", index }));
    ev.push({ type: "message_delta", delta: { stop_reason: list.some((p) => p.tool) ? "tool_use" : "end_turn" }, usage: { output_tokens: output } }, { type: "message_stop" });
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of ev) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.end();
  });
});
const marked = (body) => mark(body);
await new Promise((go) => claude.listen(0, "127.0.0.1", go));
const fake = await fakeClouds();
fake.router = chosen;
const site = http.createServer((req, res) => res.writeHead(pages[req.url] ? 200 : 404, { "content-type": "text/html" }).end(pages[req.url] || ""));
await new Promise((go) => site.listen(Number(args.web) || 4810, "127.0.0.1", go));
Object.assign(process.env, { MUN_OPENAI_URL: fake.openaiUrl, MUN_GEMINI_URL: fake.geminiUrl });
const { api, settle, close, home } = await open({ url: `http://127.0.0.1:${claude.address().port}`, app });
const { price } = await import(pathToFileURL(path.join(app, "src", "prices.js")));

const secrets = { anthropic: "sk-ant-example-key", openai: fake.oaKey, gemini: fake.gKey };
for (const on of (args.on || "anthropic,openai,gemini").split(",")) {
  const key = await api("POST", "/api/keys", { label: on, provider: on, secret: secrets[on] });
  const all = { calls: 0, input: 0, cached: 0, output: 0, cost: 0 };
  for (const j of jobs.filter((x) => only.includes(x.id))) {
    job = j.id;
    kept = new Set();
    calls.length = 0;
    const web = `http://127.0.0.1:${site.address().port}`;
    const play = plays[j.id](web);
    for (const [name, list] of Object.entries(play)) {
      queue[name] = list;
      fake.scripts[name] = { length: 1, shift: () => (body) => next(name, body) };
    }
    const project = await api("POST", "/api/projects", { name: `${on} ${j.id}` });
    const team = JSON.parse(fs.readFileSync(path.join(here, "teams", `${j.team}.mun`), "utf8"));
    const agents = [];
    for (const { provider, ...a } of team.agents) agents.push(await api("POST", "/api/agents", { ...a, keyId: key.id, model: on === "anthropic" ? (provider === on ? a.model : "claude-sonnet-5-5") : models[on], project: project.id, folder: path.join(home, "work", on, j.id, a.name) }));
    const ids = agents.map((a) => a.id);
    for (const [i, text] of j.asks(web).entries()) {
      await api("POST", "/api/chat", { to: (!i && j.to) || "everyone", text, project: project.id });
      const s = await settle(ids, 1);
      if (s.status !== "idle") throw new Error(`${j.id} on ${on} ended ${s.status}`);
    }
    const sum = { calls: 0, input: 0, cached: 0, output: 0, cost: 0 };
    const lines = [];
    for (const a of agents) {
      const got = (await api("GET", `/api/agents/${a.id}/calls`)).calls;
      const t = (await api("GET", `/api/agents/${a.id}`)).spend.total;
      for (const k of ["input", "cached", "output", "cost"]) sum[k] += t[k];
      sum.calls += got.length;
      lines.push(`    ${a.name.padEnd(11)} calls ${got.length} in ${t.input} cached ${t.cached} out ${t.output} $${t.cost.toFixed(4)}`);
    }
    for (const k of Object.keys(all)) all[k] += sum[k];
    const parts = {};
    if (on === "anthropic") for (const c of calls) for (const [k, s] of split(c.body)) parts[k] = Math.round((parts[k] || 0) + s.length / RATE);
    const chat = (await api("GET", "/api/state")).chat.filter((m) => m.project === project.id && !["user", "mun"].includes(m.from));
    const { note, ...ok } = j.check({ folders: Object.fromEntries(agents.map((a) => [a.name, a.folder])), chat, web });
    console.log(`${on} ${j.id.padEnd(7)} calls ${sum.calls} in ${sum.input} cached ${Math.round((100 * sum.cached) / sum.input)}% out ${sum.output} $${sum.cost.toFixed(4)} ${Object.values(ok).every(Boolean) ? "good" : `BAD ${JSON.stringify(ok)}`}`);
    if (args.v) console.log([...lines, on === "anthropic" ? `    ${JSON.stringify(parts)}` : "", ...calls.map((c) => `      ${c.name.padEnd(11)} ${c.input}/${c.cached} out ${c.output} ${c.next.map((n) => n.tool || "text").join(" ")}`)].filter(Boolean).join("\n"));
    for (const id of ids) await api("DELETE", `/api/agents/${id}`);
    for (const n of Object.keys(queue)) delete queue[n];
  }
  console.log(`${on} TOTAL   calls ${all.calls} in ${all.input} cached ${Math.round((100 * all.cached) / all.input)}% out ${all.output} $${all.cost.toFixed(4)}`);
}
close();
process.exit(0);
