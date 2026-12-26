const kinds = [[1, 16, 10, 1, 0], [2, 28, 16, 1, 0], [3, 44, 26, 1, 0], [4, 32, 18, 2, 0], [5, 43, 24, 2, 0], [6, 27, 16, 4, 0], [6, 68, 18, 2, 1]];

const exp = [];
const log = [];
for (let i = 0, x = 1; i < 255; i++) {
  exp[i] = exp[i + 255] = x;
  log[x] = i;
  x = x & 128 ? (x << 1) ^ 285 : x << 1;
}
const times = (a, b) => (a && b ? exp[log[a] + log[b]] : 0);

function fix(data, size) {
  let g = [1];
  for (let i = 0; i < size; i++) g = [...g, 0].map((v, j) => v ^ times(g[j - 1] || 0, exp[i]));
  const out = [...data, ...Array(size).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const v = out[i];
    if (v) g.forEach((c, j) => (out[i + j] ^= times(c, v)));
  }
  return out.slice(data.length);
}

function words(bytes, [, each, ec, blocks]) {
  const most = each * blocks;
  const bits = [4, bytes.length].map((v, i) => v.toString(2).padStart(i ? 8 : 4, "0")).join("") + [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("") + "0000";
  const data = bits.slice(0, most * 8).match(/.{1,8}/g).map((b) => parseInt(b.padEnd(8, "0"), 2));
  for (let i = 0; data.length < most; i++) data.push(i % 2 ? 17 : 236);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * each, (i + 1) * each));
  const weave = (list) => list[0].flatMap((_, i) => list.map((p) => p[i]));
  return [...weave(parts), ...weave(parts.map((p) => fix(p, ec)))];
}

const masks = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

function bad(m) {
  const n = m.length;
  let sum = 0;
  for (const rows of [m, m[0].map((_, x) => m.map((r) => r[x]))]) for (const r of rows) {
    const s = r.map(Number).join("");
    for (const run of s.match(/0{5,}|1{5,}/g) || []) sum += run.length - 2;
    sum += 40 * [...s.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) if (m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) sum += 3;
  return sum + 10 * Math.floor(Math.abs(m.flat().filter(Boolean).length / (n * n) - 0.5) * 20);
}

export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  const kind = kinds.find(([, each, , blocks]) => bytes.length + 2 <= each * blocks);
  if (!kind) return null;
  const n = 17 + 4 * kind[0];
  const m = Array.from({ length: n }, () => Array(n).fill(null));
  const put = (x, y, v) => x >= 0 && y >= 0 && x < n && y < n && (m[y][x] = !!v);
  const ring = (cx, cy, r, on) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) put(cx + x, cy + y, on.includes(Math.max(Math.abs(x), Math.abs(y))));
  };
  for (let i = 0; i < n; i++) put(6, i, i % 2 === 0), put(i, 6, i % 2 === 0);
  for (const [x, y] of [[3, 3], [n - 4, 3], [3, n - 4]]) ring(x, y, 4, [0, 1, 3]);
  if (kind[0] > 1) ring(n - 7, n - 7, 2, [0, 2]);
  const facts = (mask) => {
    const head = (kind[4] << 3) | mask;
    let rest = head << 10;
    for (let i = 14; i >= 10; i--) if (rest & (1 << i)) rest ^= 1335 << (i - 10);
    const all = ((head << 10) | rest) ^ 21522;
    for (let i = 0; i < 15; i++) {
      const v = (all >> i) & 1;
      put(8, i < 6 ? i : i < 8 ? i + 1 : n - 15 + i, v);
      put(i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i, 8, v);
    }
    put(8, n - 8, 1);
  };
  facts(0);
  const free = [];
  for (let x = n - 1, up = true; x > 0; x -= 2, up = !up) {
    if (x === 6) x--;
    for (let i = 0; i < n; i++) for (const c of [x, x - 1]) {
      const y = up ? n - 1 - i : i;
      if (m[y][c] === null) free.push([c, y]);
    }
  }
  const bits = words(bytes, kind).map((b) => b.toString(2).padStart(8, "0")).join("");
  const draw = (mask) => {
    free.forEach(([x, y], i) => put(x, y, (bits[i] === "1") !== (masks[mask](x, y) === 0)));
    facts(mask);
    return bad(m);
  };
  const costs = masks.map((_, i) => draw(i));
  draw(costs.indexOf(Math.min(...costs)));
  return m;
}

export function qrSvg(text) {
  const m = qr(text);
  if (!m) return "";
  const n = m.length + 8;
  const d = m.flatMap((r, y) => r.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="QR code of the link"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
}

export function qrText(text) {
  const m = qr(text);
  if (!m) return "";
  const at = (x, y) => !!m[y]?.[x];
  const rows = [];
  for (let y = -2; y < m.length + 2; y += 2) rows.push(Array.from({ length: m.length + 4 }, (_, x) => ["█", "▀", "▄", " "][at(x - 2, y) * 2 + at(x - 2, y + 1)]).join(""));
  return rows.join("\n");
}
