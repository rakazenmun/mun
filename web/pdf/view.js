import { getDocument } from "./lib/pdfjs.mjs";

const box = document.getElementById("pages");
const count = document.getElementById("count");
const sizes = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const tell = (what) => parent.postMessage(what, "*");
const pages = [];
let size = 1;

async function words(page, view, at) {
  const { items } = await page.getTextContent();
  const pen = document.createElement("canvas").getContext("2d");
  const all = document.createDocumentFragment();
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [a, b, , , x, y] = it.transform;
    const [left, base] = view.convertToViewportPoint(x, y);
    const tall = Math.hypot(a, b) * view.scale;
    const span = document.createElement("span");
    span.textContent = it.str;
    pen.font = `${tall}px sans-serif`;
    const turn = -Math.atan2(b, a);
    span.style.cssText = `left:${left}px;top:${base - tall}px;font:${tall}px/1 sans-serif;transform-origin:0 100%;transform:rotate(${turn}rad) scaleX(${(it.width * view.scale) / (pen.measureText(it.str).width || 1)})`;
    all.append(span);
  }
  at.append(all);
}

async function draw(p) {
  const { page, el } = p;
  if (p.drawn === el.clientWidth) return;
  p.drawn = el.clientWidth;
  const view = page.getViewport({ scale: el.clientWidth / page.getViewport({ scale: 1 }).width });
  const sharp = Math.min(devicePixelRatio || 1, 4096 / Math.max(view.width, view.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.floor(view.width * sharp), height: Math.floor(view.height * sharp) });
  p.job?.cancel();
  p.job = page.render({ canvas, viewport: view, transform: [sharp, 0, 0, sharp, 0, 0] });
  await p.job.promise;
  el.replaceChildren(canvas);
  await words(page, view, el);
}

function lay() {
  const wide = box.clientWidth - 24;
  for (const { page, el } of pages) {
    const v = page.getViewport({ scale: 1 });
    const w = Math.min(wide, v.width * 1.5) * size;
    Object.assign(el.style, { width: `${w}px`, height: `${(w * v.height) / v.width}px` });
  }
}

const seen = new IntersectionObserver((list) => {
  for (const { isIntersecting, target } of list) {
    const p = pages[target.dataset.n];
    p.near = isIntersecting;
    if (isIntersecting) draw(p).catch(() => {});
  }
}, { root: box, rootMargin: "600px" });

function again() {
  const part = box.scrollTop / box.scrollHeight;
  lay();
  box.scrollTop = part * box.scrollHeight;
  for (const p of pages) if (p.near) draw(p).catch(() => {});
}

function zoom(by) {
  size = sizes[Math.max(0, Math.min(sizes.length - 1, sizes.indexOf(size) + by))];
  document.getElementById("less").disabled = size === sizes[0];
  document.getElementById("more").disabled = size === sizes.at(-1);
  again();
}

function where() {
  const mid = box.scrollTop + box.clientHeight / 2;
  const n = pages.findLastIndex((p) => p.el.offsetTop <= mid);
  count.textContent = `${Math.max(0, n) + 1} of ${pages.length}`;
}

async function open(data) {
  const doc = await getDocument({ data, useSystemFonts: true, isEvalSupported: false }).promise;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.n = n - 1;
    pages.push({ page, el });
    box.append(el);
    if (n === 1 || n === doc.numPages || n % 50 === 0) lay();
    if (n === 1) {
      await draw(pages[0]);
      tell("shown");
    }
    seen.observe(el);
  }
  document.getElementById("bar").hidden = false;
  where();
}

document.getElementById("less").onclick = () => zoom(-1);
document.getElementById("more").onclick = () => zoom(1);
box.addEventListener("scroll", where, { passive: true });
new ResizeObserver(again).observe(box);
let wide = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === wide) return;
  wide = innerWidth;
  for (const p of pages) p.drawn = 0;
  again();
});
addEventListener("keydown", (ev) => ev.key === "Escape" && tell("close"));
addEventListener("message", (ev) => {
  if (ev.source === parent) open(ev.data).catch(() => tell("broken"));
}, { once: true });
tell("ready");
