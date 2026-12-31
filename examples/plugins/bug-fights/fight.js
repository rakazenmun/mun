import { BUG, HERO, GROUND, INK, WHITE, TAU, bugKinds, clamp, css, drawBug, drawFire, drawHero, drawPlace, flies, heroHue, hsl, mix, pad, ramp, rng, word } from "./art.js";

const H = 150;
const gone = new Map();
const words = (text, big, inside) => {
  const key = `${text} ${big} ${inside}`;
  if (!gone.has(key)) gone.set(key, word(text, big, inside));
  return gone.get(key);
};
const sheet = (s) => {
  const p = pad(s.w, s.h);
  const c = new OffscreenCanvas(s.w, s.h);
  return { p, c, g: c.getContext("2d") };
};
const show = (s) => s.g.putImageData(s.p.img, 0, 0);
const ease = (k) => 1 - (1 - k) ** 3;
const span = (t, a, b) => clamp((t - a) / (b - a));
const hop = (k) => Math.sin(k * Math.PI);

const GOLD = hsl(46, 100, 62);
const RED = hsl(354, 92, 58);
const long = { slash: 760, bolt: 860, orb: 760, aim: 620, back: 900, miss: 700, final: 3000, flee: 1100, fall: 700, enter: 800 };
const lands = { slash: 290, bolt: 380, orb: 440, aim: 360, back: 400, miss: 290, final: 1080, enter: 420 };

export const kindOf = (seed) => bugKinds[seed % bugKinds.length];

export class Fight {
  constructor(canvas, look, seed) {
    this.canvas = canvas;
    this.g = canvas.getContext("2d");
    this.look = look;
    this.seed = seed;
    this.rand = rng(seed);
    this.hue = heroHue(look);
    this.tones = ramp(this.hue, 86, 34, 86);
    this.bug = { kind: kindOf(seed), look: Math.floor(seed / 7) };
    this.most = 300 + Math.floor(this.rand() * 70) * 10;
    this.hp = 1;
    this.me = 1;
    this.moves = 0;
    this.t = this.rand() * 9;
    this.queue = [];
    this.fx = [];
    this.bits = [];
    this.act = null;
    this.stop = this.shake = this.dark = this.white = this.hurt = this.ouch = 0;
    this.mode = "fight";
    this.over = "";
    this.heroArt = sheet(HERO);
    this.bugArt = sheet(BUG);
    this.odd = 0;
  }

  size(w, day) {
    if (w === this.w && day === this.day) return;
    Object.assign(this, { w, day, mid: Math.round(w / 2) });
    this.canvas.width = w;
    this.canvas.height = H;
    this.place = drawPlace(w, H, this.seed, day);
    const gap = Math.min(62, w * 0.3);
    this.hx = this.mid - gap;
    this.bx = this.mid + gap * 0.92;
    this.by = GROUND + 6;
  }

  // moves
  add(kind, more = {}) {
    this.queue.push({ kind, t: 0, ...more });
  }

  hit(power) {
    const lose = Math.min(this.hp - 0.04, this.hp * power * mix(0.8, 1.2, this.rand()));
    this.hp -= lose;
    this.moves++;
    return Math.max(1, Math.round(lose * this.most));
  }

  back() {
    this.me = Math.max(0.12, this.me - 0.22);
    this.hp = Math.min(1, this.hp + 0.12);
    this.moves++;
  }

  start(act) {
    this.act = act;
    this.say?.(act.text);
    this.bars?.(act);
  }

