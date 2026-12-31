const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const ease = (k) => 1 - (1 - k) ** 3;
const hash = (n) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const drift = (x) => {
  const i = Math.floor(x);
  const k = x - i;
  return hash(i) + (hash(i + 1) - hash(i)) * k * k * (3 - 2 * k);
};
const spike = (x) => {
  const k = x - Math.floor(x);
  return (k < 0.72 ? k / 0.72 : (1 - k) / 0.28) * (0.45 + hash(Math.floor(x)) * 0.75);
};

// aura
function outline({ x, y, w, h }, size, rise, t, seed) {
  const list = [];
  const step = 5;
  const gap = clamp(w / 14, 14, 44);
  for (let v = 0; v <= h; v += step) {
    const up = spike((v + t * 190) / 26 + seed);
    list.push([x - size * (0.35 + up * 0.75), y + h - v + 4 - up * 5]);
  }
  for (let u = 0; u <= w; u += 4) {
    const edge = Math.sin((u / w) * Math.PI) ** 0.3;
    const lean = Math.sin(t * 5 + u * 0.03 + seed) * 4;
    const tall = spike((u + lean) / gap + Math.floor(t * 9) * 0.37 + seed * 3) * (0.35 + drift(u / 60 + t * 2.4 + seed) * 0.95);
    list.push([x + u + lean, y - size * 0.35 - rise * tall * (0.4 + edge * 0.6)]);
  }
  for (let v = 0; v <= h; v += step) {
    const up = spike((h - v + t * 210) / 24 + seed + 5);
    list.push([x + w + size * (0.35 + up * 0.75), y + v + 4 - up * 5]);
  }
  for (let u = w; u >= 0; u -= 8) list.push([x + u, y + h + size * (0.25 + spike((u + t * 40) / 22 + seed) * 0.3)]);
  return list;
}

export function aura(g, box, hue, power, t, dark, seed = 0) {
  const base = clamp(box.h * 0.32, 7, 15);
  const layers = dark
    ? [[1.5, 1.35, `hsl(${hue} 95% 48% / .3)`], [1, 1, `hsl(${hue} 100% 58% / .62)`], [0.5, 0.55, `hsl(${(hue + 28) % 360} 100% 84% / .92)`]]
    : [[1.5, 1.35, `hsl(${hue} 95% 62% / .34)`], [1, 1, `hsl(${hue} 96% 54% / .72)`], [0.5, 0.55, `hsl(${(hue + 28) % 360} 100% 76% / .95)`]];
  const r = Math.min(box.r ?? 8, box.h / 2);
  for (const [i, [size, rise, color]] of layers.entries()) {
    g.beginPath();
    for (const [x, y] of outline(box, base * size * (0.7 + power * 0.5), (14 + power * 74) * rise, t + i * 0.13, seed + i * 7)) g.lineTo(x, y);
    g.closePath();
    g.roundRect(box.x, box.y, box.w, box.h, r);
    g.fillStyle = color;
    g.fill("evenodd");
  }
  if (power < 0.55) return;
  g.strokeStyle = `hsl(${(hue + 40) % 360} 100% ${dark ? 88 : 60}%)`;
  g.lineWidth = 1.6;
  for (let n = 0; n < Math.round(power * 4); n++) {
    const beat = Math.floor(t * 11 + n * 3.7);
    if (hash(beat + n * 31) > 0.45) continue;
    let x = box.x + hash(beat * 1.7 + n) * box.w;
    let y = box.y + 6;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 7; i++) {
      x += (hash(beat * 3.1 + i * 5 + n) - 0.5) * 34;
      y -= 6 + hash(beat + i * 9 + n) * (6 + power * 9);
      g.lineTo(x, y);
    }
    g.stroke();
  }
}

