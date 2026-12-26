import { steps } from "../diff.js";

export const WIDE = 47;
const rows = (text) => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const flat = (row) => row.trim().replace(/\s+/g, " ");
const solid = (row) => /[\p{L}\p{N}_]/u.test(row) && flat(row).length > 1;

// read
const isMark = (row, c) => row.startsWith(c.repeat(WIDE)) && /^(?: .*)?\r?\n?$/.test(row.slice(WIDE));

function near(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

// both sides can start or end with the same lines, and those are no clash. in two added blocks that's often
// just a bracket or a blank line, and each block needs its own
function trimmed({ mine, start, theirs }) {
  if (!start.length) return [[], { mine, start, theirs }, []];
  const top = near(mine, theirs);
  const end = near(mine.slice(top).reverse(), theirs.slice(top).reverse());
  const cut = (l) => l.slice(top, l.length - end);
  const old = near(start, mine.slice(0, top));
  const low = near(start.slice(old).reverse(), end ? mine.slice(-end).reverse() : []);
  return [mine.slice(0, top), { mine: cut(mine), start: start.slice(old, start.length - low), theirs: cut(theirs) }, end ? mine.slice(-end) : []];
}

// two new files with one name have no old version, so every line they share would count as a clash.
// two blocks added in one spot only share a blank line or a bracket, and taking those apart mixes them up
function split(c) {
  const ops = c.start.length ? null : steps(c.mine, c.theirs);
  const same = (ops || []).filter(([t, row]) => t === " " && solid(row)).length;
  if (!ops || same * 2 < Math.max(c.mine.filter(solid).length, c.theirs.filter(solid).length)) return [c];
  const out = [];
  for (const [t, row] of ops) {
    const last = out.at(-1);
    if (t === " ") last?.same ? last.same.push(row) : out.push({ same: [row] });
    else {
      const at = last?.same || !last ? (out.push({ mine: [], start: [], theirs: [] }), out.at(-1)) : last;
      at[t === "-" ? "mine" : "theirs"].push(row);
    }
  }
  return out;
}

export function read(text) {
  const all = [];
  let same = [];
  let c = null;
  let side = "";
  const push = () => same.length && all.push({ same });
  const whole = isMark(rows(text)[0] || "", "<") && isMark(rows(text).at(-1), ">");
  for (const row of rows(text)) {
    if (!c && isMark(row, "<")) [c, side] = [{ mine: [], start: [], theirs: [] }, "mine"];
    else if (c && side === "mine" && isMark(row, "|")) side = "start";
    else if (c && side !== "theirs" && isMark(row, "=")) side = "theirs";
    else if (c && side === "theirs" && isMark(row, ">")) {
      const [top, mid, end] = trimmed(c);
      same.push(...top);
      push();
      if (mid.mine.length || mid.theirs.length) all.push(...(whole ? split(mid) : [mid]));
      same = end;
      c = null;
    } else (c ? c[side] : same).push(row);
  }
  push();
  const out = [];
  for (const p of all) {
    if (p.same && out.at(-1)?.same) out.at(-1).same.push(...p.same);
    else out.push(p);
  }
  let n = 0;
  return out.map((p) => (p.same ? { same: p.same.join("") } : { n: ++n, mine: p.mine.join(""), start: p.start.join(""), theirs: p.theirs.join("") }));
}

export const clashes = (parts) => parts.filter((p) => p.n);

// write
const ended = (text) => (text && !text.endsWith("\n") ? `${text}\n` : text);

export const sideOf = (c, how) => {
  if (how === "both") return ended(c.mine) + c.theirs;
  if (how === "swap") return ended(c.theirs) + c.mine;
  if (how === "fit") return fit(c);
  return { mine: c.mine, theirs: c.theirs, start: c.start, made: c.made, own: c.own }[how] ?? null;
};

const pieces = (text) => text.match(/\s+|[\p{L}\p{N}_]*\p{N}[\p{L}\p{N}_]*(?:[.-][\p{L}\p{N}_]+)*|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];

function hunks(start, side) {
  const ops = steps(start, pieces(side));
  const out = [];
  let at = 0;
  let h = null;
  for (const [t, w] of ops || []) {
    if (t === " ") (at++, (h = null));
    else {
      if (!h) out.push((h = { at, cut: 0, add: "" }));
      if (t === "-") (h.cut++, at++);
      else h.add += w;
    }
  }
  return ops && out;
}

// both changes in one, word by word, or null when they touch. 1.4 counts as one word, so 1.5 and 2.4 never make 2.5
export function fit(c) {
  if (!c.start || !c.mine || !c.theirs || c.start.length > 20000) return null;
  const start = pieces(c.start);
  const [a, b] = [hunks(start, c.mine), hunks(start, c.theirs)];
  if (!a || !b) return null;
  // the same word put in twice, each side in its own place
  const bare = (h) => h.add.replace(/[^\p{L}\p{N}]/gu, "");
  if (a.some((x) => bare(x).length > 2 && b.some((y) => bare(x) === bare(y) && (x.at !== y.at || x.cut !== y.cut || x.add !== y.add)))) return null;
  const out = [];
  let at = 0;
  let last = "";
  for (const h of [...a.map((h) => ({ ...h, by: "a" })), ...b.map((h) => ({ ...h, by: "b" }))].sort((x, y) => x.at - y.at || x.cut - y.cut)) {
    const twin = [a, b].every((l) => l.some((x) => x.at === h.at && x.cut === h.cut && x.add === h.add));
    if (twin && h.by === "b") continue;
    const between = start.slice(at, h.at);
    if (h.at < at || (last && last !== h.by && !twin && !between.some((w) => w.trim() || w.includes("\n")))) return null;
    out.push(...between, h.add);
    at = h.at + h.cut;
    last = twin ? "" : h.by;
  }
  return out.join("") + start.slice(at).join("");
}

export const chosen = (c) => (c.pick ? sideOf(c, c.pick) : null);

export function marked(c, names) {
  const br = /\r\n/.test(c.mine + c.theirs) ? "\r\n" : "\n";
  return `<<<<<<< ${c.n} ${names.mine}${br}${ended(c.mine)}||||||| ${c.n} before${br}${ended(c.start)}=======${br}${ended(c.theirs)}>>>>>>> ${c.n} ${names.theirs}${br}`;
}

export const compose = (parts, names) => parts.map((p) => p.same ?? chosen(p) ?? marked(p, names)).join("");

// an agent can go on changing a file after its clashes are settled, so work out again which lines belong to which
export function place(parts, text, names) {
  const old = parts.flatMap((p, i) => rows(p.same ?? chosen(p) ?? marked(p, names)).map((row) => [row, i]));
  const now = rows(text);
  const ops = steps(old.map(([row]) => row), now);
  if (!ops) return null;
  const out = parts.map(() => []);
  const clash = (i) => parts[i]?.n;
  let last = 0;
  for (let k = 0; k < ops.length; ) {
    if (ops[k][0] === " ") {
      last = old[ops[k][2] - 1][1];
      out[last].push(ops[k++][1]);
      continue;
    }
    const gone = [];
    const fresh = [];
    for (; k < ops.length && ops[k][0] !== " "; k++) ops[k][0] === "-" ? gone.push(old[ops[k][2] - 1][1]) : fresh.push(ops[k][1]);
    const next = k < ops.length ? old[ops[k][2] - 1][1] : parts.length - 1;
    const between = Array.from({ length: next - last + 1 }, (_, i) => last + i);
    const to = gone.find(clash) ?? (clash(last) ? last : clash(next) ? next : between.find(clash)) ?? last;
    out[to].push(...fresh);
  }
  return parts.map((p, i) => {
    const got = out[i].join("");
    if (!p.n) return got === p.same ? p : { same: got, was: p.was ?? p.same };
    if (got === (chosen(p) ?? marked(p, names))) return p;
    return left(got) ? { ...p, pick: "" } : { ...p, made: got, pick: "made", yours: false, doubt: doubt(p, "made", got) || (p.yours ? "again" : "") };
  });
}

export const left = (text) => /^(?:<{7}|>{7}|\|{7}) \d+ /m.test(text);

export const outside = (parts) => parts.some((p) => p.was !== undefined);

// what was chosen, read from the lines and not from what the agent says about them
const added = (side, start) => {
  const old = new Set(rows(start).map(flat));
  return rows(side).filter((r) => solid(r) && !old.has(flat(r)));
};

export function facts(c, text, whole) {
  const is = (how) => text === sideOf(c, how) || rows(text).map(flat).join("\n") === rows(sideOf(c, how) || "").map(flat).join("\n");
  const how = ["mine", "theirs", "both", "swap", "start"].find(is) || (rows(text).some(solid) ? "mix" : "none");
  const here = new Set(rows(whole).map(flat));
  const lost = (side) => added(side, c.start).filter((r) => !here.has(flat(r)));
  const known = new Set(rows(c.mine + ended(c.start) + c.theirs).map(flat));
  const kept = new Set(rows(text).map(flat));
  const gone = (side, other) => {
    const has = new Set(rows(side).map(flat));
    const stays = new Set(rows(other).map(flat));
    return rows(c.start).filter((r) => solid(r) && !has.has(flat(r)) && stays.has(flat(r)) && kept.has(flat(r)));
  };
  return { how, lost: { mine: lost(c.mine), theirs: lost(c.theirs) }, back: { mine: gone(c.mine, c.theirs), theirs: gone(c.theirs, c.mine) }, fresh: rows(text).filter((r) => solid(r) && !known.has(flat(r))) };
}

const counts = (text) => {
  const out = new Map();
  for (const w of text.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) || []) out.set(w, (out.get(w) || 0) + 1);
  return out;
};

