const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, k) => a + (b - a) * k;
export const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// color
export function hsl(h, s, l, a = 255) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - ((s / 100) * Math.min(l, 100 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) / 100;
    return Math.round(c * 255);
  };
  return ((a << 24) | (f(4) << 16) | (f(8) << 8) | f(0)) >>> 0;
}
const toward = (h, to, k) => (h + ((((to - h) % 360) + 540) % 360 - 180) * k + 360) % 360;
export const ramp = (h, s = 62, lo = 20, hi = 80) => [0, 1, 2, 3, 4].map((i) => hsl(i < 2 ? toward(h, 265, (2 - i) * 0.12) : toward(h, 55, (i - 2) * 0.12), s + (i === 4 ? 12 : 0), mix(lo, hi, i / 4)));
export const css = (c) => `rgb(${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255})`;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);
const grain = (x, y) => bayer[(y & 3) * 4 + (x & 3)];
const INK = hsl(262, 38, 11);
const WHITE = hsl(0, 0, 100);

// pixels
export function pad(w, h) {
  const img = new ImageData(w, h);
  const px = new Uint32Array(img.data.buffer);
  const set = (x, y, c) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = c;
  };
  const p = {
    w, h, img, px, set,
    clear: () => (px.fill(0), p),
    ball(x, y, rx, ry, tones, turn = 0, rough = 0.6) {
      const r = Math.max(rx, ry) + 1;
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) {
        const u = ((i - x) * c + (j - y) * s) / rx;
        const v = ((j - y) * c - (i - x) * s) / ry;
        const d = u * u + v * v;
        if (d > 1) continue;
        const nx = u * c - v * s;
        const ny = u * s + v * c;
        const light = 0.5 - nx * 0.28 - ny * 0.42 + Math.sqrt(1 - d) * 0.14;
        set(i, j, tones[clamp(Math.floor(light * tones.length + grain(i, j) * rough), 0, tones.length - 1)]);
      }
      return p;
    },
    limb(list, a, b, c) {
      for (let n = 1; n < list.length; n++) {
        const [x0, y0] = list[n - 1];
        const [x1, y1] = list[n];
        const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5) + 1;
        for (let i = 0; i <= steps; i++) {
          const k = i / steps;
          const r = mix(a, b, (n - 1 + k) / (list.length - 1)) / 2;
          const x = mix(x0, x1, k);
          const y = mix(y0, y1, k);
          for (let v = -r; v <= r; v += 0.9) for (let u = -r; u <= r; u += 0.9) if (u * u + v * v <= r * r + 0.2) set(x + u, y + v, c);
        }
      }
      return p;
    },
    poly(list, paint) {
      const xs = list.map((q) => q[0]);
      const ys = list.map((q) => q[1]);
      for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) {
        let inside = false;
        for (let i = 0, j = list.length - 1; i < list.length; j = i++) {
          const [ax, ay] = list[i];
          const [bx, by] = list[j];
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        }
        if (inside) set(x, y, typeof paint === "function" ? paint(x, y) : paint);
      }
      return p;
    },
    edge(c = INK) {
      const old = px.slice();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (old[i]) continue;
        if ((x && old[i - 1]) || (x < w - 1 && old[i + 1]) || (y && old[i - w]) || (y < h - 1 && old[i + w])) px[i] = c;
      }
      return p;
    },
    flat(c) {
      for (let i = 0; i < px.length; i++) if (px[i]) px[i] = c;
      return p;
    },
  };
  return p;
}

const eye = (p, x, y, r, c, mad = 1) => {
  p.ball(x, y, r, r, [c, c, c, WHITE], 0, 0.2);
  p.set(x - 1, y - 1, WHITE);
  if (mad) p.limb([[x - r - 1, y - r - 0.5], [x + r + 1, y - r * 0.2 - 1]], 1, 1, INK);
};

// bugs
export const BUG = { w: 92, h: 82, x: 46, y: 76 };
const walk = (t, i, far = 1) => Math.sin(t * 5 + i * 1.9) * far;