  land() {
    const { act } = this;
    const { kind } = act;
    const x = this.bx;
    const y = this.by - 34;
    act.hit = true;
    this.score?.(act);
    if (kind === "slash" || kind === "orb" || kind === "bolt") {
      const big = act.power > 0.15;
      this.hurt = 1;
      this.stop = big ? 110 : 70;
      this.shake = big ? 5 : 3;
      if (kind === "slash") this.arc(x - 6, y, 32, -2.5, 1.1);
      if (kind === "bolt") this.bolt(x, y);
      this.burst(x, y, big ? 24 : 14, kind === "bolt" ? [WHITE, GOLD, this.tones[4]] : [WHITE, this.tones[4], this.tones[3]]);
      this.star(x, y, big ? 26 : 18);
      this.ring(x, y, big ? 40 : 28);
      this.count(act.damage, x, y - 24, big ? 2 : 1, big ? GOLD : WHITE);
    } else if (kind === "aim") {
      this.hurt = 0.4;
      this.burst(x, y, 6, [WHITE, this.tones[4]]);
      this.count(act.damage, x, y - 24, 1, WHITE);
    } else if (kind === "back") {
      this.ouch = 1;
      this.stop = 120;
      this.shake = 6;
      this.burst(this.hx + 4, GROUND - 14, 18, [WHITE, RED, hsl(20, 100, 62)]);
      this.star(this.hx + 4, GROUND - 14, 22, RED);
      this.count(act.damage || "OUCH", this.hx, GROUND - 50, 2, RED);
    } else if (kind === "miss") this.count("MISS", x, y - 26, 1, WHITE);
    else if (kind === "enter") {
      this.shake = 4;
      for (let i = 0; i < 14; i++) this.bits.push({ x: x + (this.rand() - 0.5) * 50, y: this.by - 2, vx: (this.rand() - 0.5) * 70, vy: -this.rand() * 40, g: 90, life: 0.5, c: this.day ? hsl(32, 40, 66) : hsl(250, 24, 42), s: 2 });
    } else if (kind === "final") {
      this.white = 1;
      this.stop = 130;
      this.shake = 5;
    }
  }

