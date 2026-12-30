#!/usr/bin/env node
// gives a local model the same jobs of each kind again and again, since one pass can be luck
// node bench/exam.js --models qwen3.5:4b --out exam-out [--think off] [--runs 3] [--kinds tools,coding,router,chat] [--cap 10] [--url http://localhost:11434]
// a kind that can't pass any more is over (--all does all rounds), node bench/exam.js --out exam-out --card prints what's there (--also exam-think adds a second go with thinking)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { routes, talks } from "./tasks.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
const here = path.dirname(fileURLToPath(import.meta.url));
const url = args.url || "http://localhost:11434";
const out = path.resolve(args.out || "exam-out");
const runs = Number(args.runs) || 3;
const BAR = 0.9;

// web-search and fetch-page are left out, they fail with the internet and not with the model
export const kinds = {
  tools: { score: ["count-lines", "node-version", "read-config", "list-folder", "sum-csv", "remember", "ask-coder", "add-task"], small: ["find-setting", "longest-line", "merge-lists", "ini-json"] },
  coding: { score: ["write-script", "edit-port"], small: ["off-by-one", "form-field", "old-api", "new-command", "fix-test", "add-flag"] },
  router: { score: routes.map((t) => t.id) },
  // last, because one that failed the two above gets no files or commands in mun, so it isn't given any here
  chat: { score: talks.map((t) => t.id) },
};

const slug = (m) => m.replace(/\W/g, "_");
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const book = (model) => path.join(out, slug(model), "exam.jsonl");

const run = (cmd) => new Promise((go) => spawn(process.execPath, cmd, { cwd: path.join(here, ".."), stdio: ["ignore", "inherit", "inherit"] }).on("exit", go));

// a job that ran into its time limit once would make the whole kind look slow
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const share = (rows) => rows.filter((r) => r.pass).length / rows.length;
// no small model gets everything right every time. nine in ten, and never the same job wrong twice, is as close as the best one came
const twice = (rows) => Object.values(Object.groupBy(rows.filter((r) => !r.pass), (r) => r.job)).some((g) => g.length > 1);
const over = (rows, kind) => twice(rows) || rows.filter((r) => !r.pass).length > runs * Object.values(kinds[kind]).flat().length * (1 - BAR);
const passes = (rows) => new Set(rows.map((r) => r.run)).size >= 3 && share(rows) >= BAR && !twice(rows);

let top = 0;
let now = "";
const watch = setInterval(async () => {
  const d = await fetch(url + "/api/ps").then((r) => r.json()).catch(() => ({}));
  top = Math.max(top, ...(d.models || []).filter((m) => m.name === now).map((m) => m.size || 0));
}, 5000);

// what it said is kept, so a check that was wrong can be mended without asking the model again
function again(r) {
  const talk = talks.find((t) => t.id === r.task);
  if (!talk || r.note) return r;
  const checks = talk.check({ reply: () => r.said.map((m) => m.text).join("\n"), last: () => r.said.at(-1)?.text || "", calls: () => r.calls }).map(([name, ok]) => ({ name, ok: !!ok }));
  return { ...r, checks, pass: checks.every((c) => c.ok) };
}

async function group(model, kind, n, talk, had) {
  const done = had.filter((r) => r.run === n).map((r) => r.job);
  const dir = path.join(out, slug(model), `${kind}-${n}${done.length ? `-${Date.now()}` : ""}`);
  const same = ["--models", model, "--url", url, "--think", args.think || "medium", "--cap", String(args.cap || 10)];
  const { score, small } = Object.fromEntries(Object.entries(kinds[kind]).map(([k, all]) => [k, all.filter((j) => !done.includes(j))]));
  const rows = [];
  // one at a time, a model that has already failed the kind doesn't need the slow rest
  const lost = () => !args.all && over([...had, ...rows], kind);
  for (const job of small || []) {
    if (lost()) break;
    const at = path.join(dir, job);
    await run([path.join(here, "small.js"), ...same, "--out", at, "--set", "all", "--jobs", job, "--first", String(n), "--minutes", String(args.minutes || 10)]);
    rows.push(...lines(path.join(at, "results.jsonl")).map((r) => ({ job: r.job, pass: r.pass, secs: r.secs, why: r.pass ? "" : [r.status, ...r.missed].join(", ") })));
  }
  if (!score.length || lost()) return rows;
  await run([path.join(here, "score.js"), ...same, "--minutes", String(args.minutes || 10), ...(talk ? ["--talk"] : []), "--out", dir, "--tasks", score.join(",")]);
  const file = path.join(dir, "results.json");
  const got = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []).filter((r) => score.includes(r.task)).map(again);
  rows.push(...got.map((r) => ({ job: r.task, pass: r.pass, secs: Math.round(r.ms / 1000), bad: (r.calls || []).filter((c) => c.status === "failed").length, calls: r.calls?.length || 0, why: r.pass ? "" : [r.note, ...r.checks.filter((c) => !c.ok).map((c) => c.name)].filter(Boolean).join(", ") })));
  return rows;
}