const kinds = {
  beetle(p, m, s, t, bite) {
    const up = Math.sin(t * 2.4) * 1.2;
    const x = 52 - bite * 4;
    for (const [i, l] of [[-14, 20], [4, 22], [20, 24]].entries()) p.limb([[x + l[0], 58 + up], [x + l[0] + (i - 1) * 9 - 3, 60 + up / 2], [x + l[0] + (i - 1) * 12 - 6 + walk(t, i), 76]], 4, 2, s[0]);
    p.ball(x, 42 + up, 30, 25, m);
    p.limb([[x - 6, 18 + up], [x + 5, 30 + up], [x + 11, 48 + up], [x + 10, 64 + up]], 1, 1, m[0]);
    for (const [u, v, r] of [[-14, -8, 4], [16, -8, 5], [22, 8, 3], [-6, 10, 3]]) p.ball(x + u, 42 + up + v, r, r, s);
    p.ball(x - 27, 54 + up, 13, 12, m);
    p.limb([[x - 33, 46 + up], [x - 44, 34 + up - bite * 6], [x - 43, 20 + up - bite * 8], [x - 35, 13 + up - bite * 8]], 7, 2, s[2]);
    p.limb([[x - 36, 44 + up], [x - 43, 34 + up - bite * 6], [x - 42, 22 + up - bite * 8]], 2, 1, s[4]);
    p.limb([[x - 36, 60 + up], [x - 42, 64 + up + bite * 2], [x - 40, 68 + up]], 3, 1, s[3]);
    p.limb([[x - 28, 63 + up], [x - 30, 68 + up + bite * 2], [x - 35, 69 + up]], 3, 1, s[3]);
    p.edge();
    eye(p, x - 30, 52 + up, 3.4, hsl(48, 100, 60));
  },
  spider(p, m, s, t, bite) {
    const up = Math.sin(t * 2.8) * 1.6;
    const legs = (far) => {
      for (let i = 0; i < 4; i++) {
        const side = i < 2 ? -1 : 1;
        const o = i < 2 ? i : i - 2;
        const w = walk(t, i + (far ? 2.4 : 0), 2);
        const raise = i === 0 && !far ? bite * 22 : 0;
        const x = 40 + side * 5 + (far ? 5 : 0);
        p.limb([[x, 52 + up], [x + side * (15 + o * 7), 24 + o * 9 + up + w - raise], [x + side * (21 + o * 12) - raise * 0.6, 76 - (far ? 4 : 0) + Math.min(0, w) - raise]], far ? 3 : 4, 2, far ? m[0] : m[1]);
      }
    };
    legs(true);
    p.ball(59, 38 + up, 22, 20, m, -0.4);
    p.poly([[55, 22 + up], [63, 32 + up], [58, 38 + up], [66, 50 + up], [54, 40 + up], [58, 33 + up]], s[3]);
    p.ball(34, 52 + up, 15, 13, m);
    legs(false);
    p.limb([[28, 62 + up], [25, 68 + up + bite * 3]], 4, 1, s[4]);
    p.limb([[36, 63 + up], [36, 69 + up + bite * 3]], 4, 1, s[4]);
    p.edge();
    const red = hsl(352, 95, 58);
    eye(p, 27, 50 + up, 3.6, red, 0);
    eye(p, 37, 50 + up, 3.2, red, 0);
    for (const [x, y] of [[22, 45], [31, 43], [39, 43], [44, 48]]) p.ball(x, y + up, 1.6, 1.6, [red, red, WHITE], 0, 0);
  },
  moth(p, m, s, t, bite) {
    const up = Math.sin(t * 3) * 4 - 6;
    const f = 0.62 + Math.abs(Math.sin(t * 7)) * 0.38;
    const wing = (dir, tones) => {
      const x = 46 + dir * 6;
      p.ball(x + dir * 18 * f, 34 + up, 21 * f, 19, tones, dir * -0.5);
      p.ball(x + dir * 13 * f, 55 + up, 14 * f, 12, tones, dir * 0.6);
      p.ball(x + dir * 21 * f, 32 + up, 7.5 * f, 7.5, s);
      p.ball(x + dir * 21 * f, 32 + up, 3.4 * f, 3.4, [INK, INK, WHITE], 0, 0);
      p.ball(x + dir * 14 * f, 57 + up, 3.6 * f, 3.6, s);
    };
    wing(1, m);
    wing(-1, m);
    p.ball(46, 54 + up, 8, 15, s);
    for (let i = 0; i < 4; i++) p.limb([[39, 52 + i * 4 + up], [53, 52 + i * 4 + up]], 1, 1, s[1]);
    p.ball(46, 38 + up, 10, 9, s);
    p.ball(46, 30 + up + bite * 2, 9, 8, m);
    for (const d of [-1, 1]) {
      p.limb([[46 + d * 3, 24 + up], [46 + d * 8, 15 + up], [46 + d * 17, 11 + up]], 2, 1, s[3]);
      for (let i = 0; i < 4; i++) p.limb([[46 + d * (7 + i * 3), 17 - i * 2 + up], [46 + d * (6 + i * 3), 13 - i * 2 + up]], 1, 1, s[3]);
    }
    p.edge();
    const c = hsl(180, 95, 62);
    eye(p, 41, 30 + up, 3.4, c, 0);
    eye(p, 51, 30 + up, 3.4, c, 0);
    p.limb([[36, 25 + up], [44, 28 + up]], 2, 1, INK);
    p.limb([[56, 25 + up], [48, 28 + up]], 2, 1, INK);
  },
  wasp(p, m, s, t, bite) {
    const up = Math.sin(t * 3.4) * 3 - 4;
    const f = Math.sin(t * 40) > 0;
    const air = [hsl(200, 50, 60), hsl(200, 60, 76), hsl(195, 70, 88), WHITE];
    p.ball(58, 22 + up + (f ? 3 : 0), 23, 7, air, f ? -0.5 : -0.75);
    p.ball(64, 28 + up + (f ? 2 : 0), 17, 5, air, f ? -0.15 : -0.35);
    const tail = 22 * bite;
    for (let i = 0; i < 6; i++) {
      const k = i / 5;
      p.ball(56 + k * 20 - tail * k, 44 + up + k * 20 + Math.sin(k * 3) * 3, 13 - k * 8, 12 - k * 7, i % 2 ? [INK, INK, m[0], m[1]] : s);
    }
    p.limb([[74 - tail, 66 + up], [73 - tail * 1.5, 75 + up]], 3, 1, WHITE);
    p.ball(44, 38 + up, 12, 11, m);
    for (const [x, l] of [[38, -8], [44, -3], [50, 3]]) p.limb([[x, 47 + up], [x + l, 55 + up], [x + l - 2, 64 + up + walk(t, x)]], 3, 1, m[1]);
    p.ball(28, 36 + up, 13, 12, s);
    p.limb([[25, 26 + up], [18, 16 + up], [10, 17 + up]], 2, 1, m[1]);
    p.limb([[31, 25 + up], [28, 13 + up], [20, 11 + up]], 2, 1, m[1]);
    p.limb([[20, 44 + up], [15, 49 + up], [19, 52 + up]], 3, 1, m[2]);
    p.limb([[28, 47 + up], [26, 52 + up], [22, 52 + up]], 3, 1, m[2]);
    p.edge();
    p.ball(23, 35 + up, 4.5, 6.5, [INK, INK, hsl(350, 80, 40), hsl(350, 90, 62)], 0.3, 0.3);
    p.set(21, 32 + up, WHITE);
    p.limb([[17, 27 + up], [29, 32 + up]], 2, 1, INK);
  },
  crawler(p, m, s, t, bite) {
    const at = (i) => [20 + i * 6.8 + Math.sin(t * 2.4 + i * 0.7) * 1.5 - bite * (9 - i), i < 5 ? 26 + i * i * 2 + Math.sin(t * 2 + i) * 1.4 : 68 - Math.max(0, 6 - i) * 6];
    for (let i = 9; i >= 1; i--) {
      const [x, y] = at(i);
      const w = walk(t * 1.6, i, 2);
      if (i > 4) {
        p.limb([[x - 2, y + 4], [x - 6 + w, y + 6], [x - 6 + w * 1.6, 77]], 3, 1, s[2]);
        p.limb([[x + 2, y + 4], [x + 5 + w, y + 5], [x + 5 + w * 1.6, 76]], 3, 1, s[1]);
      } else {
        p.limb([[x - 6, y + 2], [x - 13, y - 1 + w], [x - 17, y + 6 + w]], 3, 1, s[2]);
        p.limb([[x + 7, y - 1], [x + 14, y - 6 + w], [x + 19, y - 1 + w]], 3, 1, s[1]);
      }
      p.ball(x, y, 10 - i * 0.35, 9.5 - i * 0.35, i % 2 ? m : m.slice(0, 4), 0.2);
      p.ball(x + 2, y - 4, 2.4, 2, s);
    }
    const [x, y] = at(0);
    p.limb([[x - 4, y - 8], [x - 14, y - 18], [x - 11, y - 23]], 2, 1, s[3]);
    p.limb([[x + 4, y - 9], [x + 4, y - 20], [x + 11, y - 23]], 2, 1, s[3]);
    p.ball(x - 1, y, 13, 11.5, m);
    p.limb([[x - 9, y + 7], [x - 16, y + 12 + bite * 2], [x - 11, y + 17 - bite * 2]], 4, 1, s[4]);
    p.limb([[x + 2, y + 9], [x + 2, y + 16], [x - 5, y + 18 - bite * 2]], 4, 1, s[4]);
    p.edge();
    eye(p, x - 7, y - 1, 3.4, hsl(48, 100, 62));
    eye(p, x + 3, y - 1, 2.8, hsl(48, 100, 62), 0);
  },
  mantis(p, m, s, t, bite) {
    const up = Math.sin(t * 2) * 1.4;
    const sway = Math.sin(t * 1.4) * 2;
    for (const [i, x] of [56, 66, 48].entries()) p.limb([[58, 54 + up], [x + (i - 1) * 7 + 6, 44 + up + i * 3], [x + (i - 1) * 13 + 4 + walk(t, i), 77]], 3, 2, m[1]);
    p.ball(68, 53 + up, 20, 9, m, 0.42);
    p.ball(66, 48 + up, 19, 6, s, 0.5);
    p.limb([[56, 52 + up], [46 + sway / 2, 38 + up], [38 + sway, 24 + up]], 9, 6, m[2]);
    p.limb([[53, 50 + up], [43 + sway / 2, 36 + up], [36 + sway, 23 + up]], 2, 2, m[4]);
    const arm = (o, tones) => {
      const x = 40 + sway + o;
      const lift = bite * 20;
      p.limb([[x + 2, 33 + up], [x - 11, 42 + up - lift * 0.6], [x - 16, 28 + up - lift]], 5, 4, tones[2]);
      p.limb([[x - 16, 28 + up - lift], [x - 25 - bite * 6, 40 + up - lift * 0.2], [x - 22 - bite * 9, 52 + up]], 5, 1, tones[3]);
      for (let i = 0; i < 3; i++) p.set(x - 21 - i * 1.4 - bite * 4, 38 + i * 4 + up, WHITE);
    };
    arm(6, m.slice(0, 4));
    const x = 34 + sway;
    p.poly([[x - 14, 11 + up], [x + 13, 9 + up], [x + 6, 22 + up], [x - 3, 28 + up], [x - 9, 22 + up]], (a, b) => m[b < 14 + up ? 4 : b < 20 + up ? 3 : 2]);
    p.limb([[x - 6, 11 + up], [x - 14, 2 + up]], 1, 1, m[3]);
    p.limb([[x + 4, 10 + up], [x + 6, 1 + up]], 1, 1, m[3]);
    arm(0, m);
    p.edge();
    eye(p, x - 11, 12 + up, 4.4, hsl(330, 95, 60), 0);
    eye(p, x + 10, 11 + up, 4, hsl(330, 95, 60), 0);
  },
};
export const bugKinds = Object.keys(kinds);
const looks = [[2, 45], [275, 330], [200, 48], [128, 52], [28, 185], [320, 180], [178, 20], [228, 95]];
const air = ["moth", "wasp"];
export const flies = (kind) => air.includes(kind);

