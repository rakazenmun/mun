import * as agents from "../agent.js";
import { bare } from "../trigger.js";
import { act, alone, cast, frame, pack, resize, seat, seen, sized, still } from "../page/cast.js";
import { spot } from "../page/gate.js";
import { boxes, feel, picked } from "../page/spot.js";
import { cut, ready } from "../page/view.js";
import { blind, get, hostOf, knows, onNews, place, rest, shut, take, view } from "./site.js";
import { made, named } from "./made.js";

function live(id) {
  const s = get(id);
  if (!s?.tab) throw new Error("The browser is closed. The agent opens it again when it needs it.");
  return s;
}

function mine(id) {
  const s = live(id);
  if (!s.yours) throw new Error("Press Take Control first.");
  return s;
}

function state(s) {
  const { tab } = s;
  const key = hostOf(s);
  const at = key && spot(tab.url);
  return {
    op: "state",
    page: cut(tab.url || "", 2000),
    host: key,
    safe: !!at && (at.own || tab.url.startsWith("https:")),
    odd: /(^|\.)xn--/.test(key),
    fresh: !!key && !knows(key),
    given: !!key && (s.picked.has(key) || named(s.agent.id, key)),
    blind: blind(s, key) && made(key),
    shows: !!s.shows,
    title: cut(bare(s.title || ""), 100),
    yours: !!s.yours,
    asks: s.asks || "",
    signed: [...s.signed],
    held: !!s.jumped,
    box: tab.box && { type: tab.box.type, text: bare(tab.box.text) },
    said: (tab.said || []).at(-1) || "",
    dead: !!s.gone,
    boxes: s.yours ? s.boxes || [] : [],
    w: s.w,
    h: s.h,
  };
}

function tell(s) {
  s.soon ||= setTimeout(() => {
    s.soon = 0;
    const text = JSON.stringify(state(s));
    if (text === s.told || s.shut) return;
    s.told = text;
    for (const v of s.views.values()) v.res.write(pack(state(s)));
  }, 30);
}

function calm(s) {
  clearTimeout(s.quiet);
  s.quiet = setTimeout(async () => {
    if (s.shut || !s.yours || s.tab.lost) return;
    try {
      s.boxes = s.touch ? await s.tab.run(boxes) : [];
      s.title = await s.tab.run("() => document.title");
    } catch {}
    tell(s);
  }, 150);
  s.quiet.unref();
}

onNews((s, method, d) => {
  if (s.shut) {
    for (const v of s.views.values()) v.res.end();
    return;
  }
  if (!s.tab) return;
  if (method === "Page.screencastFrame") {
    s.tab.quiet("Page.screencastFrameAck", { sessionId: d.sessionId });
    return frame(s, d.data);
  }
  if (method === "Page.frameNavigated" && !d.frame.parentId) {
    // a page that turns into another one can't take what you type until you click in it
    const now = /^https?:/.test(d.frame.url) ? spot(d.frame.url).key : "";
    if (s.yours && s.was && now !== s.was) s.jumped = true;
    s.was = now;
    s.title = "";
  }
  if (!s.yours) s.jumped = false;
  if (!method || /^(Page\.(frame|navigated|javascriptDialog)|mun\.|Inspector)/.test(method)) {
    tell(s);
    calm(s);
    still(s, 400);
  }
});

export const look = (id) => ({ site: view(id), ready: ready() });

export function watch(id, res, name) {
  const s = live(id);
  const v = seat(s, res, name, state(s));
  const up = s.live || s.yours ? Promise.resolve() : alone(s, () => s.tab.wake());
  up.then(() => cast(s, true)).catch(() => {});
  clearTimeout(s.timer);
  res.on("close", () => {
    if (s.views.get(name) !== v) return;
    s.views.delete(name);
    if (s.shut || s.views.size) return;
    cast(s, false).catch(() => {});
    if (!s.live && !s.yours) s.tab.rest();
    rest(s);
  });
}

const keys = ["key", "text"];

export async function input(id, b) {
  const s = live(id);
  seen(s, b);
  let list = (Array.isArray(b.events) ? b.events : []).slice(0, 400);
  if (!list.length || !s.yours || s.gone || s.tab.box) return {};
  if (list.some((e) => ["down", "touch"].includes(e.k))) s.jumped = false;
  if (s.jumped || blind(s, hostOf(s))) list = list.filter((e) => !keys.includes(e.k));
  if (!list.length) return { held: true };
  try {
    await alone(s, async () => {
      for (const e of list) if (s.yours) await act(s, e);
    });
    const last = list.findLast((e) => e.x !== undefined);
    const now = s.tab.lost || s.tab.box ? {} : await s.tab.run(feel, last?.x ?? s.finger?.x ?? 0, last?.y ?? s.finger?.y ?? 0);
    if (last) s.finger = last;
    if (list.some((e) => ["wheel", "touch", "key", "up"].includes(e.k))) calm(s);
    return now;
  } catch {
    return {};
  }
}

export async function copied(id) {
  return { text: cut(bare(await mine(id).tab.run(picked)), 100000) };
}

export async function control(id, b) {
  if (!agents.get(id)) throw new Error("That agent is gone.");
  const s = await take(id, b.on === true, { said: b.no ? "no" : "", anyway: b.anyway === true });
  if (b.on === true && b.w) await alone(s, () => resize(s, sized(b)));
  tell(s);
  return {};
}

export async function size(id, b) {
  const s = live(id);
  if (s.yours) await alone(s, () => resize(s, sized(b)));
  return {};
}

export async function go(id, b) {
  const s = mine(id);
  const { url, key } = place(b.page);
  s.picked.add(key);
  s.jumped = false;
  s.was = "";
  s.tab.halt();
  const { errorText } = await s.tab.send("Page.navigate", { url });
  if (errorText && errorText !== "net::ERR_ABORTED") throw new Error(`${spot(url).key} didn't open.`);
  return {};
}

export function reply(id, b) {
  const s = mine(id);
  const { box } = s.tab;
  s.tab.box = null;
  box?.end(b.ok === true);
  tell(s);
  return {};
}

export function reload(id) {
  const { tab } = mine(id);
  tab.halt();
  tab.quiet("Page.reload");
  return {};
}

export function forget(id) {
  shut(id);
  return {};
}
