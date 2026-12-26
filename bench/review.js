#!/usr/bin/env node
// has a model check real changes, once as they were and once with a bug planted in them, and counts what it finds
// node bench/review.js --model qwen3:8b --out review-out [--url http://localhost:11434] [--cases a,b] [--think on] [--near 10]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cases } from "./planted.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ") || true]));
process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-review-"));
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { ollama } = await import("../src/providers/ollama.js");
const review = await import("../src/review.js");

const api = ollama("", args.url || "http://localhost:11434");
const out = path.resolve(args.out || "review-out");
const only = args.cases ? new Set(args.cases.split(",")) : null;
const file = path.join(out, `${args.model.replace(/\W/g, "_")}${args.think ? "-think" : ""}${args.name ? `-${args.name}` : ""}.jsonl`);
fs.mkdirSync(out, { recursive: true });
const had = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];

for (const c of cases.filter((c) => !only || only.has(c.id))) for (const bad of [true, false]) {
  if (had.some((r) => r.id === c.id && r.bad === bad)) continue;
  const { parts } = review.fit(c.files(bad, Number(args.near) || review.NEAR));
  const at = Date.now();
  const got = await review.call(api, { model: args.model, think: args.think ? "medium" : "off", ...review.compose({ job: c.ask, parts }) });
  const problems = review.read(got.text, parts);
  const s = c.spot();
  const hit = bad && !!problems?.some((p) => p.file === s.file && p.at >= s.from && p.at <= s.to);
  const row = { id: c.id, bad, hit, secs: Math.round((Date.now() - at) / 1000), ...got.usage, problems, raw: got.text };
  had.push(row);
  fs.appendFileSync(file, JSON.stringify(row) + "\n");
  console.log(`${c.id} ${bad ? "bug " : "fine"} ${!problems ? "UNREADABLE" : bad ? (hit ? "points at it" : problems.length ? "elsewhere" : "missed") : problems.length ? "false alarm" : "ok"} ${row.secs}s in ${row.input} out ${row.output}`);
}

const bugs = had.filter((r) => r.bad);
const fine = had.filter((r) => !r.bad);
const sum = (k) => Math.round(had.reduce((n, r) => n + r[k], 0) / had.length);
console.log(`${args.model}: points at ${bugs.filter((r) => r.hit).length} of ${bugs.length} bugs, false alarms on ${fine.filter((r) => r.problems?.length).length} of ${fine.length} good changes, ${had.filter((r) => !r.problems).length} unreadable, ${sum("input")} tokens in and ${sum("output")} out each, ${sum("secs")} s each`);
fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true });
process.exit(0);
