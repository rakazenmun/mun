const FRAME = 0.02;

// a long talk is written part by part. a part ends in the middle of a pause, or at its quietest spot once it gets too long
// it only looks at the next part, since a slow computer can be minutes behind and the model breaks on a part that long
export function cut(x, rate, { min = 6, pause = 0.8, most = 24 } = {}) {
  const step = Math.round(rate * FRAME);
  const n = Math.min(Math.floor(x.length / step), Math.round(most / FRAME));
  if (n * FRAME < min) return 0;
  const loud = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = i * step; k < (i + 1) * step; k++) sum += x[k] * x[k];
    loud[i] = Math.sqrt(sum / step);
  }
  const by = Float32Array.from(loud).sort();
  const low = by[Math.floor(n * 0.1)];
  const line = low + (by[Math.floor(n * 0.9)] - low) * 0.15;
  let end = n;
  for (let i = n - 1; i >= min / FRAME; i--) {
    if (loud[i] > line) end = i;
    else if ((end - i) * FRAME >= pause) return Math.round((i + (pause / FRAME) / 2) * step);
  }
  if (n * FRAME < most) return 0;
  const wide = 15;
  let best = n - wide;
  let least = Infinity;
  for (let i = Math.round(n * 0.6); i < n - wide; i++) {
    let sum = 0;
    for (let k = i; k < i + wide; k++) sum += loud[k];
    if (sum < least) [least, best] = [sum, i];
  }
  return (best + (wide >> 1)) * step;
}
