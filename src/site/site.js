import dns from "node:dns";
import net from "node:net";
import * as broker from "../broker.js";
import * as store from "../store.js";
import * as shown from "../shown.js";
import { send } from "../bus.js";
import { line } from "../trigger.js";
import { resize } from "../page/cast.js";
import { gate, isNear, mine, spot } from "../page/gate.js";
import { within, SLOW } from "../page/tab.js";
import { barred, begin, changes, cut, onClose, ready, ruled, text } from "../page/view.js";
import { dial } from "../wall/sites.js";
import { acts } from "./acts.js";
import { local, made, named } from "./made.js";
import { showing, Typed } from "./secret.js";
import { kin, Site } from "./tab.js";

const ASKS = 6;
const HITS = 3;
const REST = Number(process.env.MUN_SITE_IDLE_MS) || 600000;
const SIGNED = Number(process.env.MUN_SITE_SIGNED_MS) || 2 * 3600000;
const WIDE = { w: 1280, h: 800, dpr: 1, touch: false, mobile: false };
const open = new Map();
const ears = [];

export const get = (id) => open.get(id);
export const onNews = (fn) => ears.push(fn);
const tell = (s, method, p) => ears.forEach((fn) => fn(s, method, p));

// places
const bare = (key) => key.replace(/^www\./, "");
const alike = (a, b) => a === b || (bare(a) === bare(b) && !/^[\d.:[\]]+$/.test(a));
const owned = (s, key) => [...s.ok].some((k) => alike(k, key)) || [key, `www.${key}`, bare(key)].some((k) => broker.allowed(s.agent, "web", k));
const close = (at) => net.isIP(at.name) > 0 && isNear(at.name);

// a name can point back at this computer
async function reach(at) {
  const list = net.isIP(at.name) ? [] : await dns.promises.lookup(at.name, { all: true }).catch(() => []);
  if (list.some((a) => isNear(a.address))) throw Object.assign(new Error("near"), { code: "NEAR" });
  return dial(at);
}
export const hostOf = (s) => (s.tab?.url && /^https?:/.test(s.tab.url) && !s.tab.lost ? spot(s.tab.url).key : "");
export const show = (url) => cut(line(shown.look({ url: String(url) }).text), 300);

