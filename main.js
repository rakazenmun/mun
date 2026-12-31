const scenes = [...document.querySelectorAll("[data-scene]")];
const vh = () => window.innerHeight;
const clamp = (v) => Math.min(1, Math.max(0, v));

const calm = matchMedia("(prefers-reduced-motion: reduce)");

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

const debate = document.querySelector(".debate");
const turns = [...debate.querySelectorAll(".db-frames img")];
let lastTurn = -1;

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
  if (typed) for (const w of split(typed, [])) plan.push({ el: w, at: units, kind: "w" }), (units += .6);
  else { plan.push({ el: step, at: units, kind: "tool" }); units += 5; }
}

const runWords = plan.filter((i) => i.kind === "w").map((i) => i.el);
const runAt = plan.filter((i) => i.kind === "w").map((i) => i.at);

function type(list, n) {
  if (list.shown === n) return;
  list.shown = n;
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

function pins() {
  for (const el of scenes) {
    const st = el.querySelector(":scope > .stick");
    el.pin = !!st && getComputedStyle(st).position === "sticky";
  }
}

function span(p, el) {
  return el.pin ? clamp((p + .08) / .92) : clamp((p - .12) / .4);
}

const gal = document.querySelector(".hgal");
const track = gal.querySelector(".hg-track");

function progress(el) {
  const r = el.getBoundingClientRect();
  if (el.pin) return clamp(-r.top / (r.height - vh()));
  return clamp((vh() - r.top) / (vh() + r.height));
}

function size() {
  pins();
  const dist = gal.pin ? Math.max(0, track.scrollWidth - innerWidth) : 0;
  gal.style.setProperty("--dist", dist + "px");
  gal.style.height = gal.pin ? dist + vh() * 1.4 + "px" : "";
}

const tls = [...document.querySelectorAll("[data-tl]")];
const palItems = [];
for (const n of ["Atlas", "Forge", "Iris", "Scout"]) palItems.push([n, "Ember launch"]);
for (const n of ["New Agent", "Add API Key", "New Project", "Import Team", "Export Team"]) palItems.push([n, "Action"]);
for (const n of ["Chat", "Dashboard", "Agents", "Tasks", "Projects", "Settings", "Race", "Debate", "Scores"]) palItems.push([n, "Page"]);
for (const n of ["API Keys", "Local Models", "Router", "Rules", "Sandbox", "Other Devices", "MCP Servers", "Plugins", "Theme Studio", "Alerts Settings", "Walls Settings", "Boxes Settings", "Phone Settings", "Memory Cap"]) palItems.push([n, "Settings"]);
palItems.push(["Add Plugin", "Action"], ["Theme: mun", "Theme Studio"]);
for (const n of ["Pastel", "Neon", "OLED", "Paper", "Terminal", "Arctic", "Sunset", "Candy", "High Contrast"]) palItems.push(["Theme: " + n, "Theme Studio"]);

function found(q) {
  if (!q) return palItems;
  return palItems.map((it) => {
    const t = (it[0] + " " + it[1]).toLowerCase();
    let i = 0;
    for (const c of q) {
      i = t.indexOf(c, i);
      if (i < 0) return null;
      i++;
    }
    return [it, t.startsWith(q) ? 0 : t.includes(q) ? 1 : 2];
  }).filter(Boolean).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}

const nums = (v) => v.split(/[,:]/).map(Number);
for (const el of tls) {
  el.marks = [...el.querySelectorAll("[data-at],[data-off]")].map((m) => ({ m, at: m.dataset.at ? +m.dataset.at : -1, off: m.dataset.off ? +m.dataset.off : 2 }));
  el.keys = [...el.querySelectorAll("[data-press]")].map((m) => ({ m, ts: nums(m.dataset.press) }));
  el.texts = [...el.querySelectorAll("[data-chars],[data-type]")].map((m) => {
    const words = !!m.dataset.type;
    const [a, b] = nums(m.dataset.chars || m.dataset.type);
    const full = m.textContent;
    return { m, a, b, full, parts: words ? full.split(/(?<= )/) : [...full], last: -1 };
  });
  el.qs = [...el.querySelectorAll("[data-q]")].map((m) => {
    const [, start, end, text] = m.dataset.q.split(":");
    return { m, list: m.nextElementSibling, start: +start, end: +end, text, last: null };
  });
}

function palRender(q, p) {
  const n = Math.round(clamp((p - q.start) / (q.end - q.start)) * q.text.length);
  const typed = q.text.slice(0, n);
  const go = p >= q.end + .06;
  const key = typed + go;
  if (key === q.last) return;
  q.last = key;
  q.m.classList.toggle("empty", !typed);
  q.m.innerHTML = (typed || "Search chats, agents, projects, pages and actions") + (go ? "" : '<i class="car"></i>');
  if (!typed) q.m.insertBefore(q.m.lastChild, q.m.firstChild);
  q.list.innerHTML = found(typed).slice(0, 7).map((it, i) => `<div class="k-row${i ? "" : " sel"}${!i && go ? " go" : ""}">${it[0]}<span>${it[1]}</span></div>`).join("");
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
  for (const q of el.qs) palRender(q, p);
  for (const t of el.texts) {
    const n = Math.round(clamp((p - t.a) / (t.b - t.a)) * t.parts.length);
    const live = p >= t.a && p < t.b + .02;
    const key = n * 2 + live;
    if (key === t.last) continue;
    t.last = key;
    t.m.textContent = t.parts.slice(0, n).join("");
    if (live) t.m.insertAdjacentHTML("beforeend", '<i class="car"></i>');
    t.m.classList.toggle("typing", live);
  }
}

function stage() {
  for (const st of document.querySelectorAll(".f-stage")) {
    const win = st.querySelector(".win");
    const cs = getComputedStyle(win);
    const cap = st.querySelector(".f-cap");
    const room = st.clientHeight - (cap ? cap.offsetHeight + 16 : 0) - 24;
    const s = Math.min(1, st.clientWidth / parseFloat(cs.getPropertyValue("--W")), room / parseFloat(cs.getPropertyValue("--H")));
    st.style.setProperty("--s", s.toFixed(4));
  }
}

const ready = (img) => img.complete && img.naturalWidth > 0;

function flip(list, n) {
  let i = n;
  while (i > 0 && !ready(list[i])) i--;
  if (list.up === i) return;
  list.up = i;
  list.forEach((img, k) => img.classList.toggle("on", k === i));
}

const small = matchMedia("(max-width: 900px)");
const decks = [...document.querySelectorAll(".nw")].map((el) => ({
  el,
  lead: -1,
  cards: [...el.querySelectorAll(".nw-card")].map((el) => ({ el, video: el.querySelector("video"), stop: el.querySelector(".nw-stop"), held: calm.matches })),
}));

function film({ cards }) {
  for (const { video } of cards) {
    const m = video.dataset.clip + (small.matches ? "-m" : "");
    if (video.dataset.on === m) continue;
    video.dataset.on = m;
    video.poster = m + ".webp";
    video.src = m + ".mp4?v=2";
  }
}

function mark(c) {
  c.stop.classList.toggle("off", c.held);
  c.stop.setAttribute("aria-label", c.held ? "Play the clip" : "Pause the clip");
}

for (const deck of decks) {
  const { el, cards } = deck;
  for (const c of cards) {
    c.stop.hidden = false;
    mark(c);
    c.stop.addEventListener("click", () => {
      c.held = !c.held;
      mark(c);
      if (c.held) c.video.pause();
      else c.video.play().catch(() => {});
    });
  }
  small.addEventListener("change", () => cards[0].video.dataset.on && film(deck));

  const flat = new IntersectionObserver((list) => {
    if (el.pin) return;
    for (const e of list) {
      const c = cards.find((x) => x.video === e.target);
      if (!e.isIntersecting) c.video.pause();
      else if (!c.held) c.video.play().catch(() => {});
    }
  }, { threshold: .4 });

  const reel = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    reel.disconnect();
    film(deck);
    cards[0].video.preload = "auto";
    for (const c of cards) flat.observe(c.video);
  }, { rootMargin: "120% 0px" });
  reel.observe(el);
}

