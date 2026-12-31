import { gap, guy, looks, maps, scene } from "./art.js";

const icon = `<path d="M4.5 10V7A2.5 2.5 0 0 1 7 4.5h6A2.5 2.5 0 0 1 15.5 7v3"/><path d="M2.5 11.2a1.7 1.7 0 0 1 3.4 0v1.3h8.2v-1.3a1.7 1.7 0 0 1 3.4 0v4.3h-15z"/>`;
const dots = [[34, -114, 6], [26, -98, 4.5], [18, -82, 3.2], [12, -66, 2.6], [7, -50, 2.2]];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const STAY = 2500;
const PAGE = 80;

// words
const clean = (s) => String(s ?? "").replace(/\p{C}/gu, " ").replace(/[*`#]+/g, "").replace(/\s+/g, " ").trim();
const base = (s) => clean(s).replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const host = (s) => (URL.canParse(s) ? new URL(s).host : clean(s));

const jobs = {
  list_files: () => "looking around",
  read_file: (x) => `reading ${base(x)}`,
  search_files: (x) => `searching for ${clean(x)}`,
  write_file: (x) => `writing ${base(x)}`,
  edit_file: (x) => `editing ${base(x)}`,
  move_file: (x) => `moving ${base(x)}`,
  delete_file: (x) => `deleting ${base(x)}`,
  run_command: (x) => `running ${clean(x)}`,
  fetch_url: (x) => `opening ${host(x)}`,
  open_url: (x) => `opening ${host(x)}`,
  web_search: (x) => `looking up ${clean(x)}`,
  view_page: (x) => `looking at ${base(x)}`,
  computer: () => "using the screen",
  setup: () => "setting up",
  test: () => "running the test",
  check: () => "getting checked",
};
const job = ({ name, label }) => (jobs[name] ? jobs[name](label || "") : `using ${clean(name).replace(/^mcp_/, "").replace(/_/g, " ")}`);

const asks = {
  command: (r) => `Can I run ${clean(r.target)}?`,
  web: (r) => `Can I go to ${host(r.target)}?`,
  open: () => "Can I open a link?",
  plan: () => "Can you check my plan?",
  helper: (r) => `Can I make a helper called ${clean(r.detail)}?`,
  mcp: (r) => `Can I use ${clean(r.target)}?`,
  plugin: (r) => `Can I use ${clean(r.target)}?`,
  path: (r) => `Can I use ${base(r.target)}?`,
};
const ask = (r) => (asks[r.kind] ? asks[r.kind](r) : "I need your OK");
const question = (s) => clean(s).split(/(?<=[.!?])\s+/).findLast((x) => x.includes("?")) || clean(s);

// thoughts
function turn(text, max) {
  let page = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = page ? `${page} ${word}` : word;
    page = page && (next.length > max || (/[.!?]$/.test(page) && page.length > max / 2)) ? word : next;
  }
  return page + (/\s$/.test(text) ? " " : "");
}

function pickLooks(agents) {
  const kept = JSON.parse(localStorage.getItem("cozy-room") || "{}");
  const mine = {};
  for (const a of agents) if (a.id in kept) mine[a.id] = kept[a.id];
  for (const a of agents) {
    if (a.id in mine) continue;
    const used = new Set(agents.filter((b) => (b.project || "main") === (a.project || "main")).map((b) => mine[b.id]));
    let n = 0;
    while (used.has(n) && n < looks) n++;
    mine[a.id] = n;
  }
  localStorage.setItem("cozy-room", JSON.stringify(mine));
  return mine;
}

export default function (mun) {
  let close = () => {};

  function open(el) {
    close();
    const at = location.hash;
    const guys = new Map();
    const minds = new Map();
    const talks = new Map();
    const quick = new Map();
    let goals = new Map();
    let map = null;
    let rows = 0;
    let size = 1;
    let timer = 0;
    let due = 0;

    el.innerHTML = `<div class="head"><div><h1>Cozy Room</h1></div></div><div class="cozy"><div class="cozy-stage"></div></div>`;
    const room = el.querySelector(".cozy");
    const stage = room.firstElementChild;
    const here = () => {
      const s = mun.state();
      return s.agents.filter((a) => (a.project || "main") === s.project);
    };

    // time
    function soon(ms) {
      if (!el.isConnected) return close();
      const when = Date.now() + ms;
      if (timer && due <= when) return;
      clearTimeout(timer);
      due = when;
      timer = setTimeout(() => ((timer = 0), paint()), ms);
    }

    // size
    const deep = () => Math.max(1, Math.ceil(here().length / map.each));

    function fit() {
      const w = room.clientWidth;
      if (!w) return;
      const next = w < 600 ? maps.small : maps.wide;
      const top = room.getBoundingClientRect().top + el.closest("main").scrollTop;
      size = w / next.w;
      if (next === maps.wide) size = Math.min(size, Math.max(0.9, (innerHeight - top - 44) / next.h));
      stage.style.left = `${(w - next.w * size) / 2}px`;
      stage.style.width = `${next.w}px`;
      stage.style.height = `${next.h}px`;
      stage.style.transform = `scale(${size})`;
      if (next === map && rows >= deep()) return tall();
      map = next;
      rows = deep();
      for (const g of guys.values()) g.el.remove(), (g.seat = null);
      stage.innerHTML = scene(map === maps.small, map.h + (rows - 1) * gap);
      for (const g of guys.values()) stage.append(g.el);
      paint();
    }

    function tall() {
      const low = Math.max(map.top, ...[...guys.values()].map((g) => g.seat?.y || 0));
      room.style.height = `${(map.h + low - map.top) * size}px`;
    }

    // seats
    const floor = () => Array.from({ length: rows }, (_, i) => map.floor.map((s) => ({ ...s, y: map.top + i * gap, look: 0, tag: 32, low: true }))).flat();

    const homes = { door: 0, couch: 230, desk: 438, chair: 560 };

    function seatFor(kind, old) {
      const taken = new Set([...guys.values()].map((g) => g.seat && `${g.seat.x} ${g.seat.y}`));
      const free = (s) => !taken.has(`${s.x} ${s.y}`);
      const own = (map[kind] || []).findIndex(free);
      if (own >= 0) return { ...map[kind][own], second: own === 1 };
      if (old?.low && free(old)) return old;
      const left = floor().filter(free);
      if (kind in homes) left.sort((a, b) => a.y - b.y || Math.abs(a.x - (homes[kind] * map.w) / 680) - Math.abs(b.x - (homes[kind] * map.w) / 680));
      return left[0];
    }

    // wants
    function want(a, g) {
      const s = mun.state();
      const req = s.requests.find((r) => r.agentId === a.id);
      if (req) return { kind: "door", text: ask(req), req };
      if (a.status === "waiting") return { kind: "door", text: "I need you" };
      if (a.status === "error") return { kind: "door", text: "I hit an error" };
      if (a.status === "budget") return { kind: "door", text: "I'm over budget" };
      const talk = talks.get(a.id);
      if (talk?.until > Date.now()) return soon(talk.until - Date.now()), { kind: "couch", text: talk.text, who: talk.who };
      if (a.paused || a.status === "paused") return { kind: "rest", text: "paused" };
      if (a.status === "limit") return { kind: "rest", text: "waiting for its limit" };
      const goal = goals.get(a.id)?.state;
      if (a.status === "idle" && goal === "ask") return { kind: "door", text: "I need you" };
      if (a.status === "idle" && goal === "check") return { kind: "desk", text: "getting checked" };
      if (a.status === "idle" && ["line", "running", "wait"].includes(goal)) return { kind: "desk", text: "running the test" };
      if (a.status === "idle" && a.ended === "asked") {
        const last = s.chat.findLast((m) => m.from === a.name && (m.project || "main") === s.project && ["user", "everyone"].includes(m.to));
        return { kind: "door", text: last ? question(last.text) : "I have a question" };
      }
      if (a.status === "idle") return { kind: "nap", text: "" };
      const mind = minds.get(a.id);
      const did = quick.get(a.id);
      if (mind?.type !== "tool" && did?.until > Date.now()) return soon(did.until - Date.now()), { kind: "desk", text: job(did) };
      if (mind?.type === "thinking") return { kind: "chair", text: clean(mind.text) || "…" };
      if (mind?.type === "tool") return { kind: "desk", text: job(mind) };
      if (mind?.type === "text") return { kind: "desk", text: "writing a reply" };
      if (a.now?.kind === "tool") return { kind: "desk", text: job(a.now) };
      if (a.now?.kind === "line") return { kind: "rest", text: "waiting its turn" };
      const slow = Date.now() - (a.now?.at || 0) - 4000;
      if (slow < 0) soon(-slow);
      if (g.kind === "chair" || (g.kind === "desk" && slow < 0)) return { kind: g.kind, text: g.text };
      return { kind: "chair", text: "…" };
    }

    function about({ kind, text, who }) {
      if (who) return `talking to ${who}${text && `: ${text}`}`;
      if (kind === "door") return `needs you: ${text}`;
      return { chair: "thinking", nap: "asleep" }[kind] || text;
    }

    function make(a, look) {
      const b = document.createElement("div");
      b.className = "cozy-guy";
      b.innerHTML = `<button type="button" class="cozy-hit"><span class="cozy-in">${guy(look)}<b class="cozy-dots">${dots.map(([x, y, r]) => `<i style="--x:${x}px;--y:${y}px;--r:${r}px"></i>`).join("")}</b>${`<em class="cozy-z"></em>`.repeat(3)}<span class="cozy-tag"><span class="cozy-name"></span></span></span></button><span class="cozy-say" aria-hidden="true" hidden><span class="cozy-text"></span><i class="cozy-tail"></i></span>`;
      b.onclick = () => press(a.id);
      stage.append(b);
      return { el: b, hit: b.firstElementChild, say: b.querySelector(".cozy-say"), text: "", kind: "", seat: null, moved: 0, shown: 0 };
    }

    function press(id) {
      const { dataset } = guys.get(id).el;
      const list = mun.state().requests;
      const i = list.findIndex((r) => r.agentId === id);
      delete dataset.act;
      if (i < 0) return mun.go(`agent/${id}`);
      list.unshift(...list.splice(i, 1));
      Object.assign(dataset, { act: "review", id: list[0].id });
    }

    function sit(g, seat, walk) {
      const from = g.seat;
      g.seat = seat;
      const { style, dataset } = g.el;
      const [, width, up, lines] = seat.box;
      const css = { "--tag": `${seat.tag}px`, "--room": `${width}px`, "--up": `${up}px`, "--lines": lines, "--wide": `${seat.second !== undefined && g.kind === "couch" ? 74 : 104}px` };
      for (const k in css) style.setProperty(k, css[k]);
      dataset.pose = g.kind;
      for (const k of ["low", "second"]) seat[k] ? (dataset[k] = "") : delete dataset[k];
      const speed = still.matches ? 0 : Number(getComputedStyle(room).getPropertyValue("--speed"));
      const ms = walk && from !== seat ? Math.min(1500, Math.max(450, Math.hypot(seat.x - from.x, seat.y - from.y) * 5)) * speed : 0;
      style.transition = ms ? `transform ${ms}ms linear` : "none";
      style.transform = `translate(${seat.x}px, ${seat.y}px)`;
      clearTimeout(g.walk);
      if (ms) {
        dataset.walk = "";
        style.setProperty("--look", `${Math.sign(seat.x - from.x) * 4}px`);
      }
      const land = () => {
        delete dataset.walk;
        style.setProperty("--look", `${seat.look}px`);
      };
      if (ms) g.walk = setTimeout(land, ms);
      else land();
    }

    function write(g, text) {
      const seen = g.kind === "chair" && g.seat.low ? turn(text, 34) : text;
      if (seen === g.seen) return;
      const news = g.kind === "chair" && g.seen && !seen.startsWith(g.seen);
      const wait = g.shown + 1500 - Date.now();
      if (news && seen.length < 20) return;
      if (news && wait > 0) return soon(wait);
      if (news || g.kind !== "chair" || !g.seen) g.shown = Date.now();
      g.seen = seen;
      g.say.hidden = !seen;
      g.say.firstElementChild.textContent = seen.replace(/-(?=[-\w])/g, "\u2011");
      const [left, width] = g.seat.box;
      const mid = g.seat.lean || 0;
      const x = Math.max(left, Math.min(mid - g.say.offsetWidth / 2, left + width - g.say.offsetWidth));
      g.say.style.left = `${x}px`;
      g.say.style.setProperty("--tail", `${mid - x}px`);
    }

    // drawing
    function paint() {
      if (!map || document.hidden) return;
      const list = here();
      if (rows < deep()) return fit();
      for (const [id, g] of guys) if (!list.some((a) => a.id === id)) g.el.remove(), clearTimeout(g.walk), guys.delete(id);
      const fresh = list.filter((a) => !guys.has(a.id));
      const faces = fresh.length && pickLooks(mun.state().agents);
      for (const a of fresh) guys.set(a.id, make(a, faces[a.id]));
      const now = Date.now();
      const order = ["door", "couch", "chair", "desk", "rest", "nap"];
      const plans = list.map((a) => ({ a, g: guys.get(a.id), to: want(a, guys.get(a.id)) })).sort((x, y) => order.indexOf(x.to.kind) - order.indexOf(y.to.kind));
      const moves = plans.filter(({ g, to }) => {
        if (g.seat && to.kind === g.kind) return false;
        const wait = g.moved + STAY - now;
        if (!g.seat || wait <= 0 || to.kind === "door") return true;
        soon(wait);
        return false;
      });
      const was = new Map(moves.map(({ g }) => [g, g.seat]));
      moves.sort((x, y) => (x.to.kind === "couch" && y.to.kind === "couch" ? (x.g.seat?.x || 0) - (y.g.seat?.x || 0) : 0));
      for (const { g } of moves) g.seat = null;
      for (const { g, to } of moves) {
        const old = was.get(g);
        g.kind = to.kind;
        g.seen = null;
        g.moved = old ? now : 0;
        const seat = seatFor(to.kind, old);
        g.seat = old;
        sit(g, seat, !!old);
      }
      for (const { a, g, to } of plans) {
        if (g.kind === to.kind) {
          g.text = to.text;
          write(g, to.text);
        }
        const name = g.el.querySelector(".cozy-name");
        if (name.textContent !== a.name) name.textContent = name.title = a.name;
        g.hit.setAttribute("aria-label", `${a.name}, ${about(to)}`);
      }
      empty(!list.length);
      tall();
    }

    function empty(on) {
      const old = stage.querySelector(".cozy-none");
      if (!on) return old?.remove();
      if (old) return;
      const box = document.createElement("div");
      box.className = "cozy-none";
      box.innerHTML = `<p>Nobody's home yet</p><button type="button" class="btn blue">Go to Agents</button>`;
      box.lastElementChild.onclick = () => mun.go("agents");
      stage.append(box);
    }

    // news
    function feel(e) {
      const on = e.type === "tool" ? ["running", "waiting"].includes(e.status) : ["thinking", "text"].includes(e.type) && !e.end;
      const old = minds.get(e.agentId);
      if (e.type === "tool" && ["done", "failed"].includes(e.status)) quick.set(e.agentId, { name: e.name, label: e.label, until: Date.now() + 3500 });
      if (on) minds.set(e.agentId, { n: e.n, type: e.type, name: e.name, label: e.label, text: turn(e.text || "", PAGE) });
      else if (old?.n === e.n) minds.delete(e.agentId);
    }

    function hear(m) {
      const list = here();
      const from = list.find((a) => a.name === m.from);
      const to = list.find((a) => a.name === m.to);
      if (!from || m.to === "user" || (m.project || "main") !== mun.state().project) return;
      const until = m.at + Math.min(12000, 4000 + m.text.length * 50);
      if (until < Date.now()) return;
      talks.set(from.id, { text: clean(m.text), who: to?.name || "everyone", until });
      if (!to) return;
      const old = talks.get(to.id);
      talks.set(to.id, { text: old?.until > Date.now() ? old.text : "", who: from.name, until });
    }

    const news = {
      event: (p) => feel(p.event),
      delta: (p) => {
        const mind = minds.get(p.agentId);
        if (mind?.n === p.n) mind.text = mind.type === "thinking" ? turn(mind.text + p.text, PAGE) : "";
      },
      chat: (p) => hear(p.msg),
      goal: (p) => goals.set(p.goal.agentId, p.goal),
      agent: (p) => p.agent.status === "idle" && minds.delete(p.agent.id),
    };
    const stops = [...Object.keys(news), "now", "ended", "removed", "request", "answered"].map((op) => mun.on(op, (p) => {
      news[op]?.(p);
      soon(120);
    }));

    const box = new ResizeObserver(fit);
    box.observe(room);
    const wake = () => {
      room.classList.toggle("cozy-off", document.hidden);
      soon(0);
    };
    const leave = () => location.hash !== at && close();
    document.addEventListener("visibilitychange", wake);
    addEventListener("hashchange", leave);
    addEventListener("resize", fit);

    close = () => {
      close = () => {};
      for (const stop of stops) stop();
      box.disconnect();
      clearTimeout(timer);
      for (const g of guys.values()) clearTimeout(g.walk);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("hashchange", leave);
      removeEventListener("resize", fit);
    };

    // start
    mun.state().chat.slice(-6).forEach(hear);
    mun.api("GET", "/api/state").then((s) => {
      goals = new Map(s.goals.map((g) => [g.agentId, g]));
      soon(0);
    });
    for (const a of here()) if (["answer", "app"].includes(a.now?.kind)) mun.api("GET", `/api/agents/${a.id}`).then((d) => {
      if (!minds.has(a.id) && d.events.length) feel(d.events.at(-1));
      soon(0);
    });
  }

  mun.page({ id: "room", title: "Cozy Room", icon, render: open });
  return () => close();
}