export function drawBug(p, { kind, look }, t, bite = 0) {
  const [a, b] = looks[look % looks.length];
  p.clear();
  kinds[kind](p, ramp(a, 58, 17, 68), ramp(b, 82, 30, 82), t, bite);
  return p;
}

// heroes
export const HERO = { w: 64, h: 60, x: 26, y: 54 };
const hues = [22, 205, 272, 48, 128, 335, 172, 0, 232, 88];
export const heroHue = (n) => hues[n % hues.length];
const moon = [hsl(258, 26, 58), hsl(250, 34, 74), hsl(235, 40, 86), hsl(48, 60, 93), hsl(48, 90, 97)];

const hats = [
  (p, x, y, c) => {
    p.ball(x - 1, y - 5, 11, 7, c);
    p.limb([[x - 3, y - 11], [x - 11, y - 17], [x - 18, y - 12]], 6, 2, c[3]);
  },
  (p, x, y, c) => {
    p.poly([[x - 11, y - 5], [x + 11, y - 6], [x + 3, y - 14], [x - 5, y - 25], [x - 12, y - 23], [x - 7, y - 14]], (a) => c[a < x - 5 ? 3 : a < x + 2 ? 2 : 1]);
    p.limb([[x - 14, y - 4], [x + 14, y - 5]], 4, 4, c[2]);
    p.limb([[x - 8, y - 7], [x + 8, y - 8]], 2, 2, hsl(48, 90, 62));
  },
  (p, x, y, c, t) => {
    p.ball(x, y - 3, 10.5, 6, c);
    p.limb([[x - 10, y - 1], [x + 10, y - 3]], 4, 4, c[4]);
    for (const o of [0, 3]) p.limb([[x - 9, y - 1 + o], [x - 16, y + 1 + o + Math.sin(t * 6) * 1.5], [x - 22, y + o * 1.5 + Math.sin(t * 6 + 1) * 3]], 3, 2, c[o ? 2 : 3]);
  },
  (p, x, y, c) => {
    p.ball(x, y - 3, 11, 7.5, [hsl(230, 14, 30), hsl(225, 14, 46), hsl(220, 16, 62), hsl(215, 26, 78), WHITE]);
    for (const d of [-1, 1]) p.limb([[x + d * 9, y - 6], [x + d * 15, y - 10], [x + d * 14, y - 18]], 5, 1, hsl(42, 50, 84));
    p.limb([[x - 10, y - 2], [x + 11, y - 3]], 3, 3, c[2]);
  },
  (p, x, y, c) => {
    for (const d of [-1, 1]) p.poly([[x + d * 3, y - 8], [x + d * 11, y - 5], [x + d * 11, y - 18]], c[d < 0 ? 3 : 2]);
    p.ball(x, y - 2, 11.5, 7.5, c);
  },
];