function deal(deck, p) {
  const { el: box, cards } = deck;
  const n = cards.length;
  const at = clamp((p - .03) / .94) * (n - .25);
  cards.forEach(({ el }, i) => {
    const e = i ? clamp((at - i + .45) / .45) : 1;
    const x = i < n - 1 ? clamp((at - i - .55) / .45) : 0;
    el.style.setProperty("--e", (1 - (1 - e) ** 3).toFixed(4));
    el.style.setProperty("--x", x.toFixed(4));
    el.classList.toggle("near", e > 0 && x < 1);
  });
  const now = p > 0 && p < 1 ? Math.min(n - 1, Math.floor(at + .2)) : -1;
  if (now === deck.lead) return;
  deck.lead = now;
  if (now >= 0) box.style.setProperty("--tone", cards[now].el.dataset.tone);
  if (!box.pin) return;
  if (now >= 0 && cards[now + 1]) cards[now + 1].video.preload = "auto";
  cards.forEach((c, i) => {
    if (i !== now) return c.video.pause();
    if (c.held) return;
    c.video.currentTime = 0;
    c.video.play().catch(() => {});
  });
}

function edge(el) {
  const r = el.getBoundingClientRect();
  const off = clamp(Math.max(r.top * 25, (innerHeight - r.bottom) * 14 + innerHeight) / innerHeight).toFixed(2);
  if (el.off !== off) el.style.setProperty("--off", (el.off = off));
}

