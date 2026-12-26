export const LIMIT = 4e6;

export function steps(x, y) {
  let top = 0;
  while (top < x.length && top < y.length && x[top] === y[top]) top++;
  let end = 0;
  while (end < x.length - top && end < y.length - top && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const xs = x.slice(top, x.length - end);
  const ys = y.slice(top, y.length - end);
  const n = xs.length;
  const m = ys.length;
  if ((n + 1) * (m + 1) > LIMIT) return null;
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