if (!args.card) {
  for (const model of args.models.split(",")) {
    fs.mkdirSync(path.dirname(book(model)), { recursive: true });
    top = 0;
    now = model;
    const can = (await (await fetch(url + "/api/show", { method: "POST", body: JSON.stringify({ model }) })).json()).capabilities || [];
    const size = (await (await fetch(url + "/api/tags")).json()).models.find((m) => m.name === model)?.size || 0;
    const is = { size: Math.round(size / 1e8) * 1e8, sees: can.includes("vision") };
    for (const kind of args.kinds ? args.kinds.split(",") : Object.keys(kinds)) for (let n = 1; n <= runs; n++) {
      const had = lines(book(model)).filter((r) => r.kind === kind);
      const done = had.filter((r) => r.run === n).map((r) => r.job);
      if (Object.values(kinds[kind]).flat().every((j) => done.includes(j))) continue;
      if (!args.all && over(had, kind)) break;
      const past = lines(book(model));
      const talk = kind === "chat" && !["tools", "coding"].some((k) => passes(past.filter((r) => r.kind === k)));
      const rows = await group(model, kind, n, talk, had);
      fs.appendFileSync(book(model), rows.map((r) => JSON.stringify({ model, is, kind, run: n, think: args.think || "medium", mem: top, ...r }) + "\n").join(""));
    }
  }
}
clearInterval(watch);

// coding can need thinking that the rest does better without, so each kind keeps the way that passed
const all = {};
const dirs = [args.out || "exam-out", ...(args.also ? args.also.split(",") : [])].map((d) => path.resolve(d));
const rowsOf = (dir) => fs.readdirSync(dir).flatMap((d) => lines(path.join(dir, d, "exam.jsonl")));
const [mine, ...more] = dirs.map(rowsOf);
for (const [model, rows] of Object.entries(Object.groupBy(mine, (r) => r.model))) {
  const got = {};
  for (const k of Object.keys(kinds)) {
    const ways = [rows, ...more.map((m) => m.filter((r) => r.model === model))].map((w) => w.filter((r) => r.kind === k)).filter((w) => w.length);
    if (ways.length) got[k] = ways.find(passes) || ways[0];
  }
  const cell = (k) => (got[k] ? `${k} ${got[k].filter((r) => r.pass).length}/${got[k].length}${passes(got[k]) ? "*" : ""} ${Math.round(got[k].reduce((t, r) => t + r.secs, 0) / got[k].length)}s` : `${k} -`);
  const used = Object.values(got).flat();
  const mem = Math.max(...used.map((r) => r.mem || 0));
  console.log(model.padEnd(22), Object.keys(kinds).map(cell).join("  "), `${(mem / 1e9).toFixed(1)} GB`);
  const thinks = Object.fromEntries(Object.entries(got).filter(([, w]) => w[0].think !== rows[0].think && passes(w)).map(([k, w]) => [k, w[0].think]));
  all[model] = { ...rows[0].is, think: rows[0].think, ...(Object.keys(thinks).length && { thinks }), mem: Math.round(mem / 1e8) * 1e8, secs: Object.fromEntries(Object.entries(got).map(([k, w]) => [k, middle(w.map((r) => r.secs))])), good: Object.keys(got).filter((k) => passes(got[k])), score: Object.fromEntries(Object.entries(got).map(([k, w]) => [k, [w.filter((r) => r.pass).length, w.length]])) };
}
if (args.save) {
  const { version } = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));
  const list = Object.entries(all).sort(([, x], [, y]) => x.size - y.size).map(([m, v]) => `  ${JSON.stringify(m)}: ${JSON.stringify(v).replace(/"(\w+)":/g, "$1: ").replace(/,(?=\S)/g, ", ").replace(/^\{/, "{ ").replace(/\}$/, " }")},`);
  fs.writeFileSync(path.join(here, "..", "src", "tried.js"), `// what bench/exam.js found, the same jobs 3 times over. node bench/exam.js --out exam-out --card --save writes this file\nexport const on = { mun: "${args.mun || version}", at: "${new Date().toISOString().slice(0, 10)}" };\nexport const tried = {\n${list.join("\n")}\n};\n`);
}
process.exit(0);