function frame() {
  const ps = new Map(scenes.map((el) => [el, progress(el)]));
  for (const [el, p] of ps) {
    if (el.pin) edge(el);
    if (el.at === p) continue;
    el.at = p;
    el.style.setProperty("--p", p.toFixed(4));
    if (el.marks) tlFrame(el, p);
  }

  const lit = Math.round(ps.get(words.closest("[data-scene]")) * 1.25 * wordEls.length);
  wordEls.forEach((w, i) => w.classList.toggle("on", i < lit));

  for (const d of decks) deal(d, ps.get(d.el));

  type(thinkWords, Math.round(span(ps.get(thinkEl), thinkEl) * thinkWords.length));

  const at = span(ps.get(runEl), runEl) * units;
  let fresh = null;
  for (const item of plan) {
    if (item.kind === "w") continue;
    const on = at > item.at;
    item.el.classList.toggle("on", on);
    if (item.kind === "tool") {
      item.el.classList.remove("fresh");
      if (on && at < item.at + 5) fresh = item.el;
    }
  }
  if (fresh) fresh.classList.add("fresh");
  type(runWords, runAt.filter((n) => at > n).length);

  for (const room of rooms) {
    const n = room.sets[0].length;
    const idx = Math.min(n - 1, Math.floor(ps.get(room.el) * n));
    if (idx === room.last) continue;
    room.last = idx;
    room.sets.forEach((set) => set.forEach((el, i) => el.classList.toggle("on", i === idx)));
  }

  const tp = clamp((ps.get(themes) - .06) / .88) * (looks.length - 1);
  looks.forEach((img, i) => {
    const w = i === 0 ? 1 : ready(img) ? clamp(tp - (i - 1)) : 0;
    if (img.wipe === w) return;
    img.wipe = w;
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
  flip(frames, f);
  if (f !== lastFrame) {
    lastFrame = f;
    stepText.textContent = `Step ${f + 1} of ${frames.length}`;
  }

  const t = Math.min(turns.length - 1, Math.floor(clamp((ps.get(debate) - .04) / .9) * turns.length));
  flip(turns, t);
  if (t !== lastTurn) {
    lastTurn = t;
    debate.dataset.up = turns[t].dataset.side;
  }
}

let ticking = false;
const ask = () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { frame(); ticking = false; });
};
addEventListener("scroll", ask, { passive: true });
let wide = innerWidth;
addEventListener("resize", () => {
  if (innerWidth !== wide) fit();
  wide = innerWidth;
  size();
  stage();
  ask();
});
addEventListener("load", () => { fit(); size(); stage(); ask(); });
fit();
size();
stage();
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
    setTimeout(() => {
      img.removeAttribute("srcset");
      img.src = url + "?r=" + tries;
    }, 400 * tries * tries);
  };
  img.addEventListener("load", ask);
  img.addEventListener("error", again);
  if (img.complete && !img.naturalWidth) again();
});

const near = new IntersectionObserver((list) => {
  for (const e of list) {
    if (!e.isIntersecting) continue;
    near.unobserve(e.target);
    e.target.querySelectorAll("img").forEach((img) => (img.loading = "eager"));
  }
}, { rootMargin: "150% 0px" });
document.querySelectorAll(".kpal, .themes, .replay, .debate").forEach((el) => near.observe(el));

const dl = document.querySelector(".dl");
const ua = navigator.userAgent;
const phone = /Android|iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
if (/Mac/.test(ua) && !phone) document.querySelector(".dl-size").textContent = "3.5 GB";

async function links() {
  const res = await fetch("https://api.github.com/repos/rakazenmun/mun/releases/latest");
  if (!res.ok) return;
  const { assets } = await res.json();
  for (const a of dl.querySelectorAll("[data-file]")) {
    const file = assets.find((f) => f.name.endsWith(a.dataset.file));
    if (file) a.href = file.browser_download_url;
  }
  const picks = [...dl.querySelectorAll("[data-pick]")];
  const open = (a) => {
    for (const b of picks) {
      const on = b === a && b.getAttribute("aria-expanded") === "false";
      b.setAttribute("aria-expanded", on);
      b.parentElement.classList.toggle("open", on);
    }
  };
  for (const a of picks) {
    a.setAttribute("role", "button");
    a.setAttribute("aria-expanded", "false");
    a.setAttribute("aria-controls", a.dataset.pick);
    a.addEventListener("click", (e) => { e.preventDefault(); open(a); });
    a.addEventListener("keydown", (e) => { if (e.key === " ") { e.preventDefault(); open(a); } });
  }
}

const soon = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) return;
  soon.disconnect();
  links().catch(() => {});
}, { rootMargin: "150% 0px" });
if (!phone) soon.observe(dl);
