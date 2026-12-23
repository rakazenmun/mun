import { Gif, counter, count, pick } from "./gif.js";

export const sizes = { tall: [720, 900], square: [720, 720], wide: [960, 540] };

const pad = 24;
const top = 66;
const gap = 10;

function canvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  return Object.assign(document.createElement("canvas"), { width: w, height: h });
}

function theme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, or) => css.getPropertyValue(name).trim() || or;
  const look = {
    bg: v("--bg", "#ffffff"), card: v("--card", "#ffffff"), ink: v("--ink", "#1d1d1f"), ink2: v("--ink2", "#6e6e73"), ink3: v("--ink3", "#aeaeb2"),
    line: v("--line", "rgba(60,60,67,0.13)"), fill: v("--fill", "rgba(120,120,128,0.12)"), blue: v("--blue", "#007aff"), green: v("--green", "#34c759"),
    orange: v("--orange", "#ff9500"), red: v("--red", "#ff3b30"), me: v("--bubble-me", "#007aff"), meInk: v("--bubble-me-ink", "#ffffff"), bubble: v("--bubble", "rgba(120,120,128,0.12)"),
    font: v("--font", "system-ui, sans-serif"), mono: v("--mono", "monospace"),
  };
  const dot = canvas(1, 1).getContext("2d", { willReadFrequently: true });
  look.rgb = (c, under = look.bg) => {
    dot.clearRect(0, 0, 1, 1);
    dot.fillStyle = under;
    dot.fillRect(0, 0, 1, 1);
    dot.fillStyle = c;
    dot.fillRect(0, 0, 1, 1);
    const [r, g, b] = dot.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  };
  const [r, g, b] = look.rgb(look.blue, look.bubble);
  look.self = `rgba(${r}, ${g}, ${b}, 0.14)`;
  return look;
}

