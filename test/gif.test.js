import test from "node:test";
import assert from "node:assert/strict";
import { Gif, counter, count, pick } from "../web/gif.js";

function decode(buf) {
  let p = 0;
  const u16 = () => buf[p++] | (buf[p++] << 8);
  assert.equal(String.fromCharCode(...buf.slice(0, 6)), "GIF89a");
  p = 6;
  const w = u16();
  const h = u16();
  const flags = buf[p];
  p += 3;
  const pal = [];
  for (let i = 0; i < 2 << (flags & 7); i++, p += 3) pal.push([buf[p], buf[p + 1], buf[p + 2]]);
  const screen = new Uint8Array(w * h * 3);
  const frames = [];
  let delay = 0;
  let clear = -1;
  let loops = false;
  while (buf[p] !== 0x3b) {
    if (buf[p] === 0x21) {
      const label = buf[p + 1];
      p += 2;
      if (label === 0xf9) {
        delay = buf[p + 2] | (buf[p + 3] << 8);
        clear = buf[p + 1] & 1 ? buf[p + 4] : -1;
      }
      if (label === 0xff) loops = true;
      while (buf[p]) p += buf[p] + 1;
      p++;
      continue;
    }
    p++;
    const x = u16();
    const y = u16();
    const fw = u16();
    const fh = u16();
    p++;
    const min = buf[p++];
    const data = [];
    while (buf[p]) {
      data.push(...buf.slice(p + 1, p + 1 + buf[p]));
      p += buf[p] + 1;
    }
    p++;
    const out = [];
    let size = min + 1;
    let dict = [];
    const reset = () => {
      dict = Array.from({ length: (1 << min) + 2 }, (_, i) => [i]);
      size = min + 1;
    };
    reset();
    let bit = 0;
    let prev = null;
    for (;;) {
      let code = 0;
      for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
      if (code === 1 << min) {
        reset();
        prev = null;
        continue;
      }
      if (code === (1 << min) + 1) break;
      const entry = code < dict.length ? dict[code] : [...prev, prev[0]];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]]);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    for (let n = 0; n < fw * fh; n++) {
      if (out[n] === clear) continue;
      const at = ((y + Math.floor(n / fw)) * w + x + (n % fw)) * 3;
      screen.set(pal[out[n]], at);
    }
    frames.push({ delay, px: screen.slice() });
  }
  return { w, h, frames, loops };
}

function frame(w, h, paint) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...paint(x, y), 255], (y * w + x) * 4);
  return d;
}

test("a gif plays back the same pixels, skips frames that didn't change and loops", () => {
  const cols = Array.from({ length: 180 }, (_, i) => [(i * 37) & 0xf8, (i * 91) & 0xf8, (i * 13) & 0xf8]);
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) % cols.length;
  const noise = Array.from({ length: 301 * 77 }, rnd);
  const a = frame(301, 77, (x, y) => cols[noise[y * 301 + x]]);
  const b = frame(301, 77, (x, y) => (x > 40 && x < 90 && y > 10 && y < 30 ? cols[5] : cols[noise[y * 301 + x]]));
  const c = counter();
  [a, b].forEach((d) => count(c, d));
  const gif = new Gif(301, 77, pick(c));
  gif.add(a, 50);
  gif.add(b, 10);
  gif.add(b, 30);
  const out = decode(gif.end());
  assert.equal(out.w, 301);
  assert.ok(out.loops);
  assert.deepEqual(out.frames.map((f) => f.delay), [50, 40]);
  [a, b].forEach((d, i) => {
    const want = Uint8Array.from(d.filter((_, n) => n % 4 !== 3));
    assert.deepEqual(out.frames[i].px, want);
  });
});

test("colors asked to be kept stay in the palette", () => {
  const c = counter();
  count(c, frame(20, 20, () => [10, 10, 10]));
  const pal = pick(c, [[255, 59, 48]]);
  assert.deepEqual(pal[0], [255, 59, 48]);
  assert.ok(pal.length <= 255);
});