export function drawHero(p, n, t, pose = {}) {
  const { lean = 0, arm = 0.9, step = 0, crouch = 0, down = 0, sit = 0, shut = 0, bright = 0, reach = 0 } = pose;
  const c = ramp(heroHue(n), 74, 24, 78);
  const b = Math.round(Math.sin(t * 3) * 0.7);
  p.clear();
  if (down) {
    p.poly([[8, 50], [30, 46], [36, 54], [10, 55]], c[1]);
    p.ball(26, 49, 11, 5, c);
    p.ball(43, 47, 9, 7.5, moon);
    p.ball(48, 45, 6, 8, c, 0.2);
    p.edge();
    for (const x of [38, 43]) for (const i of [-1, 0, 1]) p.set(x + i, 48 + i, INK), p.set(x + i, 48 - i, INK);
    return p;
  }
  const x = 26 + lean;
  const y = 38 + crouch + b * 0.6 + sit * 9;
  const wave = (i) => Math.sin(t * 5 - i) * (1 + i * 0.7);
  if (!sit) p.poly([[x - 3, y - 7], [x + 2, y - 5], [x - 5 - lean * 0.4, y + 11 + wave(1) * 0.4], [x - 15 - lean, y + 10 + wave(2)], [x - 9 - lean * 0.6, y + wave(1)]], (i, j) => c[(i + j) % 5 === 0 ? 0 : 1]);
  if (sit) {
    p.limb([[x + 2, y + 6], [x + 11, y + 6]], 5, 5, INK);
    p.limb([[x + 11, y + 5], [x + 12, y + 2]], 5, 4, c[1]);
  } else {
    p.limb([[x - 3, y + 5], [x - 4 - step * 5, y + 10 - crouch / 2], [x - 5 - step * 7, 53]], 5, 4, c[0]);
    p.limb([[x + 3, y + 5], [x + 4 + step * 5, y + 10 - crouch / 2], [x + 5 + step * 7, 53]], 5, 4, c[1]);
    p.limb([[x + 4 + step * 7, 53], [x + 8 + step * 7, 53]], 3, 3, c[0]);
    p.limb([[x - 6 - step * 7, 53], [x - 2 - step * 7, 53]], 3, 3, c[0]);
  }
  p.ball(x, y, 7.5, 8.5, c);
  p.limb([[x - 6, y + 4], [x + 6, y + 4]], 2, 2, hsl(48, 80, 60));
  const hx = x + 1 + lean * 0.5;
  const hy = y - 15 + b;
  const sword = () => {
    const px = x + 5 + Math.cos(arm) * 7 + reach;
    const py = y - 2 - Math.sin(arm) * 7;
    const tip = arm + 0.5;
    const blade = bright ? [WHITE, c[4]] : [hsl(210, 24, 88), hsl(215, 22, 62)];
    p.limb([[px, py], [px + Math.cos(tip) * 22, py - Math.sin(tip) * 22]], 4, 2, blade[1]);
    p.limb([[px, py], [px + Math.cos(tip) * 21, py - Math.sin(tip) * 21]], 2, 1, blade[0]);
    p.limb([[px + Math.sin(tip) * 4, py + Math.cos(tip) * 4], [px - Math.sin(tip) * 4, py - Math.cos(tip) * 4]], 2, 2, hsl(42, 80, 56));
    p.limb([[x + 4, y - 3], [px, py]], 4, 4, c[3]);
    p.ball(px, py, 2.4, 2.4, moon);
  };
  if (!sit) sword();
  p.ball(hx, hy, 11, 10, moon);
  p.ball(hx - 5, hy + 5, 1.6, 1.2, [moon[1]], 0, 0);
  hats[n % hats.length](p, hx, hy - 4, c, t);
  p.edge();
  if (shut || Math.sin(t * 0.9 + n) > 0.985) for (const e of [2, 8]) p.limb([[hx + e - 1, hy + 4], [hx + e + 1, hy + 4]], 1, 1, INK);
  else for (const e of [2, 8]) p.limb([[hx + e, hy + 2], [hx + e, hy + 5]], 2, 2, INK), p.set(hx + e - 0.4, hy + 2, WHITE);
  return p;
}

