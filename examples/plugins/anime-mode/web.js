import { aura, clamp, cracks, ring, rush, shards, shatter, spark } from "./draw.js";
import { eyes } from "./eyes.js";

const hues = [22, 205, 272, 48, 128, 335, 172, 0, 232, 88];
const tests = /^(?:cd [^&]+&& *)?(?:(?:npm|npx|yarn|pnpm|bun|node|deno|python3?|cargo|go|make|mvn|gradle|dotnet|php|ruby|bundle)\b.*\btests?\b|(?:jest|vitest|pytest|mocha|rspec|phpunit|tox|ava)\b)/;
const moves = { write_file: "WRITE", edit_file: "EDIT", move_file: "MOVE", delete_file: "DELETE", read_file: "READ", list_files: "LOOK", search_files: "SEARCH", view_page: "LOOK", run_command: "RUN", computer: "CLICK", fetch_url: "OPEN", open_url: "OPEN", web_search: "SEARCH", test: "TEST" };
const FRAME = 33;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const clean = (s) => String(s ?? "").replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim();
const base = (s) => clean(s).replace(/[\\/]+$/, "").split(/[\\/]/).pop();

export default function (mun) {
  const seen = new Map();
  const runs = new Map();
  const heat = new Map();
  const since = new Map();
  const won = new Set();
  let fx = [];
  let bits = [];
  let frame = 0;
  let last = 0;
  let typed = 0;
  let show = null;
  let t = 0;

  const host = document.createElement("div");
  host.className = "anime";
  host.setAttribute("aria-hidden", "true");
  host.innerHTML = `<canvas></canvas>`;
  const under = document.createElement("canvas");
  under.className = "anime-under";
  under.setAttribute("aria-hidden", "true");
  document.body.append(under, host);
  const [g, low] = [host.firstElementChild, under].map((c) => c.getContext("2d"));

  // looks
  const mine = () => {
    const s = mun.state();
    return s.agents.filter((a) => (a.project || "main") === s.project);
  };
  const find = (id) => mine().find((a) => a.id === id);
  const hueOf = (id) => hues[Math.max(0, mun.state().agents.findIndex((a) => a.id === id)) % hues.length];
  const calm = () => still.matches || Number(getComputedStyle(host).getPropertyValue("--speed")) === 0;
  const dark = () => getComputedStyle(host).color === "rgb(2, 2, 2)";
  const open = () => location.hash.match(/^#\/agent\/(\w+)$/)?.[1];
  const inChat = () => /^#?$|^#\/(chat|agent\/\w+)$/.test(location.hash);
  const busy = () => Date.now() - typed < 2500 || document.querySelector("#sheet:not([hidden]), #ask, #menu:not([hidden])");
  const working = () => mine().filter((a) => a.status === "working" && !a.paused);

  const warm = (id) => heat.get(id) || 0;

  function spots() {
    const list = [];
    const at = (el, id, power, more) => {
      const r = el?.getBoundingClientRect();
      if (r?.width && r.bottom > 0 && r.top < innerHeight) list.push({ id, power, x: r.x, y: r.y, w: r.width, h: r.height, ...more });
    };
    const on = working();
    for (const a of on) at(document.querySelector(`#side-agents a[data-agent="${a.id}"]`), a.id, 0.12 + warm(a.id) * 0.25, { r: 8 });
    const top = on.find((a) => a.id === open()) || (inChat() && !open() && on.toSorted((a, b) => (since.get(b.id) || 0) - (since.get(a.id) || 0))[0]);
    if (top) at(document.querySelector("#main .composer form"), top.id, 0.1 + warm(top.id), { r: 22 });
    return list;
  }

  // drawing
  function size() {
    const k = Math.min(1.5, devicePixelRatio);
    const w = Math.round(innerWidth * k);
    const h = Math.round(innerHeight * k);
    for (const x of [g, low]) {
      if (x.canvas.width !== w || x.canvas.height !== h) Object.assign(x.canvas, { width: w, height: h });
      x.setTransform(k, 0, 0, k, 0, 0);
      x.clearRect(0, 0, innerWidth, innerHeight);
    }
  }

  function paint(ms) {
    size();
    const night = dark();
    const w = innerWidth;
    const h = innerHeight;
    for (const [id] of heat) {
      const want = clamp((runs.get(id) || 0) / 10);
      heat.set(id, heat.get(id) + (want - heat.get(id)) * Math.min(1, ms / 350));
    }
    for (const s of spots()) aura(low, s, hueOf(s.id), s.power, t, night, s.id.charCodeAt(0));
    for (const f of fx) f.draw(clamp(f.t / f.ms), night, w, h);
    for (const b of bits) spark(g, b, b.hue);
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    const ms = Math.min(150, now - last);
    if (ms < (fx.length || bits.length ? FRAME : FRAME * 2) - 3) return;
    last = now;
    t += ms / 1000;
    for (const f of fx) f.t += ms;
    fx = fx.filter((f) => f.t < f.ms);
    for (const b of bits) {
      b.life -= ms / 1000;
      b.x += (b.vx * ms) / 1000;
      b.y += (b.vy * ms) / 1000;
      b.vx *= 0.93;
      b.vy = b.vy * 0.93 + 16;
      b.s *= 0.95;
    }
    bits = bits.filter((b) => b.life > 0);
    paint(ms);
    if (!fx.length && !bits.length && !working().length) rest();
  }

  function rest() {
    cancelAnimationFrame(frame);
    frame = 0;
    size();
  }

  function wake() {
    for (const a of working()) if (!heat.has(a.id)) heat.set(a.id, 0);
    if (document.hidden) return rest();
    if (calm()) {
      rest();
      t = 0.4;
      return paint(1000);
    }
    if (!frame && (fx.length || bits.length || working().length)) frame = requestAnimationFrame(tick);
  }

  const add = (ms, draw) => {
    fx.push({ t: 0, ms, draw });
    wake();
  };

  // words
  function pop(name, html, hue, ms) {
    host.querySelector(`.${name}`)?.remove();
    const el = document.createElement("div");
    el.className = name;
    el.style.setProperty("--h", hue);
    el.innerHTML = html;
    host.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  }
  const letters = (s) => [...s].map((c, i) => `<i style="--i:${i}">${c === " " ? "&nbsp;" : mun.esc(c)}</i>`).join("");

  function jolt(px) {
    if (calm()) return;
    const root = document.documentElement;
    root.classList.add("anime-jolt");
    const move = document.body.animate(Array.from({ length: 7 }, (_, i) => ({ transform: i === 6 ? "none" : `translate(${(i % 2 ? -1 : 1) * px * (1 - i / 7)}px, ${(i % 3 ? 1 : -1) * px * 0.5 * (1 - i / 7)}px)` })), { duration: 320, easing: "steps(7)" });
    move.onfinish = () => root.classList.remove("anime-jolt");
  }

  function hit(e, a) {
    const n = (runs.get(a.id) || 0) + 1;
    runs.set(a.id, n);
    if (!inChat() || (open() && open() !== a.id) || show) return;
    const hue = hueOf(a.id);
    const move = moves[e.name] || "USE";
    const what = ["list_files", "computer"].includes(e.name) ? "" : base(e.label);
    pop("anime-hits", `<b>${n}</b><span>${n === 1 ? "HIT" : "HITS"}</span><em>${move} ${mun.esc(what.slice(0, 32))}</em>`, hue, 2400);
    if (calm()) return;
    if (["write_file", "edit_file"].includes(e.name)) {
      const seed = e.n * 17;
      add(460, (k, night, w, h) => rush(g, w, h, k, seed + Math.floor(k * 6), night, hue));
    }
    setTimeout(() => {
      const card = document.querySelector(`#main .ev-tool[data-n="${e.n}"]`);
      card?.animate([{ transform: "scale(1.035)", boxShadow: `0 0 0 2px hsl(${hue} 100% 60%), 0 0 34px hsl(${hue} 100% 60% / .8)` }, { transform: "none", boxShadow: `0 0 0 2px hsl(${hue} 100% 60% / 0), 0 0 34px hsl(${hue} 100% 60% / 0)` }], { duration: 620, easing: "cubic-bezier(.2,.8,.2,1)" });
    }, 60);
  }

  function miss(e, a) {
    runs.set(a.id, 0);
    won.delete(a.id);
    if (!inChat() || (open() && open() !== a.id) || show) return;
    host.querySelector(".anime-hits")?.remove();
    pop("anime-miss", `<b>${letters(isTest(e) ? "TEST FAILED" : "FAILED")}</b>`, 352, 1700);
    if (calm()) return;
    const arms = cracks(innerWidth, innerHeight, e.n);
    add(1100, (k, night) => shatter(g, arms, k, night));
    jolt(12);
  }

  const isTest = (e) => e.name === "test" || (e.name === "run_command" && tests.test(e.label) && !/[|;]/.test(e.label));

  // finisher
  function stamp(title, note, hue, small) {
    return pop("anime-stamp", `<b>${letters(title)}</b><span>${mun.esc(note)}</span>`, hue, small ? 2200 : 2300).classList.toggle("small", !!small);
  }

  function finish(name, hue, note, n) {
    const title = "TEST PASSED";
    host.querySelector(".anime-hits")?.remove();
    if (calm() || !inChat() || busy()) return stamp(title, `${name}. ${note}`, hue, true);
    if (show) return;
    const waits = [];
    const later = (ms, f) => waits.push(setTimeout(f, ms));
    const stop = () => {
      waits.forEach(clearTimeout);
      for (const el of host.querySelectorAll(":scope > div")) el.remove();
      document.documentElement.classList.remove("anime-cut");
      removeEventListener("keydown", stop, true);
      removeEventListener("pointerdown", stop, true);
      fx = [];
      show = null;
    };
    show = stop;
    addEventListener("keydown", stop, true);
    addEventListener("pointerdown", stop, true);
    const w = innerWidth;
    const h = innerHeight;
    pop("anime-dim", "", hue, 9000);
    add(1050, (k, night, a, b) => rush(g, a, b, k * 0.3, Math.floor(k * 14) * 9, true, hue, 1.5));
    later(90, () => pop("anime-look", `<div class="anime-band"><div class="anime-face">${eyes(hue, n)}</div><div class="anime-wind"></div><i class="anime-glint"></i></div><b>${mun.esc(name.toUpperCase())}</b>`, hue, 1080));
    later(1130, () => pop("anime-slash", "", hue, 1000));
    later(1210, () => {
      const root = document.documentElement;
      root.style.setProperty("--anime-h", hue);
      root.style.setProperty("--anime-a", `${180 - (Math.atan2(h * 0.24, w) * 180) / Math.PI}deg`);
      root.classList.add("anime-cut");
      host.querySelector(".anime-dim")?.remove();
      bits.push(...shards(0, h * 0.62, w, h * 0.38, 90).map((b) => ({ ...b, hue })));
      wake();
      const cut = document.startViewTransition?.(() => {});
      if (cut) cut.finished.finally(() => root.classList.remove("anime-cut"));
      else root.classList.remove("anime-cut");
    });
    later(1860, () => {
      jolt(14);
      add(560, (k) => ring(g, w / 2, h / 2, w * 0.7, k, hue));
      add(420, (k, night, a, b) => rush(g, a, b, k, Math.floor(k * 5), night, hue, 1.3));
      bits.push(...shards(w * 0.3, h * 0.55, w * 0.7, h * 0.45, 60).map((b) => ({ ...b, hue })));
      stamp(title, note, hue);
    });
    later(4200, stop);
  }

  // news
  function feel(e) {
    const a = find(e.agentId);
    if (!a) return;
    if (e.type === "msg" && e.dir === "in" && e.from !== "mun") {
      runs.set(a.id, 0);
      won.delete(a.id);
      since.set(a.id, Date.now());
    }
    if (e.type !== "tool" || !["done", "failed"].includes(e.status) || seen.get(a.id) >= e.n) return;
    seen.set(a.id, e.n);
    if (e.name === "send_message") return;
    if (e.status === "failed" || /^exit code (?!0$)/.test(e.note || "")) return miss(e, a);
    hit(e, a);
    if (["write_file", "edit_file"].includes(e.name)) won.delete(a.id);
    if (!isTest(e) || won.has(a.id)) return;
    won.add(a.id);
    const n = runs.get(a.id);
    const s = Math.max(1, Math.round((Date.now() - (since.get(a.id) || Date.now())) / 1000));
    finish(a.name, hueOf(a.id), `${n} ${n === 1 ? "hit" : "hits"}${since.has(a.id) ? ` in ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}` : ""}`, mun.state().agents.findIndex((x) => x.id === a.id));
  }

  let soon = 0;
  const later = () => (soon ||= setTimeout(() => ((soon = 0), wake()), 60));
  mun.on("event", (p) => {
    feel(p.event);
    later();
  });
  mun.on("agent", (p) => {
    if (p.agent.status === "idle") runs.set(p.agent.id, 0);
    later();
  });
  mun.command({ title: "Play the Finisher", hint: "Anime Mode", run: () => setTimeout(() => {
    const a = find(open()) || mine()[0];
    if (!inChat()) mun.go("chat");
    typed = 0;
    setTimeout(() => finish(a?.name || "mun", a ? hueOf(a.id) : 205, "Just a preview", a ? mun.state().agents.indexOf(a) : 0), 250);
  }, 150) });

  const type = () => (typed = Date.now());
  addEventListener("input", type, true);
  addEventListener("resize", wake);
  addEventListener("hashchange", wake);
  document.addEventListener("visibilitychange", wake);
  still.addEventListener("change", wake);
  wake();
  return () => {
    show?.();
    clearTimeout(soon);
    rest();
    host.remove();
    under.remove();
    removeEventListener("input", type, true);
    removeEventListener("resize", wake);
    removeEventListener("hashchange", wake);
    document.removeEventListener("visibilitychange", wake);
    still.removeEventListener("change", wake);
  };
}