export function place(page) {
  const typed = String(page).trim();
  const near = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(?=[/?#]|$)/i.test(typed);
  const url = /^[a-z][\w+.-]*:\/\//i.test(typed) ? typed : `${near ? "http" : "https"}://${typed}`;
  if (!/^https?:/i.test(url) || !URL.canParse(url) || !/[.:]|^localhost$/.test(new URL(url).hostname)) throw new Error(`${cut(typed, 200)} isn't a web address. It looks like example.com or https://example.com/page.`);
  const u = new URL(url);
  if (u.username || u.password) throw new Error("Leave the name and password out of the address. The user signs in themselves.");
  const at = spot(u.href);
  if (at.folder) throw new Error("Open pages in your folder with view_page.");
  if (at.own && mine.has(at.port)) throw new Error("That address is mun itself, which agents can't open.");
  if (local(at)) throw new Error("That page is on this computer. Open it with view_page.");
  return { url: u.href, key: at.key, at };
}

// the people part of an ask
const signins = () => new Set(store.load("signins.json", []));
export const knows = (key) => signins().has(key);
function remember(key) {
  const all = signins();
  if (!key || all.has(key)) return;
  store.save("signins.json", [...all, key].slice(-500));
}

// a page an agent could have put up isn't a place to type a password
export const blind = (s, key) => !!key && (made(key) === "never" || (made(key) === "ask" && !(s.picked.has(key) || knows(key) || named(s.agent.id, key))));
const watched = (s, key) => !!key && s.typed.sites().some((k) => kin(k, key));
const leaks = (s, text) => s.typed.on(text, (k) => kin(k, hostOf(s)));
const short = (s, url) => (s.typed.size ? spot(url).key : show(url));

export function view(id) {
  const s = open.get(id);
  return s ? { host: hostOf(s), yours: !!s.yours, asks: s.asks || "", signed: [...s.signed] } : null;
}

const news = (s) => {
  const now = JSON.stringify(view(s.agent.id));
  if (s.news === now) return;
  s.news = now;
  send({ op: "site", agentId: s.agent.id, site: view(s.agent.id) });
};

// close
export function shut(id) {
  const s = open.get(id);
  if (!s) return;
  open.delete(id);
  s.shut = true;
  clearTimeout(s.timer);
  s.typed.clear();
  s.done?.(false);
  tell(s);
  s.tab?.line.close();
  s.gate.close();
  send({ op: "site", agentId: id, site: null });
}

export const shutAll = () => [...open.keys()].forEach(shut);
onClose(shut);

export function rest(s) {
  clearTimeout(s.timer);
  if (s.yours || s.live || s.views.size) return;
  s.timer = setTimeout(shut, s.signed.size ? SIGNED : REST, s.agent.id);
  s.timer.unref();
}

// asks
async function soft(s, req) {
  const { ctx } = s;
  if (!ctx) return false;
  const res = (await ctx.ask(req)) === "allow";
  if (!res && ctx.tool?.status === "denied") Object.assign(ctx.tool, { status: "running", why: "" });
  return res;
}

async function mayGo(s, url, why) {
  const { key } = spot(url);
  const rule = ruled(s.agent, url);
  if (rule?.how === "never") {
    s.no.set(key, "the user's rule keeps you out of it");
    return false;
  }
  if (!rule && owned(s, key)) return true;
  if (rule && s.ok.has(key)) return true;
  if (s.no.has(key) || s.asked >= ASKS || !s.ctx) return false;
  s.asked++;
  if (rule) s.ctx.rule = rule.text;
  if (watched(s, hostOf(s)) && s.typed.has(key)) return false;
  const yes = await soft(s, { kind: "web", target: key, reason: why, detail: s.typed.clean(show(url)) });
  if (yes) s.ok.add(key);
  else s.no.set(key, `the user said no${s.ctx?.why ? `. Their reason: ${s.ctx.why}` : ""}`);
  return yes;
}

async function allow(s, url, top) {
  if (!/^https?:/.test(url)) return /^(about|data|blob):/.test(url);
  const at = spot(url);
  if (at.folder || local(at)) {
    if (top) s.tab.once(`mun kept the page from going to ${at.key}, which is on this computer.`);
    return false;
  }
  if (!top) return true;
  if (s.yours) {
    const yes = !barred(s.agent, at.key) && (!close(at) || owned(s, at.key));
    if (!yes) s.tab.once(`mun kept the page from going to ${at.key}.`);
    return yes;
  }
  if (await mayGo(s, url, `${hostOf(s) || "The page"} goes there.`)) return true;
  s.tab.once(`The page tried to go to ${short(s, url)}, and ${s.no.get(at.key) || "the user hasn't allowed that"}.`);
  return false;
}

// a press that sends something
async function sure(s, act, { method, url, again }) {
  const { at = {}, what } = act;
  const to = url && URL.canParse(url) ? spot(url).key : "";
  const from = hostOf(s) || to;
  const facts = [...(at.fields || []), !at.fields?.length && (at.said || at.row), act.said && `The page asks: ${act.said}`, method && to && !alike(to, from) && `It goes to ${to}`, method && !/^(GET|POST)$/.test(method) && `It's a ${method} request`, method === "GET" && `It opens ${show(url)}`, again && `You said no to this before: ${again}`].filter(Boolean).map((f) => s.typed.clean(shown.veil(f)));
  const yes = await soft(s, { kind: "press", target: from, act: s.typed.clean(what), detail: facts.join("\n"), reason: s.why || "", ...(s.signed.size && { mine: true }) });
  if (!yes) act.why = s.ctx?.why || "";
  return yes;
}

// the new tab a link asks for opens in this one
function popup(s, url) {
  if (!/^https?:/.test(url) || !(s.yours || s.tab.act?.at?.href === url)) return;
  s.tab.said = s.tab.said.filter((x) => !/in a new tab/.test(x));
  s.tab.quiet("Page.navigate", { url });
}

async function start(agent, ctx) {
  const s = { agent, ctx, ok: new Set(), no: new Map(), signed: new Set(), picked: new Set(), hits: 0, views: new Map(), typed: new Typed(), asked: 0, from: 0, full: agent.full };
  s.gate = await gate({
    ok(key) {
      const at = spot(`http://${key}`);
      return !local(at) && !barred(s.agent, key) && (!close(at) || owned(s, key));
    },
    serve: (url, res) => res.writeHead(404).end(),
    dial: reach,
  });
  open.set(agent.id, s);
  try {
    const begun = begin({ port: s.gate.port, id: `site-${agent.id}`, scale: 1, kids: true });
    const got = await within(SLOW, begun);
    if (got === within || ctx.signal.aborted || s.shut) {
      begun.then((l) => l.close(), () => {});
      throw new Error(got === within ? `Nothing came back in ${SLOW / 1000} seconds.` : "Stopped.");
    }
    s.tab = new Site(got, {
      allow: (url, top) => allow(s, url, top),
      sure: (act, request) => sure(s, act, request),
      signed: () => s.signed,
      typed: (id, v, odd) => {
        if (!s.yours || (odd && !s.asks)) return;
        s.typed.add(id, v, hostOf(s));
        s.wrote = hostOf(s);
      },
      moved: () => tell(s),
      short: (url) => short(s, url),
      sent: () => {},
    });
    got.on((method, p, kid) => {
      if (method === "mun.popup" || method === "Page.windowOpen") popup(s, p.url);
      if (method === "mun.gone") s.gone = true;
      if (method === "Page.frameNavigated" && !p.frame.parentId) {
        const key = /^https?:/.test(p.frame.url) ? spot(p.frame.url).key : "";
        s.trail = watched(s, s.seat) && !watched(s, key) ? p.frame.url : "";
        s.seat = key;
        s.shows = false;
      }
      if (!kid) tell(s, method, p);
    });
    await s.tab.start(s.gate.pass);
    await resize(s, WIDE);
  } catch (err) {
    shut(agent.id);
    throw new Error(`mun couldn't start its browser. ${err.message}`);
  }
  return s;
}

// your turn
export async function take(id, on, { said = "", anyway = false } = {}) {
  const s = open.get(id);
  if (!s) throw new Error("The browser is closed. The agent opens it again when it needs it.");
  if (on === !!s.yours) return s;
  if (on) {
    clearTimeout(s.timer);
    s.yours = s.tab.yours = true;
    s.wrote = "";
    s.tab.act = null;
    if (!s.live) await s.tab.wake().catch(() => {});
    await s.tab.run(`() => globalThis.mun?.yours?.()`).catch(() => {});
  } else {
    s.tab.box?.end(false);
    s.tab.box = null;
    const text = s.typed.size && !s.gone && !s.tab.gone && !s.tab.lost ? await everything(s) : "";
    if (anyway) {
      s.typed.pass(text);
      s.hits = 0;
    } else if (s.typed.has(text)) {
      s.shows = true;
      tell(s);
      return s;
    }
    s.shows = false;
    s.yours = s.tab.yours = false;
    s.tab.act = null;
    s.tab.fresh();
    const key = hostOf(s);
    for (const k of [s.wrote, s.asks && said !== "no" && key].filter(Boolean)) {
      s.signed.add(k);
      if (said !== "no") remember(k);
    }
    s.lines = null;
    await resize(s, WIDE).catch(() => {});
    if (!s.live && !s.views.size) s.tab.rest();
    s.done?.(said !== "no");
  }
  tell(s);
  news(s);
  rest(s);
  return s;
}

// all a page shows, but not what's in your own boxes
async function everything(s) {
  const seen = await s.tab.look();
  const { text, values } = await s.tab.run(showing);
  return [words(s, seen), text, values].join("\n");
}

const words = (s, seen) => [s.tab.url, seen.title, ...seen.lines, ...seen.notes, ...s.tab.said].join("\n");

// the page shows what you typed, so you decide before the agent sees it
async function cover(s) {
  const { ctx } = s;
  const key = hostOf(s);
  if (++s.hits > HITS) {
    shut(s.agent.id);
    throw new Error("mun closed the browser and ended the sign-in, because the page kept showing something only the user can see. Tell them.");
  }
  const res = await ctx.ask({ kind: "signin", target: key, reason: s.why, shows: true, detail: "The page shows something you typed in private." });
  if (res === "allow") {
    s.shows = true;
    const wait = turn(s);
    await take(s.agent.id, true);
    s.shows = true;
    tell(s);
    s.cut = true;
    if (await wait) return;
  }
  if (ctx.tool?.status === "denied") Object.assign(ctx.tool, { status: "running", why: "" });
  throw Object.assign(new Error("The user kept this page to themselves. Give page to go somewhere else."), { kept: true });
}

function turn(s) {
  const { ctx } = s;
  ctx.stuck?.(true);
  const wait = new Promise((done, fail) => {
    const halt = () => end(() => fail(new Error("Stopped.")));
    const end = (fn) => {
      ctx.signal.removeEventListener("abort", halt);
      s.done = null;
      s.asks = "";
      if (!ctx.signal.aborted) ctx.stuck?.(false);
      fn();
      news(s);
    };
    s.done = (yes) => end(() => (s.shut ? fail(new Error("The user closed the browser.")) : done(yes)));
    ctx.signal.addEventListener("abort", halt);
  });
  // Stop can come while control is still changing hands, before anyone waits for this
  wait.catch(() => {});
  return wait;
}

// the user can take control in the middle of a call
async function read(s) {
  for (;;) {
    if (s.yours) {
      await turn(s);
      s.cut = true;
    }
    await here(s);
    const seen = await s.tab.look();
    if (s.yours) continue;
    if (!leaks(s, words(s, seen))) return { ...seen, said: [...s.tab.said] };
    await cover(s);
  }
}

async function handOver(s, reason) {
  const key = hostOf(s);
  if (!key) throw new Error("Open the site's sign-in page first.");
  const { ctx } = s;
  if (blind(s, key)) return `mun doesn't let the user sign in on ${key}, because an agent could have put that page up. ${made(key) === "ask" ? "If they have an account there, they can write that address in the chat themselves. " : ""}Go on without it, or tell them what you can't do.`;
  const fresh = !knows(key);
  const given = s.picked.has(key) || named(s.agent.id, key);
  const res = await ctx.ask({ kind: "signin", target: key, reason: reason || s.why, detail: [new URL(s.tab.url).protocol !== "https:" && "This page isn't secure, so others on the network could read what you type.", /(^|\.)xn--/.test(key) && "This address has letters that can look like other ones.", fresh && `You haven't signed in here with mun before${given ? "" : `, and ${s.agent.name} picked this address, not you`}. Check the name.`].filter(Boolean).join("\n") });
  if (res !== "allow") {
    if (ctx.tool?.status === "denied") Object.assign(ctx.tool, { status: "running", why: "" });
    return `The user doesn't want to do that now${ctx.why ? `. Their reason: ${ctx.why}` : ""}. Go on without it, or tell them what you can't do.`;
  }
  s.asks = key;
  const wait = turn(s);
  await take(s.agent.id, true);
  const did = await wait;
  return did ? "The user had the browser and handed it back." : "The user handed it back without doing it. Go on without it, or tell them what you can't do.";
}

// tool
export async function use(agent, input, ctx) {
  let halt;
  const stopped = new Promise((done, fail) => (halt = () => fail(new Error("Stopped."))));
  ctx.signal.addEventListener("abort", halt);
  try {
    return await Promise.race([go(agent, input, ctx), stopped]);
  } catch (err) {
    const s = open.get(agent.id);
    if (s) err.message = leaks(s, err.message) ? "That didn't work on this page." : shown.veil(err.message);
    throw err;
  } finally {
    ctx.signal.removeEventListener("abort", halt);
  }
}

const asking = /^(sign[ -]?in|log[ -]?in|ask (the )?user|hand over)\b/i;

async function go(agent, input, ctx) {
  if (!ready()) throw new Error("mun needs Chrome, Edge, Brave or Chromium for this, or the mun app.");
  const page = String(input.page ?? "").trim();
  const steps = (Array.isArray(input.do) ? input.do : input.do ? [input.do] : []).map(String).filter((x) => x.trim());
  const extra = (re) => steps.some((x) => re.test(x.trim()));
  let s = open.get(agent.id);
  if (s && (s.gone || s.tab?.gone || (s.full && !agent.full))) {
    shut(agent.id);
    s = null;
  }
  if (!page && !s) throw new Error("No site is open. Give page, like https://example.com.");
  const to = page && place(page);
  if (s?.yours) {
    Object.assign(s, { ctx, live: true });
    try {
      await turn(s);
      return await finish(s, ["The user took control of the browser and has handed it back, so your steps were skipped."], { input, ctx, label: "after the user" });
    } finally {
      ended(s);
    }
  }
  if (to && (ctx.rule || !s || !owned(s, to.key))) {
    const res = await ctx.ask({ kind: "web", target: to.key, reason: input.reason, detail: show(to.url) });
    if (res !== "allow") throw new Error(`The user denied access to ${to.key}.`);
  }
  const fresh = !s;
  s ||= await start(agent, ctx);
  if (to) s.ok.add(to.key);
  Object.assign(s, { agent, ctx, why: input.reason || "", live: true, asked: 0 });
  clearTimeout(s.timer);
  news(s);
  const { tab } = s;
  const parts = [];
  const done = [];
  try {
    if (!fresh) await tab.wake();
    tab.fresh();
    let old = page ? null : s.lines;
    if (to) {
      if (acts(to.url) && !(await soft(s, { kind: "press", target: to.key, act: "open an address that may change something", detail: show(to.url), reason: s.why }))) throw new Error("The user said no to opening that address.");
      tab.act = null;
      s.no.clear();
      s.gate.failed.clear();
      s.from = 0;
      tab.status = 0;
      const bad = (await tab.goto(to.url))?.replace(/^net::/, "");
      const why = s.gate.failed.get(to.key)?.replace(/\.$/, "");
      const left = bad === "ERR_ABORTED" && !why;
      // word of a download comes a moment after the page gave up
      for (let i = 0; i < 80 && left && !tab.said.length && tab.status !== 204; i++) await new Promise((done) => setTimeout(done, 25));
      const how = left ? (tab.status === 200 ? "It's a file to download, not a page." : "The site sent no page back.") : bad === "ERR_HTTP_RESPONSE_CODE_FAILURE" && tab.status ? `The site answered with error ${tab.status} and an empty page.` : "";
      if (why || bad) throw new Error(`${to.key} didn't open${why ? `, ${why}.` : tab.said.length ? `. ${tab.said.map(line).join(" ")}` : how ? `. ${how}` : `: ${bad}.`}`);
    }
    await read(s);
    for (const x of steps) {
      if (s.cut) break;
      if (/^(more|all)$/i.test(x.trim())) continue;
      try {
        if (asking.test(x.trim())) {
          parts.push(await handOver(s, input.reason));
          old = null;
        } else await tab.step(x);
        done.push(x.trim());
        await read(s);
      } catch (err) {
        if (err.froze || err.kept || s.shut || tab.gone || ctx.signal.aborted) throw err;
        parts.push(`This step didn't work: ${line(cut(x, 200))}. ${leaks(s, err.message) ? "The page didn't let it." : line(cut(err.message, 600))}${steps.length > done.length + 1 ? " The steps after it weren't done." : ""}`);
        s.stop = true;
        break;
      }
      if (ctx.signal.aborted) throw new Error("Stopped.");
    }
    if (s.cut) parts.push("The user took control of the browser and has handed it back, so check where it is before you go on.");
    return await finish(s, parts, { input, ctx, done, old: s.cut ? null : old, page, more: extra(/^more$/i), all: extra(/^all$/i) });
  } catch (err) {
    if (s.shut) throw err;
    if (err.froze || tab.gone) shut(agent.id);
    throw tab.gone && !err.froze ? new Error("The page crashed. Open it again.") : err;
  } finally {
    ended(s);
  }
}

function ended(s) {
  Object.assign(s, { live: false, ctx: null, stop: false, cut: false });
  if (s.shut) return;
  if (!s.yours && !s.views.size) s.tab.rest();
  rest(s);
  news(s);
  tell(s);
}

// a page the user left open somewhere you can't go
async function here(s) {
  const key = hostOf(s);
  if (!key || (await mayGo(s, s.tab.url, "The browser is there now."))) return;
  throw new Error(`The browser is at ${key} now, and ${s.no.get(key) || "the user hasn't allowed that"}. Give page to go somewhere else.`);
}

async function finish(s, parts, { input, ctx, done = [], old, page, more, all, label }) {
  const { tab } = s;
  const seen = await read(s);
  if (more) s.from = s.end;
  else if (!old || all || done.length || page) s.from = 0;
  const head = `${show(s.trail === tab.url ? tab.url.replace(/[?#].*$/, "") : tab.url)}${seen.title ? `, titled "${cut(line(seen.title), 100)}"` : ""}`;
  const here = tab.url?.replace(/#.*$/, "");
  if (here !== s.where) old = null;
  s.where = here;
  const less = old && !more && !all && changes(old, seen.lines);
  const gone = !seen.lines.length && s.gate.failed.get(hostOf(s))?.replace(/\.$/, "");
  const tops = seen.notes.filter((n) => / is on top of /.test(n)).slice(0, 3);
  parts = [!tab.lost && head, done.length && `Done: ${done.map(line).join(", ")}`, ...parts, tab.lost || gone ? `That page didn't open${gone ? `, ${gone}` : tab.lost && tab.status >= 400 ? `, the site answered with error ${tab.status}` : ""}. Give page to go on, or use the step back.` : !seen.lines.length ? `The page is empty${tab.status >= 400 ? `, and the site answered with error ${tab.status}` : ""}.` : less || text(s, seen.lines), ...tops, ...seen.said.map(line)].filter(Boolean);
  s.lines = seen.lines;
  let image;
  if ((input.picture === true || input.picture === "true") && ctx.sees === false) parts.push("You can't see pictures, so go by the words above.");
  else if (input.picture === true || input.picture === "true") {
    image = await picture(s);
    parts.push(image ? "The picture follows, at 80% of its size. To click a spot in it, use its place on the 1280x800 page, like click 640,400." : "No picture, because the page shows something only the user can see.");
  }
  return { output: shown.veil(parts.join("\n")), label: cut(shown.veil([label || (input.page || hostOf(s)) && show(input.page || hostOf(s)), ...done].filter(Boolean).join(" · ")), 200), note: s.stop ? "a step failed" : hostOf(s), ...(s.signed.size && { mine: true }), ...(image && { image }) };
}

async function picture(s) {
  const { tab } = s;
  const risky = async () => {
    const { hid, text, values } = await tab.run(showing);
    if (hid || tab.told || (await tab.sealed())) return true;
    if (!leaks(s, `${text}\n${values}`)) return false;
    await cover(s);
    return true;
  };
  if (s.yours || (await risky())) return null;
  const { image } = await tab.picture();
  return s.yours || (await risky()) ? null : image;
}