// lines
export function rush(g, w, h, k, seed, dark, hue, strong = 1) {
  const cx = w / 2;
  const cy = h / 2;
  const far = Math.hypot(w, h) * 0.56;
  const n = 130;
  g.globalAlpha = (1 - k) ** 0.7 * (dark ? 0.8 : 0.72);
  for (let i = 0; i < n; i++) {
    const a = ((i + hash(seed + i) * 0.9) / n) * TAU;
    const near = (0.62 + hash(seed * 3 + i * 7) * 0.32 - 0.16 * strong + k * 0.18);
    const half = (0.0024 + hash(seed + i * 13) * 0.0105) * strong;
    const rx = w * 0.62 * near;
    const ry = h * 0.66 * near;
    g.fillStyle = i % 5 ? (dark ? "#fff" : "#17101f") : `hsl(${hue} 100% ${dark ? 66 : 50}%)`;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    g.lineTo(cx + Math.cos(a - half) * far * 1.2, cy + Math.sin(a - half) * far * 1.2);
    g.lineTo(cx + Math.cos(a + half) * far * 1.2, cy + Math.sin(a + half) * far * 1.2);
    g.fill();
  }
  g.globalAlpha = 1;
}

export function cracks(w, h, seed) {
  const x = w * (0.45 + hash(seed) * 0.25);
  const y = h * (0.35 + hash(seed + 1) * 0.25);
  const arms = Array.from({ length: 13 }, (_, i) => {
    const a = ((i + hash(seed + i * 3) * 0.8) / 13) * TAU;
    const list = [[x, y]];
    let r = 0;
    for (let j = 0; j < 6; j++) {
      r += 34 + hash(seed + i * 11 + j) * w * 0.09;
      const b = a + (hash(seed + i * 17 + j * 5) - 0.5) * 0.36;
      list.push([x + Math.cos(b) * r, y + Math.sin(b) * r]);
    }
    return list;
  });
  return arms;
}

export function shatter(g, arms, k, dark) {
  const show = ease(clamp(k * 5));
  g.globalAlpha = 1 - clamp((k - 0.55) / 0.45);
  for (const [wide, color] of [[7, "hsl(352 95% 55% / .75)"], [2.4, dark ? "#fff" : "#2a0a14"]]) {
    g.strokeStyle = color;
    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      const next = arms[(i + 1) % arms.length];
      const n = Math.max(2, Math.round(arm.length * show));
      for (let j = 1; j < n; j++) {
        g.lineWidth = wide * (1 - j / 7);
        g.beginPath();
        g.moveTo(...arm[j - 1]);
        g.lineTo(...arm[j]);
        if (j < 4 && (i + j) % 3) g.lineTo(...next[j]);
        g.stroke();
      }
    }
  }
  g.globalAlpha = 1;
}

export function ring(g, x, y, r, k, hue) {
  const now = r * ease(k);
  g.globalAlpha = 1 - k;
  for (const [q, wide, color] of [[1, 26, `hsl(${hue} 100% 60%)`], [0.96, 9, "#fff"]]) {
    g.lineWidth = Math.max(1, wide * (1 - k));
    g.strokeStyle = color;
    g.beginPath();
    g.ellipse(x, y, now * q, now * q * 0.62, 0, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;
}

export function shards(x0, y0, x1, y1, n) {
  return Array.from({ length: n }, () => {
    const k = Math.random();
    const a = Math.atan2(y1 - y0, x1 - x0) + (Math.random() > 0.5 ? 1 : -1) * (Math.PI / 2) + (Math.random() - 0.5) * 1.1;
    const v = 160 + Math.random() * 820;
    return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + Math.random() * 0.7, s: 2 + Math.random() * 5, turn: Math.random() * 6, hot: Math.random() > 0.5 };
  });
}

export function spark(g, b, hue) {
  const a = Math.atan2(b.vy, b.vx);
  const len = b.s * (2 + Math.hypot(b.vx, b.vy) / 130);
  g.fillStyle = b.hot ? "#fff" : `hsl(${hue} 100% 64%)`;
  g.beginPath();
  g.moveTo(b.x + Math.cos(a) * len, b.y + Math.sin(a) * len);
  g.lineTo(b.x - Math.sin(a) * b.s * 0.4, b.y + Math.cos(a) * b.s * 0.4);
  g.lineTo(b.x - Math.cos(a) * len, b.y - Math.sin(a) * len);
  g.lineTo(b.x + Math.sin(a) * b.s * 0.4, b.y - Math.cos(a) * b.s * 0.4);
  g.fill();
}
