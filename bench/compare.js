// node bench/compare.js BEFORE_DIR AFTER_DIR
import fs from "node:fs";
import path from "node:path";

const [b, a] = process.argv.slice(2, 4).map((d) => JSON.parse(fs.readFileSync(path.join(d, "results.json"), "utf8")));
const models = [...new Set(b.concat(a).map((x) => x.model))];
const count = (r, m, router) => {
  const got = r.filter((x) => x.model === m && (x.tool === "router") === router);
  return got.length ? `${got.filter((x) => x.pass).length}/${got.length}` : "–";
};
const secs = (r, m) => {
  const got = r.filter((x) => x.model === m && x.tool !== "router");
  return got.length ? Math.round(got.reduce((s, x) => s + x.ms, 0) / got.length / 1000) + " s" : "–";
};
const mark = (r, m, id) => {
  const x = r.find((x) => x.model === m && x.task === id);
  return x ? (x.pass ? "✓" : "✗") : "–";
};

let s = "# mun local model scorecard: before and after\n\n";
s += "| model | tool tasks before | tool tasks after | router before | router after | avg time per task after |\n|---|---|---|---|---|---|\n";
for (const m of models) s += `| ${m} | ${count(b, m, false)} | ${count(a, m, false)} | ${count(b, m, true)} | ${count(a, m, true)} | ${secs(a, m)} |\n`;
s += `\n## Per task (before → after)\n\n| task | ${models.join(" | ")} |\n|---|${models.map(() => "---").join("|")}|\n`;
for (const id of [...new Set(b.concat(a).map((x) => x.task))]) s += `| ${id} | ${models.map((m) => `${mark(b, m, id)} → ${mark(a, m, id)}`).join(" | ")} |\n`;
process.stdout.write(s);
