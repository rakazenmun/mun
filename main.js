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
addEventListener("resize", () => { size(); ask(); });
addEventListener("load", () => { size(); ask(); });
size();
frame();

const seen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}, { rootMargin: "0px 0px -12% 0px" });
document.querySelectorAll(".fade").forEach((el) => seen.observe(el));
