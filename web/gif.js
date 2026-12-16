const clear = 256;
const eoi = 257;
const none = 255;
const table = new Int16Array(4096 * 256);

const key = (d, i) => ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);

export function counter() {
  return { n: new Float64Array(32768), r: new Float64Array(32768), g: new Float64Array(32768), b: new Float64Array(32768) };
}

export function count(c, d, every = 1) {
  for (let i = 0; i < d.length; i += 4 * every) {
    const k = key(d, i);
    c.n[k]++;
    c.r[k] += d[i];
    c.g[k] += d[i + 1];
    c.b[k] += d[i + 2];
  }
}

export function pick(c, keep = [], size = 255) {
  const out = keep.slice(0, size);
  const close = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < 12;
  const order = [];
  for (let k = 0; k < 32768; k++) if (c.n[k]) order.push(k);
  order.sort((a, b) => c.n[b] - c.n[a]);
  for (const k of order) {
    if (out.length >= size) break;
    const n = c.n[k];
    const col = [Math.round(c.r[k] / n), Math.round(c.g[k] / n), Math.round(c.b[k] / n)];
    if (!out.some((o) => close(o, col))) out.push(col);
  }
  if (!out.length) out.push([0, 0, 0]);
  return out;
}

function lzw(idx, put) {
  let size = 9;
  let next = 258;
  let acc = 0;
  let bits = 0;
  const emit = (code) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      put(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };
  table.fill(0);
  emit(clear);
  let pre = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const c = idx[i];
    const k = pre * 256 + c;
    const hit = table[k];
    if (hit) {
      pre = hit;
      continue;
    }
    emit(pre);
    if (next === 4096) {
      emit(clear);
      table.fill(0);
      next = 258;
      size = 9;
    } else {
      if (next >= 1 << size) size++;
      table[k] = next++;
    }
    pre = c;
  }
  emit(pre);
  emit(eoi);
  if (bits > 0) put(acc & 255);
}

export class Gif {
  constructor(w, h, colors) {
    this.w = w;
    this.h = h;
    this.colors = colors.slice(0, 255);
    this.map = new Int16Array(32768).fill(-1);
    this.parts = [];
    this.prev = null;
    this.wait = null;
    const head = [..."GIF89a"].map((c) => c.charCodeAt(0));
    head.push(w & 255, w >> 8, h & 255, h >> 8, 0xf7, 0, 0);
    for (let i = 0; i < 256; i++) head.push(...(this.colors[i] || [0, 0, 0]));
    head.push(0x21, 0xff, 11, ..."NETSCAPE2.0".split("").map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
    this.parts.push(Uint8Array.from(head));
  }

  find(d, i) {
    const k = key(d, i);
    let hit = this.map[k];
    if (hit >= 0) return hit;
    const r = ((k >> 10) << 3) + 4;
    const g = (((k >> 5) & 31) << 3) + 4;
    const b = ((k & 31) << 3) + 4;
    let best = Infinity;
    this.colors.forEach((c, n) => {
      const far = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
      if (far < best) {
        best = far;
        hit = n;
      }
    });
    this.map[k] = hit;
    return hit;
  }

  add(d, delay) {
    const { w, h, prev } = this;
    let x0 = 0;
    let y0 = 0;
    let x1 = w - 1;
    let y1 = h - 1;
    if (prev) {
      x0 = w;
      y0 = h;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
          if (d[i] !== prev[i] || d[i + 1] !== prev[i + 1] || d[i + 2] !== prev[i + 2]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            y1 = y;
          }
        }
      }
      if (x1 < 0) {
        if (this.wait) this.wait.delay += delay;
        return;
      }
    }
    this.flush();
    const fw = x1 - x0 + 1;
    const fh = y1 - y0 + 1;
    const idx = new Uint8Array(fw * fh);
    for (let y = 0, n = 0; y < fh; y++) {
      for (let x = 0, i = ((y + y0) * w + x0) * 4; x < fw; x++, i += 4, n++) {
        idx[n] = prev && d[i] === prev[i] && d[i + 1] === prev[i + 1] && d[i + 2] === prev[i + 2] ? none : this.find(d, i);
      }
    }
    this.wait = { x: x0, y: y0, w: fw, h: fh, idx, delay };
    this.prev = d;
  }

  flush() {
    const f = this.wait;
    if (!f) return;
    this.wait = null;
    const delay = Math.min(65535, Math.max(2, Math.round(f.delay)));
    const out = [0x21, 0xf9, 4, 0x05, delay & 255, delay >> 8, none, 0, 0x2c, f.x & 255, f.x >> 8, f.y & 255, f.y >> 8, f.w & 255, f.w >> 8, f.h & 255, f.h >> 8, 0, 8];
    const data = [];
    lzw(f.idx, (b) => data.push(b));
    for (let i = 0; i < data.length; i += 255) {
      const block = data.slice(i, i + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
    this.parts.push(Uint8Array.from(out));
  }

  end() {
    this.flush();
    this.parts.push(Uint8Array.of(0x3b));
    const all = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of this.parts) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }
}