  // sparks
  burst(x, y, n, colors) {
    for (let i = 0; i < n; i++) {
      const a = this.rand() * TAU;
      const v = 40 + this.rand() * 130;
      this.bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30, g: 220, life: 0.25 + this.rand() * 0.4, c: colors[i % colors.length], s: this.rand() > 0.6 ? 2 : 1 });
    }
  }

  gather(x, y, c) {
    const a = this.rand() * TAU;
    const r = 22 + this.rand() * 26;
    this.bits.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, tx: x, ty: y, life: 0.45, all: 0.45, c, s: 1 });
  }

  add2(ms, draw, top = true) {
    this.fx.push({ t: 0, ms, draw, top });
  }

  count(text, x, y, big, color) {
    const art = words(String(text), big, color);
    const dx = (this.rand() - 0.5) * 16;
    this.add2(900, (g, k) => {
      const rise = k < 0.18 ? ease(k / 0.18) * 12 : 12 + Math.max(0, k - 0.6) * 14;
      if (k < 0.85 || Math.floor(k * 60) % 2) g.drawImage(art, Math.round(x + dx - art.width / 2), Math.round(clamp(y - rise, 30, H)));
    });
  }

  arc(x, y, r, from, to, color = this.tones) {
    this.add2(230, (g, k) => {
      const head = mix(from, to, ease(clamp(k * 1.7)));
      const tail = mix(from, to, ease(clamp(k * 1.7 - 0.65)));
      for (let j = -r - 4; j <= r + 4; j++) for (let i = -r - 4; i <= r + 4; i++) {
        const d = Math.hypot(i, j * 1.15);
        const a = Math.atan2(j, i);
        if (a < tail || a > head) continue;
        const k2 = (a - tail) / (head - tail || 1);
        const thick = Math.sin(Math.min(1, k2 * 1.05) * Math.PI * 0.62) * 11 * (1 - k * 0.6);
        const e = r - d;
        if (e < 0 || e > thick) continue;
        g.fillStyle = css(e > thick * 0.62 ? color[2] : e > thick * 0.3 ? color[4] : WHITE);
        g.fillRect(x + i, y + j, 1, 1);
      }
    });
  }

  star(x, y, r, color = this.tones[4]) {
    const spikes = Array.from({ length: 8 }, (_, i) => [(i / 8) * TAU + this.rand() * 0.4, r * mix(0.6, 1.2, this.rand())]);
    const shape = (g, k, c) => {
      g.fillStyle = css(c);
      g.beginPath();
      spikes.forEach(([a, len], i) => {
        g.lineTo(x + Math.cos(a) * len * k, y + Math.sin(a) * len * k);
        const b = a + TAU / 16;
        g.lineTo(x + Math.cos(b) * r * 0.26 * k, y + Math.sin(b) * r * 0.26 * k + i * 0);
      });
      g.fill();
    };
    this.add2(170, (g, k) => {
      const s = k < 0.3 ? 1 : 1 - (k - 0.3);
      shape(g, s, color);
      shape(g, s * 0.62, WHITE);
    });
  }

  ring(x, y, r, color = WHITE) {
    this.add2(340, (g, k) => {
      const now = r * ease(k);
      const wide = Math.max(1, 5 * (1 - k));
      g.fillStyle = css(k < 0.4 ? color : this.tones[3]);
      for (let a = 0; a < TAU; a += 1 / now) if (k < 0.6 || Math.sin(a * 14) > (k - 0.6) * 4 - 0.8) g.fillRect(Math.round(x + Math.cos(a) * now), Math.round(y + Math.sin(a) * now * 0.8), wide, wide);
    });
  }

  bolt(x, y) {
    const path = () => {
      const list = [[x + (this.rand() - 0.5) * 40, -4]];
      while (list.at(-1)[1] < y) {
        const [, b] = list.at(-1);
        const k = clamp((b + 14) / y);
        list.push([x + (this.rand() - 0.5) * 34 * (1 - k * 0.8), b + 9 + this.rand() * 9]);
      }
      return list;
    };
    const paths = [path(), path(), path()];
    this.add2(300, (g, k) => {
      if (k > 0.75 && Math.floor(k * 40) % 2) return;
      const list = paths[Math.min(2, Math.floor(k * 3))];
      for (const [wide, c] of [[7, this.tones[2]], [4, GOLD], [2, WHITE]]) {
        g.fillStyle = css(c);
        const w = Math.max(1, Math.round(wide * (1 - k * 0.6)));
        for (let i = 1; i < list.length; i++) {
          const [ax, ay] = list[i - 1];
          const [bx, by] = list[i];
          for (let q = 0; q <= 1; q += 0.04) g.fillRect(Math.round(mix(ax, bx, q) - w / 2), Math.round(mix(ay, by, q)), w, 2);
        }
      }
    });
  }

  shatter() {
    const { p } = this.bugArt;
    drawBug(p, this.bug, this.t);
    for (let y = 0; y < p.h; y += 2) for (let x = 0; x < p.w; x += 2) {
      const c = p.px[y * p.w + x];
      if (!c) continue;
      const dx = x - BUG.x;
      const dy = y - 40;
      const v = 1.6 + this.rand() * 3.4;
      this.bits.push({ x: this.bx + dx, y: this.by + y - BUG.y, vx: dx * v + (this.rand() - 0.3) * 40, vy: dy * v - 40 - this.rand() * 60, g: 190, life: 0.6 + this.rand() * 0.9, c, s: 2, floor: true });
    }
  }

  // time
  step(ms) {
    if (this.stop > 0) {
      this.stop -= ms;
      ms *= 0.05;
    }
    const s = ms / 1000;
    this.t += s;
    for (const k of ["hurt", "ouch"]) this[k] = Math.max(0, this[k] - s * 5);
    this.white = Math.max(0, this.white - s * 7);
    this.shake = Math.max(0, this.shake - s * 18);
    for (const f of this.fx) f.t += ms;
    this.fx = this.fx.filter((f) => f.t < f.ms);
    for (const b of this.bits) {
      b.life -= s;
      if (b.tx !== undefined) continue;
      b.vy += b.g * s;
      b.x += b.vx * s;
      b.y += b.vy * s;
      if (b.floor && b.y > GROUND + 4 && b.vy > 0) Object.assign(b, { vy: b.vy * -0.4, vx: b.vx * 0.6 });
    }
    this.bits = this.bits.filter((b) => b.life > 0);
    if (!this.act && this.queue.length) this.start(this.queue.shift());
    const { act } = this;
    if (act) {
      act.t += ms * (act.kind === "final" ? 1 : Math.min(3, 1 + this.queue.length * 0.6));
      if (!act.hit && act.t >= lands[act.kind]) this.land();
      if (act.kind === "final" && act.t > 1750 && !act.broke) {
        act.broke = true;
        this.shatter();
        this.shake = 9;
        this.stop = 60;
        this.ring(this.bx, this.by - 36, 70);
        this.ring(this.bx, this.by - 36, 44, this.tones[4]);
        this.star(this.bx, this.by - 36, 52);
      }
      if (act.t >= long[act.kind]) {
        this.act = null;
        if (["final", "flee", "fall"].includes(act.kind)) this.over = act.kind;
        if (!this.queue.length) this.rest?.();
      }
    }
    const glow = act?.kind === "final" ? act.t < 980 : !act && this.charge && this.mode === "fight";
    if (glow && this.rand() < (act ? 1 : 0.35)) this.gather(this.hx + 6, GROUND - 20, this.rand() > 0.5 ? this.tones[4] : WHITE);
    if (act?.kind === "final" && act.t < 980) this.gather(this.hx + 6, GROUND - 20, this.tones[3]);
  }

  pose() {
    const { act } = this;
    const far = this.bx - this.hx;
    const past = Math.min(far + 36, this.w - 16 - this.hx);
    const h = { x: 0, y: 0, pose: {} };
    const b = { x: 0, y: 0, bite: 0, sx: 1, sy: 1, on: this.over !== "final" && this.over !== "flee" };
    if (this.hurt) Object.assign(b, { x: this.hurt * 5, sx: 1 - this.hurt * 0.12, sy: 1 + this.hurt * 0.08 });
    if (this.ouch) Object.assign(h, { x: -this.ouch * 9, pose: { lean: -6, arm: 2.4 } });
    if (this.over === "fall") h.pose = { down: 1 };
    if (this.over === "final") Object.assign(h, { x: past, pose: { arm: 1.5, bright: 1 }, y: -Math.abs(Math.sin(this.t * 6)) * 5 });
    if (!act) {
      if (this.mode === "ask") h.pose = { arm: 1.5 + Math.sin(this.t * 8) * 0.3 };
      else if (this.mode === "rest") h.pose = { sit: 1, shut: 1 };
      else if (this.charge && !this.over) h.pose = { crouch: 2, arm: this.charge === "think" ? 1.1 : 1.8, lean: -2, bright: 1 };
      return { h, b };
    }
    const { t, kind } = act;
    if (kind === "slash" || kind === "miss") {
      const go = kind === "miss" ? far - 58 : far - 40;
      const wind = span(t, 0, 170);
      const dash = ease(span(t, 170, 290));
      const home = span(t, 480, 760);
      h.x = -5 * wind * (1 - dash) + go * dash * (1 - home);
      h.y = -hop(home) * 20 - hop(dash) * 5;
      h.pose = t < 170 ? { lean: -5, arm: 2.5, crouch: 3 } : t < 290 ? { lean: 7, step: 1, arm: 2.2, bright: 1 } : t < 480 ? { lean: 6, step: 1, arm: -0.7, bright: 1, reach: 3 } : { lean: -1, step: -0.5, arm: 0.4 };
      if (kind === "miss") b.x += hop(span(t, 180, 620)) * 20;
      if (kind === "miss") b.y -= hop(span(t, 180, 620)) * 8;
    } else if (kind === "bolt") {
      h.y = -ease(span(t, 120, 330)) * 9 * (1 - span(t, 620, 860));
      h.pose = t < 380 ? { arm: 1.35, bright: 1, crouch: t < 120 ? 3 : 0 } : t < 620 ? { arm: 0.1, lean: 4, bright: 1, step: 0.6 } : {};
    } else if (kind === "orb") h.pose = t < 130 ? { arm: 2.3, lean: -4, crouch: 2 } : t < 430 ? { arm: 0, lean: 5, step: 0.8, reach: 3, bright: 1 } : {};
    else if (kind === "aim") h.pose = { arm: 0.25, lean: 2, crouch: 1 };
    else if (kind === "back") {
      const wind = span(t, 0, 260);
      const go = ease(span(t, 260, 400));
      const home = span(t, 520, 900);
      b.x += 12 * wind * (1 - go) - (far - 44) * go * (1 - home);
      b.y -= hop(go) * 14 * (1 - home) + hop(home) * 10;
      b.bite = Math.max(wind, go) * (1 - home);
      if (t > 400) h.x = -14 * (1 - span(t, 520, 900));
    } else if (kind === "final") {
      if (t < 980) h.pose = { crouch: 3, arm: 2.1, lean: -4, bright: 1 };
      else if (t < 1750) h.pose = { lean: 7, step: 1, arm: -0.5, bright: 1, crouch: 3 };
      else h.pose = { arm: 1.5, bright: 1 };
      h.x = past * ease(span(t, 980, 1070));
      if (t > 2000) h.y = -Math.abs(Math.sin(this.t * 6)) * 5;
      if (t > 980 && t < 1750) b.x += Math.sin(t * 0.9) * (t - 980) * 0.004;
      b.on = t < 1750;
    } else if (kind === "flee") {
      const k = span(t, 200, 1100);
      b.x += k * k * (this.w - this.bx + 60);
      b.y -= Math.abs(Math.sin(k * 14)) * 9;
      b.flip = true;
    } else if (kind === "fall") {
      h.x = -10 * span(t, 0, 200);
      h.pose = t > 200 ? { down: 1 } : { lean: -8, arm: 2.8 };
    } else if (kind === "enter") {
      const k = span(t, 0, 420);
      b.y -= (1 - k * k) * 130;
      const land = hop(span(t, 420, 640));
      b.sy = 1 - land * 0.22;
      b.sx = 1 + land * 0.16;
      h.x = -(1 - ease(span(t, 0, 380))) * (this.hx + 30);
      if (t < 380) h.pose = { step: Math.sin(t / 45), lean: 5 };
    }
    return { h, b };
  }

  draw() {
    const { g, w, act, t } = this;
    const { h, b } = this.pose();
    if (this.odd++ % 2 === 0 || !act || this.still) {
      drawHero(this.heroArt.p, this.look, t, h.pose);
      if (this.ouch > 0.5) this.heroArt.p.flat(WHITE);
      show(this.heroArt);
      if (b.on) {
        drawBug(this.bugArt.p, this.bug, this.mode === "rest" ? t * 0.3 : t, b.bite);
        if (this.hurt > 0.45) this.bugArt.p.flat(WHITE);
        show(this.bugArt);
      }
    }
    g.imageSmoothingEnabled = false;
    g.setTransform(1, 0, 0, 1, 0, 0);
    const sx = this.shake ? Math.round((this.rand() - 0.5) * this.shake * 1.6) : 0;
    const sy = this.shake ? Math.round((this.rand() - 0.5) * this.shake) : 0;
    const cam = (h.x > 0 ? h.x * 0.05 : 0) + Math.sin(t * 0.3) * 1.5;
    const layers = this.place;
    const layer = ([img, k]) => g.drawImage(img, Math.round((w - img.width) / 2 - (cam + 1) * k * 2 + sx * (k > 0.2)), sy * (k > 0.2) | 0);
    for (const l of layers.slice(0, 5)) layer(l);
    if (!this.still) for (let i = 0; i < 9; i++) {
      const x = (i * 71 + Math.sin(t * 0.4 + i) * 18 + this.seed * 13) % w;
      const y = 50 + ((i * 37) % 52) + Math.sin(t * 0.7 + i * 2) * 7;
      if (Math.sin(t * 1.6 + i * 1.7) < -0.2) continue;
      g.fillStyle = css(this.day ? WHITE : hsl(66, 96, 70));
      g.fillRect(Math.round(x), Math.round(y), 1, 1);
      if (this.day) continue;
      g.globalAlpha = 0.25;
      g.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3);
      g.globalAlpha = 1;
    }
    const big = act?.kind === "final";
    const dim = big ? Math.min(span(act.t, 0, 300), 1 - span(act.t, 1700, 2100)) * 0.62 : 0;
    if (dim) {
      g.fillStyle = `rgb(12 6 30 / ${dim})`;
      g.fillRect(0, 0, w, H);
    }
    g.translate(sx, sy);
    const shade = (x, r) => {
      g.fillStyle = "rgb(10 6 24 / .38)";
      for (const [q, y] of [[1, 0], [0.86, -1], [0.86, 1], [0.6, 2]]) g.fillRect(Math.round(x - r * q), GROUND + 4 + y, Math.round(r * q * 2), 1);
    };
    shade(this.hx + h.x, 12);
    if (b.on) shade(this.bx + b.x, flies(this.bug.kind) ? 20 : 32);
    if (big && act.t < 980) this.column(act.t);
    if (big && act.t > 980 && act.t < 1240) this.streak(act.t);
    if (b.on) {
      g.save();
      g.translate(Math.round(this.bx + b.x), Math.round(this.by + b.y));
      g.scale(b.flip ? -b.sx : b.sx, b.sy);
      g.drawImage(this.bugArt.c, -BUG.x, -BUG.y);
      g.restore();
    }
    g.drawImage(this.heroArt.c, Math.round(this.hx + h.x - HERO.x), Math.round(GROUND + 5 + h.y - HERO.y));
    if (big && act.t > 1240 && act.t < 1750) this.cuts(act.t);
    if (act?.kind === "orb" && act.t > 130 && act.t < 440) this.orb(span(act.t, 130, 440));
    if (act?.kind === "aim" && act.t < 480) this.target(span(act.t, 40, 360));
    for (const q of this.bits) {
      g.fillStyle = css(q.c);
      const k = q.tx === undefined ? 0 : 1 - q.life / q.all;
      g.fillRect(Math.round(mix(q.x, q.tx ?? 0, k * k)), Math.round(mix(q.y, q.ty ?? 0, k * k)), q.s, q.s);
    }
    for (const f of this.fx) f.draw(g, f.t / f.ms);
    if (!act && !this.over && this.mode === "ask") this.mark("?");
    if (!act && !this.over && this.mode === "fight" && this.charge === "think") this.mark("...");
    g.setTransform(1, 0, 0, 1, 0, 0);
    layer(layers[5]);
    if (this.white > 0.25) this.negative();
    if (this.over === "final" || (big && act.t > 1850)) this.sign("SQUASHED!", big ? span(act.t, 1850, 2080) : 1, GOLD);
    if (this.over === "fall") this.sign("DOWN", 1, RED);
    if (this.over === "flee") this.sign("IT GOT AWAY", 1, WHITE);
  }

  // art
  sign(text, k, color) {
    const { g, w } = this;
    const big = w > 230 ? 4 : text.length > 9 ? 2 : 3;
    const art = words(text, big, color);
    const s = k < 1 ? 1 + (1 - ease(k)) * 1.6 : 1;
    g.save();
    g.translate(this.mid, 50);
    g.scale(s, s);
    g.drawImage(art, -Math.floor(art.width / 2), -Math.floor(art.height / 2));
    g.restore();
  }

  mark(text) {
    const { g } = this;
    const dots = text !== "?";
    const w = dots ? 21 : 13;
    const h = dots ? 11 : 15;
    const x = Math.round(this.hx - 2 - w / 2);
    const y = GROUND - 50 - h + Math.round(Math.sin(this.t * 4));
    const box = (c, o) => {
      g.fillStyle = css(c);
      g.fillRect(x - o, y + 1 - o, w + o * 2, h - 2 + o * 2);
      g.fillRect(x + 1 - o, y - o, w - 2 + o * 2, h + o * 2);
      g.fillRect(x + 7 - o, y + h - 1, 4 + o * 2, 2 + o);
      g.fillRect(x + 7 - o, y + h, 2 + o * 2, 3 + o);
    };
    box(INK, 1);
    box(dots ? WHITE : GOLD, 0);
    g.fillStyle = css(INK);
    if (!dots) for (const [u, v, a, b] of [[4, 3, 5, 2], [8, 4, 2, 3], [6, 7, 3, 2], [6, 11, 2, 2]]) g.fillRect(x + u, y + v, a, b);
    else for (let i = 0; i < 3; i++) g.fillRect(x + 3 + i * 6, y + 4 - (Math.floor(this.t * 5) % 4 === i ? 1 : 0), 3, 3);
  }

  column(t) {
    const { g } = this;
    const x = this.hx + 2;
    const k = ease(span(t, 200, 900));
    for (const [wide, c, a] of [[26, this.tones[2], 0.35], [17, this.tones[3], 0.5], [8, WHITE, 0.6]]) {
      g.globalAlpha = a * k;
      g.fillStyle = css(c);
      for (let y = 0; y < GROUND + 5; y += 3) {
        const r = (wide * k + Math.sin(y * 0.4 + this.t * 26) * 2.4) / 2 + (y / GROUND) ** 6 * 8;
        g.fillRect(Math.round(x - r), y, Math.round(r * 2), 3);
      }
    }
    g.globalAlpha = 1;
  }

  streak(t) {
    const { g, w } = this;
    const k = span(t, 980, 1240);
    const y = GROUND - 20;
    for (const [tall, c] of [[13, this.tones[2]], [7, this.tones[4]], [3, WHITE]]) {
      const n = Math.max(1, Math.round(tall * (1 - k)));
      g.fillStyle = css(c);
      g.fillRect(this.hx - 10, Math.round(y - n / 2), Math.min(w, this.bx - this.hx + 60), n);
    }
  }

  cuts(t) {
    const { g } = this;
    const y = this.by - 36;
    [[-0.5, 0], [0.7, 110], [-1.2, 200], [0.15, 270], [1.25, 330]].forEach(([a, at]) => {
      const k = span(t, 1240 + at, 1330 + at);
      if (!k) return;
      const len = 62 * ease(k);
      const thin = 1 - span(t, 1450 + at, 1750) * 0.6;
      for (let i = -len; i <= len; i++) {
        const r = Math.max(1, Math.round((1 - Math.abs(i) / 62) * 5 * thin));
        g.fillStyle = css(r > 2 ? WHITE : this.tones[4]);
        g.fillRect(Math.round(this.bx + Math.cos(a) * i), Math.round(y + Math.sin(a) * i - r / 2), 2, r);
      }
    });
  }

  orb(k) {
    const { g } = this;
    const x = mix(this.hx + 22, this.bx - 8, k * k * 0.4 + k * 0.6);
    const y = mix(GROUND - 20, this.by - 36, k) - hop(k) * 10;
    this.bits.push({ x, y, vx: -20, vy: (this.rand() - 0.5) * 30, g: 0, life: 0.3, c: this.tones[this.rand() > 0.5 ? 3 : 4], s: 2 });
    for (const [r, c] of [[7, this.tones[2]], [5, this.tones[4]], [3, WHITE]]) {
      g.fillStyle = css(c);
      for (let j = -r; j <= r; j++) {
        const half = Math.round(Math.sqrt(r * r - j * j));
        g.fillRect(Math.round(x) - half, Math.round(y) + j, half * 2 + 1, 1);
      }
    }
  }

  target(k) {
    const { g } = this;
    const r = Math.round(mix(52, 24, ease(k)));
    g.fillStyle = css(k === 1 ? WHITE : this.tones[4]);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = Math.round(this.bx + a * r);
      const y = Math.round(this.by - 38 + b * r * 0.8);
      g.fillRect(a < 0 ? x : x - 8, y, 9, 2);
      g.fillRect(x - (a > 0), b < 0 ? y : y - 8, 2, 9);
    }
    const y = Math.round(this.by - 66 + ((this.t * 80) % 56));
    g.globalAlpha = 0.55;
    g.fillRect(this.bx - r, y, r * 2, 1);
    g.globalAlpha = 1;
  }

  negative() {
    const { g, w } = this;
    const shot = g.getImageData(0, 0, w, H);
    const px = new Uint32Array(shot.data.buffer);
    for (let i = 0; i < px.length; i++) {
      const c = px[i];
      px[i] = (c & 255) * 0.3 + ((c >> 8) & 255) * 0.6 + ((c >> 16) & 255) * 0.1 > 92 ? INK : WHITE;
    }
    g.putImageData(shot, 0, 0);
  }
}

