const scenes = [...document.querySelectorAll("[data-scene]")];
const vh = () => window.innerHeight;
const clamp = (v) => Math.min(1, Math.max(0, v));

const words = document.querySelector(".reveal-words");
words.innerHTML = words.textContent.trim().split(/\s+/).map((w) => `<span class="w">${w}</span>`).join(" ");
const wordEls = [...words.querySelectorAll(".w")];

const rooms = [...document.querySelectorAll(".room")].map((el) => ({
  el,
  last: -1,
  sets: [el.querySelectorAll(".steps li"), el.querySelectorAll(".swap img"), el.querySelectorAll(".dots i")].map((n) => [...n]),
}));

const themes = document.querySelector(".themes");
const looks = [...themes.querySelectorAll(".th-stack img")];
const chips = themes.querySelector(".th-chips");
chips.innerHTML = looks.map((img) => `<span>${img.dataset.name}</span>`).join("");
const chipEls = [...chips.children];
const themeName = themes.querySelector(".th-name");
let lastLook = -1;

const replay = document.querySelector(".replay");
const frames = [...replay.querySelectorAll(".rp-frames img")];
const stepText = replay.querySelector(".rp-step");
let lastFrame = -1;

function split(root, out) {
  for (const node of [...root.childNodes]) {
    if (node.nodeType === 3) {
      const bits = node.textContent.split(/(\s+)/);
      const frag = document.createDocumentFragment();
      for (const b of bits) {
        if (!b) continue;
        if (/^\s+$/.test(b)) { frag.append(b); continue; }
        const w = document.createElement("span");
        w.className = "w";
        w.textContent = b;
        frag.append(w);
        out.push(w);
      }
      node.replaceWith(frag);
    } else if (node.matches(".chip, code")) {
      node.classList.add("w");
      out.push(node);
    } else {
      split(node, out);
    }
  }
  return out;
}

const thinkEl = document.querySelector(".think2");
const thinkWords = split(thinkEl.querySelector(".type"), []);

const runEl = document.querySelector(".cards2");
const plan = [];
let units = 0;
for (const step of runEl.querySelectorAll(".step")) {
  const who = step.querySelector(".who");
  if (who) plan.push({ el: who, at: units, kind: "who" });
  const typed = step.matches(".type") ? step : step.querySelector(".type");
  if (typed) for (const w of split(typed, [])) plan.push({ el: w, at: units++, kind: "w" });
  else { plan.push({ el: step, at: units, kind: "tool" }); units += 5; }
}

function type(list, n) {
  let tip = null;
  list.forEach((w, i) => {
    const on = i < n;
    w.classList.toggle("on", on);
    if (on) tip = w;
    w.classList.remove("tip");
  });
  if (tip && n < list.length) tip.classList.add("tip");
}

const boxes = [thinkEl.querySelector(".ui"), runEl.querySelector(".ui")];
function fit() {
  for (const b of boxes) {
    b.style.minHeight = "";
    b.classList.add("all");
    b.style.minHeight = b.offsetHeight + "px";
    b.classList.remove("all");
  }
}

function pinned(el) {
  return getComputedStyle(el.querySelector(":scope > .stick")).position === "sticky";
}

function span(p, el) {
  return pinned(el) ? clamp((p - .08) / .8) : clamp((p - .12) / .4);
}

const gal = document.querySelector(".hgal");
const track = gal.querySelector(".hg-track");

function progress(el) {
  const r = el.getBoundingClientRect();
  const sticky = el.querySelector(":scope > .stick");
  if (sticky && getComputedStyle(sticky).position === "sticky") {
    const run = r.height - vh();
    return clamp(-r.top / run);
  }
  return clamp((vh() - r.top) / (vh() + r.height));
}

function size() {
  const pinned = getComputedStyle(gal.querySelector(".stick")).position === "sticky";
  const dist = pinned ? Math.max(0, track.scrollWidth - innerWidth) : 0;
  gal.style.setProperty("--dist", dist + "px");
  gal.style.height = pinned ? dist + vh() * 1.4 + "px" : "";
}

function frame() {
  const ps = new Map();
  for (const el of scenes) {
    const p = progress(el);
    ps.set(el, p);
    el.style.setProperty("--p", p.toFixed(4));
  }

  const lit = Math.round(ps.get(words.closest("[data-scene]")) * 1.25 * wordEls.length);
  wordEls.forEach((w, i) => w.classList.toggle("on", i < lit));

  type(thinkWords, Math.round(span(ps.get(thinkEl), thinkEl) * thinkWords.length));

  const at = span(ps.get(runEl), runEl) * units;
  const typedWords = [];
  let fresh = null;
  for (const item of plan) {
    if (item.kind === "w") { typedWords.push(item.el); continue; }
    const on = at > item.at;
    item.el.classList.toggle("on", on);
    if (item.kind === "tool") {
      item.el.classList.remove("fresh");
      if (on && at < item.at + 5) fresh = item.el;
    }
  }
  if (fresh) fresh.classList.add("fresh");
  type(typedWords, plan.filter((i) => i.kind === "w" && at > i.at).length);

  for (const room of rooms) {
    const n = room.sets[0].length;
    const idx = Math.min(n - 1, Math.floor(ps.get(room.el) * n));
    if (idx === room.last) continue;
    room.last = idx;
    room.sets.forEach((set) => set.forEach((el, i) => el.classList.toggle("on", i === idx)));
  }

  const tp = clamp((ps.get(themes) - .06) / .88) * (looks.length - 1);
  looks.forEach((img, i) => {
    const w = i === 0 ? 1 : clamp(tp - (i - 1));
    img.style.clipPath = `inset(0 ${((1 - w) * 100).toFixed(2)}% 0 0)`;
  });
  const cur = Math.min(looks.length - 1, Math.round(tp));
  if (cur !== lastLook) {
    lastLook = cur;
    themes.style.setProperty("--tc", looks[cur].dataset.c);
    themeName.textContent = looks[cur].dataset.name + ".";
    themeName.classList.remove("bump");
    void themeName.offsetWidth;
    themeName.classList.add("bump");
    chipEls.forEach((c, i) => c.classList.toggle("on", i === cur));
  }

  const f = Math.min(frames.length - 1, Math.floor(ps.get(replay) * frames.length));
  if (f !== lastFrame) {
    lastFrame = f;
    frames.forEach((img, i) => img.classList.toggle("on", i === f));
    stepText.textContent = `Step ${f + 1} of ${frames.length}`;
  }
}

let ticking = false;
const ask = () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { frame(); ticking = false; });
};
addEventListener("scroll", ask, { passive: true });
addEventListener("resize", () => { fit(); size(); ask(); });
addEventListener("load", () => { fit(); size(); ask(); });
fit();
size();
frame();

const seen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}, { rootMargin: "0px 0px -12% 0px" });
document.querySelectorAll(".fade").forEach((el) => seen.observe(el));

document.querySelectorAll("img").forEach((img) => {
  let tries = 0;
  const again = () => {
    if (tries >= 5) return;
    tries++;
    const url = img.getAttribute("src").split("?")[0];
    setTimeout(() => { img.src = url + "?r=" + tries; }, 400 * tries * tries);
  };
  img.addEventListener("error", again);
  if (img.complete && !img.naturalWidth) again();
});