// places
export const GROUND = 112;
export function drawPlace(w, h, seed, day) {
  const r = rng(seed);
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const layer = (paint, more = 0) => {
    const p = pad(w + more, h);
    paint(p, w + more);
    const c = new OffscreenCanvas(p.w, h);
    c.getContext("2d").putImageData(p.img, 0, 0);
    return c;
  };
  const tint = day ? [[205, 78, 62], [200, 82, 72], [190, 76, 82], [60, 70, 88]] : [[244, 48, 12], [250, 46, 18], [262, 42, 26], [285, 38, 36]];
  const sky = layer((p) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < p.w; x++) {
      const k = clamp((y / GROUND) * 3 + grain(x, y) * 0.9, 0, 3);
      p.set(x, y, hsl(...tint[Math.round(k)]));
    }
    const mx = w * mix(0.4, 0.53, r());
    const my = mix(26, 40, r());
    if (day) {
      p.ball(mx, my, 15, 15, [hsl(48, 100, 74), hsl(50, 100, 82), hsl(54, 100, 90)], 0, 0.4);
      many(5, () => {
        const cx = r() * w;
        const cy = 14 + r() * 46;
        for (const [u, v, a, b] of [[0, 0, 9, 4], [11, -4, 9, 7], [22, -2, 8, 5], [12, 1, 18, 4]]) p.ball(cx + u, cy + v, a, b, [hsl(205, 50, 84), hsl(200, 60, 94), WHITE, WHITE]);
      });
    } else {
      many(Math.round(w / 5), () => p.set(r() * w, r() * 76, hsl(230, 60, 60 + r() * 38)));
      p.ball(mx, my, 17, 17, moon);
      for (const [u, v, q] of [[-5, -3, 3.4], [5, 4, 4.4], [4, -8, 2], [-7, 7, 2]]) p.ball(mx + u, my + v, q, q, [moon[1], moon[2]], 0, 0.3);
    }
  });
  const hill = (base, tall, c, o) => layer((p) => {
    for (let x = 0; x < p.w; x++) {
      const y = base - (Math.sin(x * 0.021 + o) * 0.6 + Math.sin(x * 0.047 + o * 2) * 0.3 + Math.sin(x * 0.13 + o) * 0.1) * tall;
      for (let j = Math.round(y); j < h; j++) p.set(x, j, hsl(c[0], c[1], c[2] + (j - y < 2 ? 5 : 0) - clamp((j - y) / 60) * 5));
    }
  }, 10);
  const blade = (p, x, tall, bend, wide, c) => {
    const n = 12;
    const at = (k) => [x + bend * k * k, GROUND + 4 - tall * k + Math.max(0, k - 0.7) * Math.abs(bend) * 0.9];
    p.limb(many(n + 1, (i) => at(i / n)), wide, 1, c[0]);
    p.limb(many(n, (i) => [at(i / n)[0] - wide * 0.22 * (1 - i / n), at(i / n)[1]]), wide * 0.35, 1, c[1]);
  };
  const leaf = day ? [[hsl(140, 42, 40), hsl(120, 46, 50)], [hsl(130, 48, 32), hsl(105, 52, 46)]] : [[hsl(228, 40, 20), hsl(205, 42, 29)], [hsl(212, 46, 14), hsl(178, 44, 25)]];
  const cap = [350, 28, 275, 190][Math.floor(r() * 4)];
  const back = layer((p, wide) => {
    many(Math.round(wide / 11), () => blade(p, r() * wide, 34 + r() * 56, (r() - 0.5) * 60, 3 + r() * 3, leaf[0]));
    const top = ramp(cap, day ? 62 : 48, day ? 34 : 18, day ? 78 : 58);
    const stem = day ? ramp(40, 40, 50, 92) : ramp(230, 26, 26, 66);
    for (const [k, s] of [[0.04 + r() * 0.05, 1], [0.9 + r() * 0.07, 1.25], [0.5 + r() * 0.1, 0.55]]) {
      const x = wide * k;
      const y = GROUND - 44 * s;
      p.limb([[x - 2, GROUND + 6], [x + 1, y + 20 * s], [x, y]], 9 * s, 7 * s, stem[2]);
      p.limb([[x - 4 * s, GROUND + 6], [x - 1.6 * s, y + 20 * s], [x - 2 * s, y]], 2 * s, 2 * s, stem[4]);
      for (let j = -15 * s; j <= 3 * s; j++) {
        const half = Math.sqrt(1 - ((j - 3 * s) / (19 * s)) ** 2) * 25 * s;
        for (let i = -half; i <= half; i++) p.set(x + i, y + j, top[clamp(Math.floor(3.4 - (i / half) * 1.1 - ((j + 15 * s) / (18 * s)) * 2 + grain(Math.round(x + i), Math.round(y + j)) * 0.8), 0, 4)]);
      }
      p.limb([[x - 23 * s, y + 4 * s], [x + 23 * s, y + 4 * s]], 2, 2, stem[1]);
      for (const [u, v, q] of [[-10, -6, 4], [4, -10, 3], [12, -3, 4], [-17, 0, 2.4], [-1, -2, 2.4]]) p.ball(x + u * s, y + v * s, q * s, q * 0.7 * s, stem.slice(2));
    }
    many(Math.round(wide / 16), () => blade(p, r() * wide, 16 + r() * 34, (r() - 0.5) * 34, 3 + r() * 3, leaf[1]));
  }, 18);
  const dirt = day ? [hsl(24, 38, 24), hsl(26, 40, 32), hsl(28, 42, 40), hsl(32, 46, 50)] : [hsl(258, 32, 9), hsl(256, 30, 14), hsl(252, 28, 19), hsl(248, 26, 26)];
  const lawn = day ? [hsl(120, 46, 30), hsl(108, 50, 42), hsl(92, 58, 54)] : [hsl(196, 44, 14), hsl(182, 44, 22), hsl(168, 46, 34)];
  const ground = layer((p, wide) => {
    for (let y = GROUND - 4; y < h; y++) for (let x = 0; x < wide; x++) p.set(x, y, dirt[clamp(Math.floor(3.2 - (y - GROUND) / 11 + grain(x, y)), 0, 3)]);
    many(Math.round(wide / 14), () => {
      const s = 1 + r() * 3;
      p.ball(r() * wide, GROUND + 14 + r() * (h - GROUND - 16), s * 1.6, s, dirt);
    });
    for (let x = 0; x < wide; x++) {
      const y = GROUND - 5 + Math.round(Math.sin(x * 0.07 + seed) * 1.2);
      const deep = 5 + ((x * 7919 + seed) % 5);
      for (let j = 0; j < deep; j++) p.set(x, y + j, lawn[j < 2 ? 2 : j < 4 ? 1 : 0]);
      if ((x * 31 + seed) % 7 < 2) p.limb([[x, y], [x + ((x * 13) % 5) - 2, y - 3 - ((x * 17) % 4)]], 1, 1, lawn[x % 2 ? 2 : 1]);
    }
  }, 18);
  const front = layer((p, wide) => {
    const dark = day ? [hsl(140, 48, 20), hsl(125, 48, 30)] : [hsl(240, 44, 6), hsl(215, 40, 12)];
    for (const side of [0, 1]) many(4, () => {
      const x = side ? wide - r() * 20 : r() * 20;
      const n = 10;
      const tall = 34 + r() * 30;
      const bend = (side ? -1 : 1) * (r() - 0.3) * 20;
      const at = (k) => [x + bend * k * k, h - tall * k];
      p.limb(many(n + 1, (i) => at(i / n)), 8, 1, dark[0]);
      p.limb(many(n, (i) => at(i / n)), 2, 1, dark[1]);
    });
  }, 28);
  const far = day ? [[150, 34, 62], [140, 36, 50]] : [[258, 36, 25], [245, 38, 19]];
  return [[sky, 0], [hill(84, 15, far[0], r() * 9), 0.12], [hill(98, 11, far[1], r() * 9), 0.3], [back, 0.6], [ground, 1], [front, 1.7]];
}

