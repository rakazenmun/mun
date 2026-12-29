export const LIMIT = 4e6;

function apart(x, y) {
  const once = (list) => {
    const at = new Map();
    list.forEach((l, i) => at.set(l, at.has(l) ? -1 : i));
    return at;
  };
  const [a, b] = [once(x), once(y)];
  const tops = [];
  const best = [];
  for (const [l, i] of a) {
    const j = i < 0 ? -1 : b.get(l) ?? -1;
    if (j < 0) continue;
    let lo = 0;
    let hi = tops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (best[tops[mid]].j < j) lo = mid + 1;
      else hi = mid;
    }
    best.push({ i, j, last: lo ? tops[lo - 1] : -1 });
    tops[lo] = best.length - 1;
  }
  const out = [];
  for (let k = tops.at(-1) ?? -1; k >= 0; k = best[k].last) out.push(best[k]);
  return out.reverse();
}

function parts(x, y) {
  const cuts = apart(x, y);
  if (!cuts.length) return null;
  const out = [];
  let i = 0;
  let j = 0;
  for (const c of [...cuts, { i: x.length, j: y.length }]) {
    const ops = steps(x.slice(i, c.i), y.slice(j, c.j));
    if (!ops) return null;
    for (const [t, text, a, b] of ops) out.push([t, text, a && a + i, b && b + j]);
    if (c.i < x.length) out.push([" ", x[c.i], c.i + 1, c.j + 1]);
    i = c.i + 1;
    j = c.j + 1;
  }
  return out;
}

export function steps(x, y) {
  let top = 0;
  while (top < x.length && top < y.length && x[top] === y[top]) top++;
  let end = 0;
  while (end < x.length - top && end < y.length - top && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const xs = x.slice(top, x.length - end);
  const ys = y.slice(top, y.length - end);
  const n = xs.length;
  const m = ys.length;
  if ((n + 1) * (m + 1) > LIMIT) {
    const mid = parts(xs, ys);
    const same = (i, j) => [" ", x[i], i + 1, j + 1];
    return mid && [...x.slice(0, top).map((_, k) => same(k, k)), ...mid.map(([t, text, a, b]) => [t, text, a && a + top, b && b + top]), ...x.slice(x.length - end).map((_, k) => same(x.length - end + k, y.length - end + k))];
  }
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = xs[i] === ys[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const ops = [];
  for (let k = 0; k < top; k++) ops.push([" ", x[k], k + 1, k + 1]);
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) ops.push([" ", xs[i++], top + i, top + ++j]);
    else if (i < n && (j === m || t[(i + 1) * w + j] >= t[i * w + j + 1])) ops.push(["-", xs[i++], top + i, null]);
    else ops.push(["+", ys[j++], null, top + j]);
  }
  for (let k = 0; k < end; k++) ops.push([" ", x[x.length - end + k], x.length - end + k + 1, y.length - end + k + 1]);
  return ops;
}

export function diff(a, b, near = 3) {
  const x = a === "" ? [] : a.replace(/\n$/, "").split("\n");
  const y = b === "" ? [] : b.replace(/\n$/, "").split("\n");
  const ops = steps(x, y);
  if (!ops) return null;
  const keep = ops.map(() => false);
  ops.forEach((o, k) => {
    if (o[0] === " ") return;
    for (let s = Math.max(0, k - near); s <= Math.min(ops.length - 1, k + near); s++) keep[s] = true;
  });
  const out = [];
  ops.forEach((o, k) => {
    if (keep[k]) out.push({ t: o[0], text: o[1], a: o[2], b: o[3] });
    else if (keep[k - 1] || (k === 0 && !keep[0])) out.push({ t: "gap" });
  });
  if (out[0]?.t === "gap" && out.length === 1) return [];
  return out;
}