// true when every word a side put in or took out shows in the result, and nothing else changed
function keepsAll(c, text) {
  const [start, mine, theirs, now] = [c.start, c.mine, c.theirs, text].map(counts);
  return [...new Set([start, mine, theirs, now].flatMap((m) => [...m.keys()]))].every((w) => {
    const by = (m) => (m.get(w) || 0) - (start.get(w) || 0);
    const [a, b, n] = [by(mine), by(theirs), by(now)];
    const least = a > 0 && b > 0 ? Math.max(a, b) : a + b;
    const most = a < 0 && b < 0 ? Math.min(a, b) : a + b;
    return n >= least && n <= most;
  });
}

const common = /^(export|default|import|from|const|let|var|function|async|await|return|def|class|public|private|static|void|new|if|else|for|in|of|end|the|a|to)$/;
const names = (row) => (row.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || []).filter((w) => !common.test(w));

function alike(x, y) {
  const left = [...y];
  const same = x.filter((w) => left.includes(w) && left.splice(left.indexOf(w), 1)).length;
  return same > 0 && (2 * same) / (x.length + y.length) >= 0.6;
}

function pairs(a, b) {
  const [x, y] = [a, b].map((l) => l.map(names));
  return x.some((p) => y.some((q) => alike(p, q)));
}

// a choice only counts as settled when nothing got lost. two lines that look alike are often two versions of one line
export function doubt(c, pick, text) {
  const all = fit(c);
  if (all !== null && rows(text).map(flat).join("\n") === rows(all).map(flat).join("\n")) return "";
  if (pick === "made" || !keepsAll(c, text)) return "lost";
  if (!["both", "swap"].includes(pick)) return "";
  const [a, b] = [c.mine, c.theirs].map((t) => rows(t).filter(solid));
  const had = new Set([...a, ...b].map(flat));
  if (rows(c.start).some((r) => solid(r) && !had.has(flat(r)))) return "alike";
  return a.length * b.length > 1e5 || pairs(a, b) ? "alike" : "";
}
