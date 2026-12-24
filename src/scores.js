import { all, merged } from "./jobs.js";

export const FEW = 5;
const SURE = 0.9;
const AGAINST = 0.35;
const CHEAPER = 2;
const GRID = 400;

const keyOf = (b) => [b.provider, b.host, b.model, b.helper].join("\n");
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

function curve(k, n) {
  const y = Array.from({ length: GRID }, (_, i) => k * Math.log((i + 0.5) / GRID) + (n - k) * Math.log(1 - (i + 0.5) / GRID));
  const top = Math.max(...y);
  const e = y.map((v) => Math.exp(v - top));
  const sum = e.reduce((p, q) => p + q, 0);
  return e.map((v) => v / sum);
}

export function ahead(a, an, b, bn) {
  const x = curve(a, an);
  let below = 0;
  let out = 0;
  curve(b, bn).forEach((v, i) => {
    out += x[i] * (below + v / 2);
    below += v;
  });
  return out;
}

export const mostly = (won, lost) => curve(won, won + lost).slice(GRID / 2).reduce((a, b) => a + b, 0);

function counts(j) {
  if (j.race) return j.won !== undefined;
  return (j.changed || !!j.test) && (j.state === "done" || !!j.undone);
}

const waits = (j) => !!j.git && !j.kept && !j.undone && !!j.changed;

function rowOf(b, jobs) {
  const { provider, host, model, helper } = b;
  const solo = jobs.filter((j) => !j.race && j.changed);
  const judged = solo.filter((j) => !waits(j));
  const raced = jobs.filter((j) => j.race);
  const tested = jobs.filter((j) => j.test);
  const paid = jobs.filter((j) => j.by[0].pay === "paid");
  const pay = ["paid", "unknown", "plan", "free"].find((p) => jobs.some((j) => j.by[0].pay === p));
  return {
    key: keyOf(b), provider, host, model, helper,
    jobs: jobs.length,
    kept: judged.filter((j) => !j.undone).length, judged: judged.length, waiting: solo.length - judged.length,
    passed: tested.filter((j) => j.test === "pass").length, tested: tested.length,
    won: raced.filter((j) => j.won && !j.undone).length, raced: raced.length,
    pay, cost: pay === "paid" ? mean(paid.map((j) => j.by[0].cost)) : null,
    tokens: mean(jobs.map((j) => j.by[0].input + j.by[0].output).filter(Boolean)),
    ms: mean(jobs.map((j) => j.ms).filter(Boolean)),
  };
}

function faceOffs(jobs) {
  const wins = {};
  for (const w of jobs.filter((j) => j.race && j.won && !j.undone)) for (const l of jobs) {
    if (l.race !== w.race || l === w) continue;
    const id = `${keyOf(w.by[0])}\0${keyOf(l.by[0])}`;
    wins[id] = (wins[id] || 0) + 1;
  }
  return (a, b) => wins[`${a.key}\0${b.key}`] || 0;
}

function beats(a, b, wins) {
  const [w, l] = [wins(a, b), wins(b, a)];
  const looks = [
    [a.judged && b.judged, Math.min(a.judged, b.judged), () => ahead(a.kept, a.judged, b.kept, b.judged)],
    [a.tested && b.tested, Math.min(a.tested, b.tested), () => ahead(a.passed, a.tested, b.passed, b.tested)],
    [w + l, w + l, () => mostly(w, l)],
  ].filter(([any]) => any).map(([, n, p]) => [n, p()]);
  return looks.some(([n, p]) => n >= FEW && p >= SURE) && looks.every(([, p]) => p >= AGAINST);
}

const price = (r) => (r.pay === "free" ? 0 : r.pay === "paid" ? r.cost : null);

export function score(list) {
  const jobs = list.filter(counts);
  const clean = jobs.filter((j) => j.by.length === 1);
  const keys = [...new Set(clean.map((j) => keyOf(j.by[0])))];
  const rows = keys.map((k) => clean.filter((j) => keyOf(j.by[0]) === k)).map((g) => rowOf(g[0].by[0], g));
  const wins = faceOffs(clean);
  const rate = (r) => (r.kept + r.won + 1) / (r.judged + r.raced + 2);
  const ready = rows.filter((r) => r.jobs >= FEW);
  const lead = (r) => ready.filter((x) => beats(r, x, wins)).length - ready.filter((x) => beats(x, r, wins)).length;
  const order = new Map(ready.map((r) => [r, lead(r)]));
  ready.sort((a, b) => order.get(b) - order.get(a) || rate(b) - rate(a) || b.jobs - a.jobs);
  const best = ready.length > 1 && ready.find((a) => ready.every((b) => a === b || beats(a, b, wins)));
  for (const r of ready) {
    if (r === best) r.best = true;
    const cost = price(r);
    const other = cost && ready.find((x) => x !== r && price(x) !== null && cost >= price(x) * CHEAPER && !beats(r, x, wins));
    if (other) r.over = { key: other.key, times: price(other) ? cost / price(other) : 0, worse: beats(other, r, wins) };
  }
  const top = ready.filter((r) => !ready.some((x) => beats(x, r, wins)));
  return {
    few: FEW,
    rows: [...ready, ...rows.filter((r) => r.jobs < FEW).sort((a, b) => b.jobs - a.jobs)],
    best: best?.key || "",
    top: ready.length > 1 && !best ? top.map((r) => r.key) : [],
    mixed: jobs.filter((j) => j.by.length > 1).length,
  };
}

export async function view() {
  await merged();
  return score(all());
}
