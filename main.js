const scenes = [...document.querySelectorAll("[data-scene]")];
const vh = () => window.innerHeight;

const words = document.querySelector(".reveal-words");
words.innerHTML = words.textContent.trim().split(/\s+/).map((w) => `<span class="w">${w}</span>`).join(" ");
const wordEls = [...words.querySelectorAll(".w")];

const room = document.querySelector(".room");
const steps = [...room.querySelectorAll(".steps li")];
const shots = [...room.querySelectorAll(".swap img")];
const dots = [...room.querySelectorAll(".dots i")];

function progress(el) {
  const r = el.getBoundingClientRect();
  const sticky = el.querySelector(":scope > .stick");
  if (sticky && getComputedStyle(sticky).position === "sticky") {
    const run = r.height - vh();
    return Math.min(1, Math.max(0, -r.top / run));
  }
  return Math.min(1, Math.max(0, (vh() - r.top) / (vh() + r.height)));
}

let last = -1;
function frame() {
  for (const el of scenes) el.style.setProperty("--p", progress(el).toFixed(4));

  const wp = progress(words.closest("[data-scene]"));
  const lit = Math.round(wp * 1.25 * wordEls.length);
  wordEls.forEach((w, i) => w.classList.toggle("on", i < lit));

  const rp = progress(room);
  const idx = Math.min(steps.length - 1, Math.floor(rp * steps.length));
  if (idx !== last) {
    last = idx;
    [steps, shots, dots].forEach((set) => set.forEach((el, i) => el.classList.toggle("on", i === idx)));
  }
}

let ticking = false;
const ask = () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { frame(); ticking = false; });
};
addEventListener("scroll", ask, { passive: true });
addEventListener("resize", ask);
frame();

const seen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}, { rootMargin: "0px 0px -12% 0px" });
document.querySelectorAll(".fade").forEach((el) => seen.observe(el));
