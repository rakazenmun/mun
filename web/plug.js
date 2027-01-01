import { api, app, agentById } from "./state.js";
import { $, esc, md } from "./text.js";
import { toast, main } from "./draw.js";

let extras;
export const dress = (f) => (extras = f);

export const puzzle = `<path d="M8 3.5a1.5 1.5 0 0 1 3 0V5h3.5v3.5H16a1.5 1.5 0 0 1 0 3h-1.5V15H11v-1.5a1.5 1.5 0 0 0-3 0V15H4.5v-3.5H6a1.5 1.5 0 0 0 0-3H4.5V5H8z"/>`;
export const plug = { mods: new Map(), bad: new Map(), stops: new Map(), pages: [], panels: [], commands: [], sections: [], hears: [] };

function plugApi(p) {
  const add = (list) => (o) => {
    const item = { ...o, plugin: p.id, name: p.name };
    list.push(item);
    return () => list.includes(item) && list.splice(list.indexOf(item), 1);
  };
  return {
    id: p.id,
    name: p.name,
    page: add(plug.pages),
    panel: add(plug.panels),
    command: add(plug.commands),
    settings: add(plug.sections),
    on: (op, fn) => add(plug.hears)({ op, fn }),
    api: async (method, url, data) => {
      if (!/^get$/i.test(method) && /^\/api\/(shelf|plugins\/(inspect|install))\/*$/.test(new URL(url, location).pathname)) throw new Error("Only you can add a plugin.");
      return api(method, url, data);
    },
    call: (method, sub, data) => api(method, `/api/p/${p.id}/${String(sub).replace(/^\/+/, "")}`, data),
    toast,
    go: (h) => (location.hash = "#/" + String(h).replace(/^#?\/?/, "")),
    state: () => ({ agents: app.agents, projects: app.projects, project: app.project, chat: app.chat, tasks: app.tasks, requests: app.requests, settings: app.settings }),
    esc,
    md,
  };
}

function css(id, href) {
  let link = document.getElementById(id);
  if (!href) return link?.remove();
  if (!link) {
    link = Object.assign(document.createElement("link"), { id, rel: "stylesheet" });
    document.head.append(link);
  }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

function unload(id) {
  for (const list of [plug.pages, plug.panels, plug.commands, plug.sections, plug.hears]) for (let i = list.length - 1; i >= 0; i--) if (list[i].plugin === id) list.splice(i, 1);
  css(`plug-${id}`, null);
  plug.mods.delete(id);
  plug.bad.delete(id);
  try {
    plug.stops.get(id)?.();
  } catch {}
  plug.stops.delete(id);
}

async function begin(p) {
  const mod = await import(`/look/${app.pass}/${p.id}/${p.web}?v=${p.at}`);
  const stop = await (mod.default || mod.activate)?.(plugApi(p));
  if (plug.mods.get(p.id) !== p.at) return typeof stop === "function" && stop();
  plug.bad.delete(p.id);
  if (typeof stop === "function") plug.stops.set(p.id, stop);
}

export async function loadPlugins() {
  const want = new Map(app.plugins.filter((p) => p.on && !p.error).map((p) => [p.id, p]));
  for (const [id, at] of plug.mods) if (want.get(id)?.at !== at) unload(id);
  for (const p of want.values()) {
    if (plug.mods.has(p.id)) continue;
    plug.mods.set(p.id, p.at);
    if (p.style) css(`plug-${p.id}`, `/look/${app.pass}/${p.id}/${p.style}?v=${p.at}`);
    if (!p.web) continue;
    try {
      // the page waits for this one, so one that never ends kept the window empty
      await Promise.race([begin(p), new Promise((done, fail) => setTimeout(() => fail(new Error("It's still starting.")), 5000))]);
    } catch (err) {
      plug.bad.set(p.id, err.message);
      toast(`${p.name}: ${err.message}`);
    }
  }
  theme();
}

export function theme() {
  const [pid, tid] = String(app.settings.theme || "").split("/");
  const p = app.plugins.find((x) => x.id === pid && x.on);
  const t = p?.themes.find((x) => x.id === tid);
  css("theme", t ? `/look/${app.pass}/${pid}/${t.css}?v=${p.at}` : null);
}

function draw(el, fn, ctx) {
  try {
    fn(el, ctx);
  } catch (err) {
    el.innerHTML = `<div class="danger small">${esc(err.message)}</div>`;
  }
}

export function plugPage(hash) {
  const [, pid, id] = hash.split("/");
  const pg = plug.pages.find((x) => x.plugin === pid && x.id === id);
  if (!pg) return (main.innerHTML = `<div class="page"><div class="empty"><h2>This page is gone</h2><p>Its plugin may be off. Turn it on in Settings.</p></div></div>`);
  main.innerHTML = `<div class="page plug-page"></div>`;
  const box = main.firstElementChild;
  draw(box, pg.render);
  const head = $(".head", box);
  if (!head) return;
  const { up, pin } = extras(`p/${pid}/${id}`);
  head.firstElementChild.insertAdjacentHTML("afterbegin", up);
  head.insertAdjacentHTML("beforeend", pin);
}

export function paintPanels(hash) {
  const box = document.getElementById("plug-panels");
  if (box) {
    const where = hash === "dashboard" ? "dashboard" : "agent";
    const a = where === "agent" ? agentById(hash.split("/")[1]) : null;
    for (const pn of plug.panels.filter((x) => (x.where || "agent") === where)) {
      box.insertAdjacentHTML("beforeend", where === "agent" ? `<div class="box"><h3 aria-level="2">${esc(pn.title)}</h3><div></div></div>` : `<section class="group"><div class="group-head"><h2>${esc(pn.title)}</h2></div><div></div></section>`);
      draw(box.lastElementChild.lastElementChild, pn.render, { agent: a });
    }
  }
  const secs = document.getElementById("plug-sections");
  if (secs) for (const sc of plug.sections) {
    secs.insertAdjacentHTML("beforeend", `<section class="group"><div class="group-head"><h2>${esc(sc.title)}</h2></div><div></div></section>`);
    draw(secs.lastElementChild.lastElementChild, sc.render);
  }
}
