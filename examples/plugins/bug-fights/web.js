import { Camp, Fight, kindOf } from "./fight.js";
import { ask, clean, lost, moveOf, question, thought, title } from "./words.js";

const icon = `<path d="M10 6.2a4 4 0 0 1 4 4v2.6a4 4 0 0 1-8 0v-2.6a4 4 0 0 1 4-4z"/><path d="M10 6.2v10.6M7.4 6.6 5.6 3.6M12.6 6.6l1.8-3M6 9.6 3 8.4M14 9.6l3-1.2M6 13.6l-3 1.8M14 13.6l3 1.8"/>`;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const FRAME = 33;
const LINGER = 7000;
const CAMP = 72;

const seedOf = (s) => [...s].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 11);
const took = (ms) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`);
const saved = () => JSON.parse(localStorage.getItem("bug-fights") || "{}");

export default function (mun) {
  let close = () => {};

  function open(el) {
    close();
    const at = location.hash;
    const fights = new Map();
    const minds = new Map();
    let goals = new Map();
    let frame = 0;
    let last = 0;
    let sized = "";

    el.innerHTML = `<div class="head"><div><h1>Bug Fights</h1></div></div><div class="bf"><div class="bf-grid"></div><div class="bf-camp"><canvas aria-hidden="true"></canvas><div class="bf-names"></div></div></div>`;
    const box = el.querySelector(".bf");
    const grid = box.firstElementChild;
    const tent = box.lastElementChild;
    const camp = new Camp(tent.firstElementChild);
    const here = () => {
      const s = mun.state();
      return s.agents.filter((a) => (a.project || "main") === s.project);
    };
    const calm = () => still.matches || Number(getComputedStyle(box).getPropertyValue("--speed")) === 0;
    const day = () => getComputedStyle(box).getPropertyValue("color") === "rgb(1, 1, 1)";
    const lookOf = (id) => mun.state().agents.findIndex((a) => a.id === id);

    // jobs
    function jobOf(a) {
      const s = mun.state();
      const m = s.chat.findLast((x) => (x.project || "main") === s.project && x.from !== a.name && x.from !== "mun" && [a.name, "everyone"].includes(x.to));
      const goal = goals.get(a.id);
      return { text: title((goal && !["pass", "fail"].includes(goal.state) && goal.text) || m?.text) || "A bug", at: m?.at || Date.now() };
    }

    function begin(a, quiet) {
      const job = jobOf(a);
      const card = document.createElement("article");
      card.className = "bf-arena";
      card.innerHTML = `<canvas aria-hidden="true"></canvas><div class="bf-card bf-me"><b></b><span class="bf-bar"><u></u><i></i></span></div><div class="bf-card bf-bug"><b></b><span class="bf-bar"><u></u><i></i></span></div><p class="bf-log" aria-hidden="true"><span></span></p><button type="button" class="bf-hit"></button>`;
      const kinds = new Set([...fights.values()].map((x) => x.id !== a.id && x.bug.kind));
      let seed = seedOf(a.id + job.text + job.at);
      while (kinds.size < 6 && kinds.has(kindOf(seed))) seed++;
      const f = new Fight(card.firstElementChild, lookOf(a.id), seed);
      const log = card.querySelector(".bf-log span");
      const [me, bug] = card.querySelectorAll(".bf-bar");
      Object.assign(f, { card, id: a.id, name: a.name, since: job.at, job: job.text, seen: new Set(), still: calm() });
      f.say = (text) => {
        if (!text || log.textContent === text) return;
        log.textContent = text;
        card.querySelector("button").setAttribute("aria-label", `${a.name}, on ${job.text}. ${text}`);
      };
      f.bars = () => {};
      f.fill = (hp, mine) => {
        bug.style.setProperty("--k", hp);
        me.style.setProperty("--k", mine);
      };
      f.score = (act) => f.fill(act.hp ?? f.hp, act.me ?? f.me);
      f.rest = () => tell(f);
      card.querySelector(".bf-me b").textContent = a.name;
      const name = card.querySelector(".bf-bug b");
      name.textContent = name.title = job.text;
      card.lastElementChild.onclick = () => press(card.lastElementChild, a.id);
      f.fill(1, 1);
      fights.get(a.id)?.card.remove();
      fights.set(a.id, f);
      grid.append(card);
      if (!quiet) f.add("enter", { text: `New bug: ${job.text}` });
      sized = "";
      return f;
    }

    function press(button, id) {
      const list = mun.state().requests;
      const i = list.findIndex((r) => r.agentId === id);
      delete button.dataset.act;
      if (i < 0) return mun.go(`agent/${id}`);
      list.unshift(...list.splice(i, 1));
      Object.assign(button.dataset, { act: "review", id: list[0].id });
    }

    // words
    function tell(f) {
      const a = here().find((x) => x.id === f.id);
      if (!a || f.over || f.act || f.queue.length) return;
      const s = mun.state();
      const req = s.requests.find((r) => r.agentId === a.id);
      const goal = goals.get(a.id)?.state;
      const mind = minds.get(a.id);
      f.mode = "fight";
      f.charge = "";
      if (req || a.status === "waiting" || (a.status === "idle" && (goal === "ask" || a.ended === "asked"))) {
        f.mode = "ask";
        const word = s.chat.findLast((m) => m.from === a.name && ["user", "everyone"].includes(m.to));
        return f.say(`${a.name}: ${req ? ask(req) : a.ended === "asked" && word ? question(word.text) : "I need you"}`);
      }
      if (a.paused || a.status === "paused" || a.status === "limit") {
        f.mode = "rest";
        return f.say(a.status === "limit" ? `${a.name} is waiting for its limit` : `${a.name} is paused`);
      }
      if (["line", "running", "wait"].includes(goal)) {
        f.charge = "move";
        return f.say(`${a.name} is running the test`);
      }
      if (mind?.type === "tool") {
        f.charge = "move";
        return f.say(`${a.name} is ${moveOf(mind).now}`);
      }
      f.charge = "think";
      if (mind?.type === "text") return f.say(`${a.name} is writing a reply`);
      f.say(mind?.text ? `${a.name}: ${thought(mind.text)}` : `${a.name} is thinking`);
    }

    // events
    function strike(f, e, quiet) {
      const move = moveOf(e);
      const bad = lost(e);
      if (e.status === "denied") return quiet || f.add("miss", { text: `You said no to ${move.now}` });
      if (bad && ["run_command", "test"].includes(e.name)) {
        const old = f.me;
        f.back();
        const what = clean(e.label) || "The command";
        return quiet || f.add("back", { text: `${what} failed. The bug hits back!`, hp: f.hp, me: f.me, damage: Math.max(1, Math.round((old - f.me) * 300)) });
      }
      if (bad) return quiet || f.add("miss", { text: `${move.now[0].toUpperCase()}${move.now.slice(1)} didn't work` });
      const damage = f.hit(move.power);
      f.me = Math.min(1, f.me + 0.04);
      quiet || f.add(move.kind, { text: `${f.name} ${move.past}`, damage, power: move.power, hp: f.hp, me: f.me });
    }

    function feel(e) {
      const f = fights.get(e.agentId);
      if (e.type === "tool" && ["done", "failed", "denied"].includes(e.status)) {
        minds.delete(e.agentId);
        if (!f || f.over || f.seen.has(e.n) || e.name === "send_message") return;
        f.seen.add(e.n);
        return strike(f, e);
      }
      const on = e.type === "tool" ? ["running", "waiting"].includes(e.status) : ["thinking", "text"].includes(e.type) && !e.end;
      if (on) minds.set(e.agentId, { n: e.n, type: e.type, name: e.name, label: e.label, text: e.text || "" });
      else if (minds.get(e.agentId)?.n === e.n) minds.delete(e.agentId);
    }

    function finish(f, a) {
      if (f.done) return;
      f.done = true;
      const count = `${f.moves} ${f.moves === 1 ? "move" : "moves"}, ${took(Date.now() - f.since)}`;
      if (["error", "budget"].includes(a.status)) {
        f.add("fall", { text: a.status === "budget" ? `${a.name} is over budget` : `${a.name} hit an error`, me: 0 });
        return f.fill(f.hp, 0);
      }
      if (["undone", "stopped"].includes(a.ended)) return f.add("flee", { text: a.ended === "stopped" ? `You stopped ${a.name}. The bug got away.` : `${a.name} didn't finish. The bug got away.` });
      f.hp = 0;
      f.add("final", { text: a.ended === "passed" ? "The test passed. Finish it!" : `${a.name} is done. Finish it!`, hp: 0 });
      if (["check", "empty"].includes(a.ended)) return (f.last = `${a.name} says it's done. Take a look.`);
      const all = saved();
      all[a.id] = (all[a.id] || 0) + 1;
      localStorage.setItem("bug-fights", JSON.stringify(all));
      f.last = `${a.name} squashed it. ${count}.`;
    }

    function look() {
      const list = here();
      for (const [id, f] of fights) if (!list.some((a) => a.id === id)) f.card.remove(), fights.delete(id);
      for (const a of list) {
        const goal = goals.get(a.id)?.state;
        const busy = !["idle", "error", "budget"].includes(a.status) || (a.status === "idle" && ["work", "wait", "line", "running", "check", "ask"].includes(goal));
        let f = fights.get(a.id);
        if (busy && (!f || f.done)) f = begin(a);
        if (f?.over === "fall" && a.status === "idle") f.card.remove(), fights.delete(a.id), (f = null);
        if (!f) continue;
        if (!busy && !(a.status === "idle" && a.ended === "asked")) finish(f, a);
        tell(f);
      }
      names();
    }

    function names() {
      const idle = here().filter((a) => !fights.has(a.id));
      const most = camp.w ? camp.most() : 4;
      const few = idle.slice(0, most);
      const all = saved();
      camp.who = few.map((a) => lookOf(a.id));
      tent.hidden = !idle.length && !!here().length;
      const row = tent.lastElementChild;
      const key = JSON.stringify([few.map((a) => [a.id, a.name, all[a.id]]), camp.w, camp.zoom, idle.length]);
      if (row.dataset.key === key) return;
      row.dataset.key = key;
      row.replaceChildren(...few.map((a, i) => {
        const b = document.createElement("button");
        const s = camp.w ? camp.spots(few.length)[i] : { x: 0 };
        b.type = "button";
        b.style.left = `${s.x * camp.zoom}px`;
        if (camp.w && few.length > 2) b.style.maxWidth = `${(camp.each(few.length) - 2) * camp.zoom}px`;
        b.textContent = a.name;
        const n = all[a.id];
        b.setAttribute("aria-label", `${a.name}${n ? ` ${n} squashed` : ""}, resting`);
        if (n) b.append(" ", Object.assign(document.createElement("small"), { textContent: `${n} squashed` }));
        b.onclick = () => mun.go(`agent/${a.id}`);
        return b;
      }));
      if (here().length) return;
      const none = document.createElement("div");
      none.className = "bf-none";
      none.innerHTML = `<p>No agents yet</p><button type="button" class="btn blue">Go to Agents</button>`;
      none.lastElementChild.onclick = () => mun.go("agents");
      row.append(none);
    }

    // size
    function fit() {
      const wide = box.clientWidth;
      if (!wide) return;
      const n = fights.size;
      const rest = here().length > n || !n;
      const key = [wide, innerHeight, n, rest, day()].join();
      if (key === sized) return;
      sized = key;
      const top = box.getBoundingClientRect().top + el.closest("main").scrollTop;
      const space = Math.max(300, innerHeight - top - 36);
      const gap = 10;
      const bed = rest && n ? CAMP * 2 + gap : 0;
      const plans = [1, 2, 3, 4].slice(0, Math.max(1, n)).map((cols) => {
        const rows = Math.ceil(n / cols);
        const w = (wide - gap * (cols - 1)) / cols;
        const zoom = Math.max(2, Math.min(Math.floor(w / 186), Math.floor((space - bed - gap * (rows - 1)) / rows / 150)));
        return { cols, zoom, w, fits: rows * (zoom * 150 + gap) - gap <= space - bed };
      }).filter((p) => p.cols === 1 || p.w >= 330);
      const best = plans.sort((a, b) => b.fits - a.fits || b.zoom - a.zoom || a.cols - b.cols)[0];
      const { cols, zoom } = best;
      const odd = n % cols;
      [...fights.values()].forEach((f, i) => {
        const span = odd && i >= n - odd ? cols / odd : 1;
        const w = (wide - gap * (cols - 1)) / cols * span + gap * (span - 1);
        f.card.style.cssText = `width:${w}px;--z:${zoom}`;
        f.size(Math.ceil(w / zoom), day());
        f.draw();
      });
      camp.zoom = n ? 2 : Math.max(2, Math.min(Math.floor(wide / Math.max(186, 70 + here().length * 40)), Math.floor(space / 150)));
      const tall = n ? CAMP : Math.min(150, 132);
      camp.size(Math.ceil(wide / camp.zoom), tall, day());
      tent.style.cssText = `--z:${camp.zoom};height:${tall * camp.zoom}px`;
      names();
      camp.draw(camp.who || []);
    }

    // drawing
    function skip(f) {
      while (f.queue.length) {
        const act = f.queue.shift();
        f.say(act.text);
        f.score(act);
        if (["final", "flee", "fall"].includes(act.kind)) f.over = act.kind;
      }
      if (f.over && f.last) f.say(f.last);
      f.t = 0.4;
    }

    function tick(now) {
      if (!box.isConnected) return close();
      frame = requestAnimationFrame(tick);
      const ms = Math.min(150, now - last);
      const loud = [...fights.values()].some((f) => f.act || f.queue.length || f.fx.length);
      if (ms < (loud ? FRAME : FRAME * 2) - 3) return;
      last = now;
      fit();
      const quiet = calm();
      for (const [id, f] of fights) {
        f.still = quiet;
        if (quiet) {
          skip(f);
          tell(f);
          const key = [f.card.innerText, f.over, f.mode, f.charge, f.w, f.day].join();
          if (f.key !== key) (f.key = key), f.draw();
        } else {
          f.step(ms);
          f.draw();
        }
        if (!f.over) continue;
        if (f.last && !f.act) f.say(f.last);
        f.left = (f.left ?? LINGER) - ms;
        if (f.left > 0 || f.over === "fall") continue;
        f.card.remove();
        fights.delete(id);
        names();
      }
      if (tent.hidden) return;
      if (quiet) {
        const key = JSON.stringify([camp.who, camp.w, camp.h, camp.day]);
        if (camp.key === key) return;
        camp.key = key;
      } else camp.step(ms);
      if (quiet || (camp.odd = !camp.odd)) camp.draw(camp.who || []);
    }

    // news
    const news = {
      event: (p) => feel(p.event),
      delta: (p) => {
        const mind = minds.get(p.agentId);
        if (mind?.n === p.n) mind.text = (mind.text + p.text).slice(-600);
      },
      goal: (p) => goals.set(p.goal.agentId, p.goal),
      agent: (p) => p.agent.status === "idle" && minds.delete(p.agent.id),
    };
    let soon = 0;
    const stops = [...Object.keys(news), "now", "ended", "removed", "request", "answered"].map((op) => mun.on(op, (p) => {
      news[op]?.(p);
      soon ||= setTimeout(() => ((soon = 0), look()), 100);
    }));
    const wake = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) frame = requestAnimationFrame(tick);
    };
    const leave = () => location.hash !== at && close();
    document.addEventListener("visibilitychange", wake);
    addEventListener("hashchange", leave);

    close = () => {
      close = () => {};
      for (const stop of stops) stop();
      cancelAnimationFrame(frame);
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("hashchange", leave);
    };

    // start
    async function start() {
      const s = await mun.api("GET", "/api/state");
      goals = new Map(s.goals.map((g) => [g.agentId, g]));
      const busy = here().filter((a) => !["idle", "error", "budget"].includes(a.status) || a.ended === "asked");
      await Promise.all(busy.map(async (a) => {
        const { events } = await mun.api("GET", `/api/agents/${a.id}`);
        if (fights.has(a.id)) return;
        const f = begin(a, true);
        for (const e of events.slice(events.findLastIndex((x) => x.type === "msg" && x.dir === "in" && x.from !== "mun") + 1)) {
          if (e.type !== "tool" || !["done", "failed", "denied"].includes(e.status) || e.name === "send_message") continue;
          f.seen.add(e.n);
          strike(f, e, true);
        }
        f.fill(f.hp, f.me);
        if (events.length) feel(events.at(-1));
      }));
      look();
    }
    names();
    fit();
    start();
    wake();
  }

  mun.page({ id: "fights", title: "Bug Fights", icon, render: open });
  return () => close();
}