// camp
export class Camp {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext("2d");
    this.t = 0;
    this.fire = sheet({ w: 30, h: 30 });
    this.arts = new Map();
  }

  size(w, h, day) {
    if (w === this.w && h === this.h && day === this.day) return;
    Object.assign(this, { w, h, day });
    this.canvas.width = w;
    this.canvas.height = h;
    this.place = drawPlace(w, H, 77, day);
  }

  most() {
    return 2 + 2 * Math.max(0, Math.floor((this.w / 2 - 56) / 40));
  }

  each(n) {
    return Math.min(46, (this.w / 2 - 56) / Math.max(1, Math.ceil(n / 2) - 1));
  }

  spots(n) {
    const { w } = this;
    const each = this.each(n);
    return Array.from({ length: n }, (_, i) => {
      const left = i % 2 === 0;
      return { x: Math.round(w / 2 + (left ? -1 : 1) * (34 + Math.floor(i / 2) * each)), flip: !left };
    });
  }

  step(ms) {
    this.t += ms / 1000;
  }

  draw(looks) {
    const { g, w, h, t } = this;
    const top = Math.min(0, h - 132);
    g.imageSmoothingEnabled = false;
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (const [img] of this.place.slice(0, 5)) g.drawImage(img, Math.round((w - img.width) / 2), top);
    const x = Math.round(w / 2);
    const y = GROUND + top + 2;
    g.fillStyle = `rgb(255 150 60 / ${0.13 + Math.sin(t * 9) * 0.015})`;
    for (const r of [58, 42, 26]) {
      g.beginPath();
      g.ellipse(x, y - 4, r * 1.5, r * 0.6, 0, 0, TAU);
      g.fill();
    }
    drawFire(this.fire.p, t);
    show(this.fire);
    g.drawImage(this.fire.c, x - 15, y - 26);
    this.spots(looks.length).forEach((s, i) => {
      if (!this.arts.has(i)) this.arts.set(i, sheet(HERO));
      const a = this.arts.get(i);
      drawHero(a.p, looks[i], t * 0.5 + i, { sit: 1, shut: 1 });
      show(a);
      g.save();
      g.translate(s.x, y + 3);
      if (s.flip) g.scale(-1, 1);
      g.drawImage(a.c, -HERO.x, -HERO.y);
      g.restore();
    });
  }
}