export function drawFire(p, t) {
  p.clear();
  p.limb([[6, 27], [24, 23]], 4, 4, hsl(22, 44, 26));
  p.limb([[6, 23], [24, 27]], 4, 4, hsl(24, 46, 36));
  const f = (i) => Math.sin(t * 9 + i * 2.3) * 1.6;
  const tongue = (k, c) => p.poly([[15 - 9 * k, 23], [15 - 7 * k, 15], [11 + f(1), 23 - 14 * k], [14 + f(2) * 0.6, 17], [16 + f(3), 23 - 21 * k], [20 - f(1) * 0.5, 16], [15 + 9 * k, 14], [15 + 9 * k, 23]], c);
  tongue(1, hsl(14, 94, 52));
  tongue(0.72, hsl(34, 98, 58));
  tongue(0.42, hsl(52, 100, 78));
  return p;
}

// letters
const font = Object.fromEntries("0:7b6f 1:2c97 2:73e7 3:72cf 4:5bc9 5:79cf 6:79ef 7:7292 8:7bef 9:7bcf A:2bed B:6bae C:3923 D:6b6e E:79a7 F:79a4 G:396b H:5bed I:7497 J:126a K:5bad L:4927 M:5fed N:6b6d O:2b6a P:6ba4 Q:2b7b R:6bad S:388e T:7492 U:5b6f V:5b6a W:5bfd X:5aad Y:5a92 Z:72a7 !:2482 ?:7282 +:05d0 -:01c0 .:0002".split(" ").map((s) => [s.slice(0, s.lastIndexOf(":")), parseInt(s.slice(s.lastIndexOf(":") + 1), 16)]));
export function word(text, big, inside, outside = INK) {
  const p = pad(text.length * 4 * big + 3, 5 * big + 3);
  [...text].forEach((ch, n) => {
    const bits = font[ch] || 0;
    for (let i = 0; i < 15; i++) if (bits & (1 << (14 - i))) for (let v = 0; v < big; v++) for (let u = 0; u < big; u++) {
      const y = Math.floor(i / 3) * big + v + 1;
      p.set(n * 4 * big + (i % 3) * big + u + 1, y, typeof inside === "function" ? inside(y / p.h) : inside);
    }
  });
  const c = new OffscreenCanvas(p.w, p.h);
  c.getContext("2d").putImageData(p.edge(outside).img, 0, 0);
  return c;
}
export { INK, WHITE, TAU };
