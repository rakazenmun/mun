const scenes = [...document.querySelectorAll("[data-scene]")];
const vh = () => window.innerHeight;
const clamp = (v) => Math.min(1, Math.max(0, v));
const nums = (v) => v.split(/[,:]/).map(Number);

function progress(el) {
  const r = el.getBoundingClientRect();
  const sticky = el.querySelector(":scope > .stick");
  if (sticky && getComputedStyle(sticky).position === "sticky") return clamp(-r.top / (r.height - vh()));
  return clamp((vh() - r.top) / (vh() + r.height));
}

const tls = [...document.querySelectorAll("[data-tl]")];
for (const el of tls) {
  el.marks = [...el.querySelectorAll("[data-at],[data-off]")].map((m) => ({ m, at: m.dataset.at ? +m.dataset.at : -1, off: m.dataset.off ? +m.dataset.off : 2 }));
  el.keys = [...el.querySelectorAll("[data-press]")].map((m) => ({ m, ts: nums(m.dataset.press) }));
  el.parts = el.dataset.parts ? nums(el.dataset.parts) : null;
  el.cards = [...el.querySelectorAll(".tri")];
}

function tlFrame(el, p) {
  for (const { m, at, off } of el.marks) m.classList.toggle("hide", !(p >= at && p < off));
  let flash = 0;
  for (const { m, ts } of el.keys) {
    let on = false;
    for (const t of ts) {
      if (p >= t && p < t + .035) on = true;
      if (p >= t) flash = Math.max(flash, 1 - (p - t) / .07);
    }
    m.classList.toggle("press", on);
  }
  el.style.setProperty("--flash", clamp(flash).toFixed(3));
  if (!el.parts) return;
  let idx = 0;
  el.parts.forEach((t, i) => { if (p >= t) idx = i; });
  idx = Math.min(idx, el.cards.length - 1);
  el.cards.forEach((c, i) => {
    c.classList.toggle("cur", i === idx);
    c.classList.toggle("done", i < idx);
  });
}

function stage() {
  for (const st of document.querySelectorAll(".f-stage")) {
    const cs = getComputedStyle(st.querySelector(".win"));
    const cap = st.querySelector(".f-cap");
    const room = st.clientHeight - (cap ? cap.offsetHeight + 16 : 0) - 24;
    const s = Math.min(1, st.clientWidth / parseFloat(cs.getPropertyValue("--W")), room / parseFloat(cs.getPropertyValue("--H")));
    st.style.setProperty("--s", s.toFixed(4));
  }
}

function frame() {
  for (const el of scenes) {
    el.p = progress(el);
    el.style.setProperty("--p", el.p.toFixed(4));
  }
  for (const el of tls) tlFrame(el, el.p);
}

let ticking = false;
const ask = () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { frame(); ticking = false; });
};
addEventListener("scroll", ask, { passive: true });
addEventListener("resize", () => { stage(); ask(); });
addEventListener("load", () => { stage(); ask(); });
stage();
frame();

const seen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}, { rootMargin: "0px 0px -12% 0px" });
document.querySelectorAll(".fade").forEach((el) => seen.observe(el));