async function logo() {
  try {
    const img = new Image();
    img.src = "icon.svg";
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

function wrap(ctx, text, width, max) {
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (ctx.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = word.trimStart();
      while (ctx.measureText(line).width > width) {
        let n = line.length;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  if (max < 5) out.splice(0, out.length, ...out.filter((l) => l.trim()));
  while (out.length > 1 && !out.at(-1)) out.pop();
  if (out.length > max) {
    out.length = max;
    out[max - 1] = cut(ctx, out[max - 1] + " …", width);
  }
  return out;
}

function cut(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let n = text.length;
  while (n > 0 && ctx.measureText(text.slice(0, n) + "…").width > width) n--;
  return text.slice(0, n) + "…";
}

function box(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function layout(ctx, items, W, H, look) {
  const wide = W - pad * 2;
  const most = Math.max(4, Math.min(14, Math.floor((H - top - pad - 90) / 21)));
  const body = `15px ${look.font}`;
  const bold = `600 15px ${look.font}`;
  const small = `12.5px ${look.font}`;
  const smallBold = `600 12.5px ${look.font}`;
  const mono = `13px ${look.mono}`;
  const monoSmall = `12px ${look.mono}`;
  const lh = 21;
  const out = [];

  const bubble = (it, right) => {
    const max = Math.min(wide * 0.8, 560);
    ctx.font = body;
    const lines = it.text ? wrap(ctx, it.text, max - 28, most - 2) : [];
    const files = it.files?.length ? it.files.slice(0, 4) : [];
    const bw = Math.max(...lines.map((l) => ctx.measureText(l).width), 0) + 28;
    const bh = lines.length ? lines.length * lh + 20 : 0;
    const who = right ? 0 : 20;
    const fh = files.length ? 28 : 0;
    return {
      h: who + bh + fh,
      draw(y) {
        let at = y;
        if (who) {
          ctx.font = smallBold;
          ctx.fillStyle = look.ink;
          ctx.fillText(it.by, pad + 4, at + 13);
          const bx = pad + 4 + ctx.measureText(it.by).width;
          ctx.font = small;
          ctx.fillStyle = look.ink2;
          ctx.fillText(` to ${it.to}`, bx, at + 13);
          at += who;
        }
        if (bh) {
          const x = right ? W - pad - bw : pad;
          ctx.fillStyle = right ? look.me : look.bubble;
          box(ctx, x, at, bw, bh, 16);
          ctx.fill();
          if (it.self) {
            ctx.fillStyle = look.self;
            ctx.fill();
          }
          ctx.font = body;
          ctx.fillStyle = right ? look.meInk : look.ink;
          lines.forEach((l, i) => ctx.fillText(l, x + 14, at + 10 + 15 + i * lh));
          at += bh;
        }
        if (fh) {
          ctx.font = small;
          let x = right ? W - pad : pad;
          for (const f of right ? [...files].reverse() : files) {
            const t = cut(ctx, f, 200);
            const fw = ctx.measureText(t).width + 16;
            if (right) x -= fw;
            ctx.fillStyle = look.fill;
            box(ctx, x, at + 6, fw, 22, 8);
            ctx.fill();
            ctx.fillStyle = look.ink2;
            ctx.fillText(t, x + 8, at + 21);
            x += right ? -6 : fw + 6;
          }
        }
      },
    };
  };

  for (const it of items) {
    if (it.k === "me") out.push(bubble(it, true));
    else if (it.k === "msg") out.push(bubble(it, false));
    else if (it.k === "text") {
      ctx.font = body;
      const lines = wrap(ctx, it.text, wide, most);
      out.push({
        h: lines.length * lh,
        draw(y) {
          ctx.font = body;
          ctx.fillStyle = look.ink;
          lines.forEach((l, i) => ctx.fillText(l, pad, y + 15 + i * lh));
        },
      });
    } else if (it.k === "think") {
      ctx.font = small;
      const lines = wrap(ctx, it.text, wide - 14, 3);
      out.push({
        h: 20 + lines.length * 18 + 4,
        draw(y) {
          ctx.font = small;
          ctx.fillStyle = look.ink2;
          ctx.fillText(`${it.head} ›`, pad, y + 13);
          ctx.fillStyle = look.line;
          ctx.fillRect(pad, y + 22, 2, lines.length * 18);
          ctx.fillStyle = look.ink2;
          lines.forEach((l, i) => ctx.fillText(l, pad + 14, y + 35 + i * 18));
        },
      });
    } else if (it.k === "tool") {
      ctx.font = monoSmall;
      const outs = it.out ? wrap(ctx, it.out.replace(/\s+$/, ""), wide - 24, 4) : [];
      const oh = outs.length ? outs.length * 18 + 16 : 0;
      const tint = { failed: look.red, denied: look.red, waiting: look.orange, running: look.green }[it.status];
      out.push({
        h: 36 + oh,
        draw(y) {
          const h = 36 + oh;
          ctx.fillStyle = look.card;
          box(ctx, pad, y, wide, h, 10);
          ctx.fill();
          if (it.status === "waiting") {
            ctx.globalAlpha = 0.09;
            ctx.fillStyle = look.orange;
            ctx.fill();
            ctx.globalAlpha = 1;
          }
          ctx.strokeStyle = it.status === "waiting" ? look.orange : look.line;
          ctx.lineWidth = 1;
          box(ctx, pad + 0.5, y + 0.5, wide - 1, h - 1, 10);
          ctx.stroke();
          ctx.font = small;
          ctx.fillStyle = look.ink2;
          ctx.fillText(cut(ctx, it.verb, 80), pad + 12, y + 23);
          ctx.font = small;
          const r = cut(ctx, it.result || "", 160);
          const rw = ctx.measureText(r).width;
          ctx.fillStyle = tint || look.ink2;
          ctx.fillText(r, pad + wide - 12 - rw, y + 23);
          ctx.font = mono;
          ctx.fillStyle = look.ink;
          ctx.fillText(cut(ctx, it.label || "", wide - 104 - rw - 22), pad + 104, y + 23);
          if (oh) {
            ctx.fillStyle = look.line;
            ctx.fillRect(pad + 1, y + 36, wide - 2, 1);
            ctx.font = monoSmall;
            ctx.fillStyle = look.ink2;
            outs.forEach((l, i) => ctx.fillText(l, pad + 12, y + 36 + 8 + 13 + i * 18));
          }
        },
      });
    } else if (it.k === "ask") {
      const inner = wide - 32;
      ctx.font = small;
      const aw = ctx.measureText(it.answer).width;
      ctx.font = body;
      const head = wrap(ctx, `${it.by} ${it.line}`, inner - aw - 14, 3);
      ctx.font = mono;
      const what = it.what ? wrap(ctx, it.what, inner, 3) : [];
      ctx.font = small;
      const more = [...(it.plan ? wrap(ctx, it.plan, inner, most - 3) : []), ...it.more.flatMap((m) => wrap(ctx, m, inner, 3))];
      const h = 18 + head.length * lh + (what.length + more.length) * 19;
      out.push({
        h,
        draw(y) {
          ctx.fillStyle = look.card;
          box(ctx, pad, y, wide, h, 10);
          ctx.fill();
          ctx.strokeStyle = look.line;
          ctx.lineWidth = 1;
          box(ctx, pad + 0.5, y + 0.5, wide - 1, h - 1, 10);
          ctx.stroke();
          ctx.fillStyle = it.no ? look.red : look.green;
          ctx.fillRect(pad, y + 4, 3, h - 8);
          ctx.font = small;
          ctx.fillText(it.answer, W - pad - 14 - aw, y + 24);
          let at = y + 24;
          ctx.font = body;
          ctx.fillStyle = look.ink;
          for (const l of head) {
            ctx.fillText(l, pad + 16, at);
            at += lh;
          }
          ctx.font = mono;
          for (const l of what) {
            ctx.fillText(l, pad + 16, at);
            at += 19;
          }
          ctx.font = small;
          ctx.fillStyle = look.ink2;
          for (const l of more) {
            ctx.fillText(l, pad + 16, at);
            at += 19;
          }
        },
      });
    } else if (it.k === "error") {
      ctx.font = bold;
      const lines = wrap(ctx, it.text, wide - 32, 4);
      out.push({
        h: lines.length * lh + 20,
        draw(y) {
          const h = lines.length * lh + 20;
          ctx.fillStyle = look.card;
          box(ctx, pad, y, wide, h, 10);
          ctx.fill();
          ctx.strokeStyle = look.line;
          box(ctx, pad + 0.5, y + 0.5, wide - 1, h - 1, 10);
          ctx.stroke();
          ctx.fillStyle = look.orange;
          ctx.fillRect(pad, y + 4, 3, h - 8);
          ctx.font = bold;
          ctx.fillStyle = look.ink;
          lines.forEach((l, i) => ctx.fillText(l, pad + 16, y + 10 + 15 + i * lh));
        },
      });
    } else {
      ctx.font = small;
      const lines = wrap(ctx, it.text, wide, 3);
      out.push({
        h: lines.length * 18,
        draw(y) {
          ctx.font = small;
          ctx.fillStyle = look.ink2;
          ctx.textAlign = "center";
          lines.forEach((l, i) => ctx.fillText(l, W / 2, y + 13 + i * 18));
          ctx.textAlign = "left";
        },
      });
    }
  }
  return out;
}

function hold(it, n) {
  if (it.k === "tool") return 45;
  if (it.k === "ask") return Math.min(320, 130 + n * 12);
  if (it.k === "think") return 70;
  if (it.k === "note" || it.k === "error") return 90;
  return Math.min(320, 70 + n * 7);
}

function plan(items, boxes, view) {
  let y = 0;
  const at = boxes.map((b) => {
    const here = y;
    y += b.h + gap;
    return here;
  });
  const steps = items.map((it, i) => ({ i, scroll: Math.max(0, at[i] + boxes[i].h - view), hold: hold(it, Math.round(boxes[i].h / 21)) }));
  const total = steps.reduce((n, s) => n + s.hold + 9, 0);
  const fit = total > 4500 ? Math.max(0.3, 4500 / total) : 1;
  const frames = [];
  const slide = fit < 1 ? [1] : [0.45, 0.8, 1];
  let last = 0;
  for (const s of steps) {
    s.scroll = Math.max(s.scroll, last);
    if (fit < 1 && s.scroll > last) s.scroll = Math.max(s.scroll, Math.min(at[s.i] - 40, at.at(-1) + boxes.at(-1).h - view));
    (s.i ? slide : [1]).forEach((t, n, all) => {
      const e = 1 - (1 - t) ** 3;
      frames.push({ upto: s.i, scroll: last + (s.scroll - last) * e, lift: (1 - e) * 18, delay: n === all.length - 1 ? Math.max(20, s.hold * fit) : 3 });
    });
    last = s.scroll;
  }
  frames.at(-1).delay += 300;
  return { at, frames };
}

export async function makeGif(run, opts = {}, tick = () => {}) {
  const [W, H] = sizes[opts.size] || sizes.tall;
  const look = theme();
  const icon = await logo();
  const cv = canvas(W, H);
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.textBaseline = "alphabetic";
  const boxes = layout(ctx, run.items, W, H, look);
  const view = H - top - pad;
  const { at, frames } = plan(run.items, boxes, view);
  const when = new Date(run.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const draw = (f) => {
    ctx.fillStyle = look.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, H - top);
    ctx.clip();
    for (let i = 0; i <= f.upto; i++) {
      let y = top + 14 + at[i] - Math.round(f.scroll);
      if (i === f.upto && f.lift) y += Math.round(f.lift);
      if (y > H || y + boxes[i].h < top) continue;
      boxes[i].draw(y);
    }
    ctx.restore();
    ctx.fillStyle = look.bg;
    ctx.fillRect(0, 0, W, top);
    ctx.fillStyle = look.line;
    ctx.fillRect(0, top, W, 1);
    if (icon) ctx.drawImage(icon, pad, 17, 32, 32);
    ctx.font = `600 17px ${look.font}`;
    ctx.fillStyle = look.ink;
    ctx.fillText(cut(ctx, run.name, W / 2), pad + 44, 30);
    ctx.font = `12.5px ${look.font}`;
    ctx.fillStyle = look.ink2;
    ctx.fillText(cut(ctx, `${run.model} · ${when}`, W / 2), pad + 44, 49);
    ctx.textAlign = "right";
    ctx.fillStyle = look.ink3;
    ctx.fillText("github.com/rakazenmun/mun", W - pad, 40);
    ctx.textAlign = "left";
  };

  const c = counter();
  const every = Math.max(1, Math.floor(frames.length / 40));
  for (let i = 0; i < frames.length; i += every) {
    draw(frames[i]);
    count(c, ctx.getImageData(0, 0, W, H).data, 3);
  }
  const keep = [look.bg, look.ink, look.ink2, look.ink3, look.blue, look.green, look.orange, look.red, look.me, look.meInk].map((x) => look.rgb(x));
  keep.push(look.rgb(look.bubble), look.rgb(look.line), look.rgb(look.card));
  const gif = new Gif(W, H, pick(c, keep));
  for (let i = 0; i < frames.length; i++) {
    draw(frames[i]);
    gif.add(ctx.getImageData(0, 0, W, H).data, frames[i].delay);
    if (i % 3 === 0) {
      tick(i / frames.length);
      await new Promise((r) => setTimeout(r));
      if (opts.stop?.()) return null;
    }
  }
  tick(1);
  return new Blob([gif.end()], { type: "image/gif" });
}
