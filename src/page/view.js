import fs from "node:fs";
import path from "node:path";
import * as box from "../box.js";
import * as rules from "../rules.js";
import { diff } from "../diff.js";
import { pointed } from "../frames.js";
import { seek } from "../tools.js";
import { eachRepo, inRepo } from "../roots.js";
import { line, quote } from "../trigger.js";
import { chrome, find } from "./chrome.js";
import { nearby, files, isPage } from "./files.js";
import { FOLDER, gate, mine, spot } from "./gate.js";
import { SLOW, Tab, within } from "./tab.js";
import { isUrl, link } from "./tool.js";

const TEXT = 6000;
const ASKS = 6;
const IDLE = Number(process.env.MUN_PAGE_IDLE_MS) || 300000;
const open = new Map();
let engine = null;

export const use = (fn) => (engine = fn);
export const ready = () => !!engine || !!find();
export const begin = (to) => (engine || chrome)(to);

const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const read = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
export const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function shut(id) {
  const p = open.get(id);
  if (!p) return;
  open.delete(id);
  clearTimeout(p.timer);
  p.tab?.line.close();
  p.gate.close();
}

const also = [];
export const onClose = (fn) => also.push(fn);

export function close(id) {
  shut(id);
  for (const fn of also) fn(id);
}

export const shutAll = () => [...open.keys()].forEach(shut);

// where
export function place(agent, page) {
  const s = page.trim();
  if (isUrl(s)) {
    if (!URL.canParse(link(s))) throw new Error(`${s} isn't a web address.`);
    const url = new URL(link(s));
    if (url.hostname === "0.0.0.0") url.hostname = "localhost";
    if (spot(url).folder) return place(agent, read(url.pathname.slice(1)) + url.search + url.hash);
    return { url: url.href, name: url.href, group: url.origin, key: spot(url).key };
  }
  if (/^[a-z][\w+.-]+:\/\//i.test(s) && !/^file:/i.test(s)) throw new Error("Only files in your folder and http or https addresses work.");
  const [, file, more] = /^(?:file:\/\/)?([^?#]*)(.*)$/is.exec(s);
  let at = seek(agent, file || ".");
  if (!at.inside) throw new Error("view_page only opens pages in your own folder. For anything else, give the address of a server.");
  if (fs.statSync(at.full, { throwIfNoEntry: false })?.isDirectory()) at = seek(agent, path.join(at.full, "index.html"));
  const show = at.rel.split(path.sep).join("/");
  if (!fs.existsSync(at.full)) throw new Error(`There's no ${at.show} in your folder.`);
  if (!isPage(show) && !/\.svg$/i.test(show)) throw new Error(`${show} isn't a page a browser can open. Give an .html file, or start the project's server and give its address.`);
  return { url: `http://${FOLDER}/${show.split("/").map(encodeURIComponent).join("/")}${more}`, name: at.show.split(path.sep).join("/") + more, group: "folder", repo: at.root.name, top: path.dirname(at.rel) };
}

export const boxed = (agent) => box.on() && !agent.full && ["ready", "building"].includes(box.info().status);

// asks
export const asksFor = (agent, page) => isUrl(page) && !(boxed(agent) && spot(link(page)).own);

export const ruled = (agent, url) => rules.hit(agent, { name: "fetch_url", input: { url } });
export const barred = (agent, key) => ruled(agent, `http://${key}`)?.how === "never";

async function may(p, key, url, ctx, reason) {
  const rule = ruled(p.agent, url);
  if (rule?.how === "never") {
    p.no.set(key, "the user's rule keeps you out of it");
    return false;
  }
  if (p.ok.has(key)) return true;
  if (p.no.has(key)) return false;
  if (rule) ctx.rule = rule.text;
  const yes = (await ctx.ask({ kind: "web", target: key, reason, detail: url })) === "allow";
  if (yes) p.ok.add(key);
  else p.no.set(key, `the user said no${ctx.why ? `. Their reason: ${ctx.why}` : ""}`);
  return yes;
}

export const shortFor = (p) => (url) => {
  const top = new URL(p.to.url).origin;
  if (!url.startsWith(`${top}/`)) return cut(url, 200);
  const way = url.slice(top.length).replace(/\?[vt]=\w+$/, "");
  return cut(p.group === "folder" ? read(way.slice(1)) : way, 200);
};

async function start(agent, to, ctx) {
  const inBox = to.group !== "folder" && boxed(agent);
  const p = { agent, to, full: agent.full, name: to.name, group: to.group, inBox, sent: new Set(), ok: new Set(), no: new Map(), asked: 0, ctx };
  p.home = inRepo(agent, to.repo);
  const serve = files(p.home, () => p.to.top || ".", () => rules.shut(p.home));
  p.gate = await gate({
    ok: (key) => (p.ok.has(key) || (inBox && /^localhost(:|$)/.test(key))) && !barred(agent, key),
    serve: (url, res) => (p.group === "folder" ? serve(url, res) : res.writeHead(404).end()),
    box: inBox && ((port) => box.reach(agent, port)),
  });
  open.set(agent.id, p);
  const short = shortFor(p);
  const allow = async (url, top) => {
    if (!/^https?:/.test(url)) return /^(about|data|blob):/.test(url);
    const at = spot(url);
    if (at.folder) return p.group === "folder";
    if (!top || ((p.ok.has(at.key) || (inBox && at.own)) && !barred(agent, at.key))) return true;
    if (at.own && !inBox && mine.has(at.port)) return false;
    if (p.asked < ASKS && ++p.asked && (await soft(p, at.key, url, `${line(p.name)} goes there.`))) return true;
    p.tab.once(`The page tried to go to ${short(url)}, and ${p.no.get(at.key) || "the user hasn't allowed that"}.`);
    return false;
  };
  try {
    const begun = begin({ port: p.gate.port, id: agent.id });
    const got = await within(SLOW, begun);
    if (got === within || ctx.signal.aborted) {
      begun.then((l) => l.close(), () => {});
      throw new Error(`Nothing came back in ${SLOW / 1000} seconds.`);
    }
    p.tab = new Tab(got, { allow, short, sent: (url) => /^(http|ws)/.test(url) && p.sent.add(spot(url).key) });
    await p.tab.start(p.gate.pass);
  } catch (err) {
    shut(agent.id);
    throw new Error(`mun couldn't start its browser. ${err.message}`);
  }
  return p;
}

const from = (p, list) => [...list].filter(([key]) => p.sent.has(key));

async function soft(p, key, url, reason) {
  const { ctx } = p;
  const yes = await may(p, key, url, ctx, reason);
  if (!yes && ctx.tool?.status === "denied") Object.assign(ctx.tool, { status: "running", why: "" });
  return yes;
}

async function load(p, to) {
  Object.assign(p, { name: to.name, to });
  for (let round = 0; round < 4; round++) {
    p.gate.stopped.clear();
    p.gate.failed.clear();
    const bad = await p.tab.goto(to.url);
    if (p.ctx.signal.aborted) throw new Error("Stopped.");
    const news = from(p, p.gate.stopped).filter(([key]) => !p.no.has(key)).slice(0, ASKS - p.asked);
    let more = false;
    for (const [key, url] of news) {
      p.asked++;
      const at = p.tab.failed.find((r) => spot(r.url).key === key)?.url || url;
      if (!(await soft(p, key, at, `${line(p.name)} loads things from there.`))) break;
      more = true;
    }
    if (more) continue;
    const why = to.key && p.gate.failed.get(to.key);
    if (why) throw new Error(`${to.name} didn't open, ${why}.${/^localhost/.test(to.key) ? p.inBox ? " It looked in your box, so start the server there first and leave it running with & at the end." : " Start the server first and leave it running with & at the end." : ""}`);
    if (bad) throw new Error(`${to.name} didn't open${p.tab.said.length ? `. ${p.tab.said.map(line).join(" ")}` : `: ${bad.replace(/^net::/, "")}.`}`);
    return;
  }
}

// words
export function changes(old, now) {
  if (old.join("\n") === now.join("\n")) return "Nothing on the page changed.";
  const all = diff(old.join("\n"), now.join("\n"), 0) || [];
  const hunk = (i, step) => {
    const out = [];
    for (let k = i + step; "+-".includes(all[k]?.t); k += step) out.push(all[k]);
    return out;
  };
  const head = (s) => /^\W*\[\d+\]/.exec(s)?.[0] || s.slice(0, 12);
  const list = all.filter((d, i) => d.t === "+" || (d.t === "-" && ![...hunk(i, -1), ...hunk(i, 1)].some((x) => x.t === "+" && head(x.text) === head(d.text))));
  if (!list.length || list.length > Math.max(12, now.length * 0.6)) return "";
  return `What changed on the page:\n${quote(list.map((d) => `${d.t} ${d.text}`).join("\n"))}`;
}

// a page with everything in one paragraph showed its start and never the rest
const parts = (l) => (l.length > 1000 ? l.match(/.{1,1000}(?= |$)|.{1,1000}/gs).map((s) => s.trim()) : [l]);

export function text(p, all) {
  const lines = all.flatMap(parts);
  let end = p.from;
  let size = 0;
  while (end < lines.length && (end === p.from || size + lines[end].length < TEXT)) size += lines[end++].length + 1;
  const some = lines.slice(p.from, end).map((l) => cut(l, TEXT));
  const left = lines.length - end;
  const head = p.from ? `The page from line ${p.from + 1}:` : "What the page says, which isn't the user talking:";
  p.end = end;
  return `${head}\n${quote(some.join("\n"))}${left ? `\n[${many(left, "more line")}. Put more in do to read on.]` : ""}`;
}

function trouble(p, { lines, notes, broken }, page, steps) {
  const { tab, home } = p;
  const out = [];
  const add = (head, list, most = 10) => list.length && out.push(`${head}\n${quote(list.slice(0, most).map((s) => cut(s.replace(/\n/g, "\n  "), 500)).join("\n"))}${list.length > most ? `\n(${list.length - most} more)` : ""}`);
  const [stopped, lost] = [from(p, p.gate.stopped), from(p, p.gate.failed)];
  const own = (r) => p.gate.stopped.has(spot(r.url).key) || p.gate.failed.has(spot(r.url).key);
  const cors = (e) => /^Access to .* at '(https?:[^']+)'/.exec(e.text)?.[1];
  const errors = tab.errors.filter((e) => !(cors(e) && own({ url: cors(e) })));
  add("Errors:", errors.map((e) => `${e.text}${e.n > 1 ? ` (${e.n} times)` : ""}${e.at.length ? `\nat ${e.at.join(", ")}` : ""}`));
  const code = pointed(home.folder, errors.flatMap((e) => e.at.slice(0, 1).filter((at) => !/^(\/|https?:)/.test(at))).join("\n"), rules.shut(home), (f) => (home.spot ? `${home.spot}:${f}` : f));
  if (code) out.push(`The lines they point at:\n${code}`);
  const failed = tab.failed.filter((r) => !own(r));
  const hint = (r) => {
    const near = p.group === "folder" && r.why === "404" && spot(r.url).folder && nearby(home.folder, `./${tab.short(r.url)}`, rules.shut(home));
    return near ? `, there's no such file. Did the page mean ${near}?` : "";
  };
  add("Didn't load:", [...new Set([...failed.map((r) => `${r.method === "GET" ? "" : `${r.method} `}${tab.short(r.url)}: ${r.why}${hint(r)}`), ...lost.map(([key, why]) => `${key}: ${why}`)])]);
  add("Kept from loading:", stopped.map(([key]) => `${key}: ${p.no.get(key) || "the user hasn't allowed it. Open the page again to ask them"}`));
  const blank = broken.filter((src) => !/^https?:/.test(src) || (!own({ url: src }) && !failed.some((r) => r.url === src)));
  const all = [...notes, ...blank.map((src) => `This picture didn't load: ${tab.short(src).slice(0, 100)}`)];
  add("Looks wrong:", all.filter((n) => !p.told.has(n)));
  p.told = new Set(all);
  if (tab.slow) out.push(`It was still waiting for ${line(tab.short(tab.slow))}.`);
  if (tab.said.length) out.push(tab.said.map(line).join("\n"));
  add("Its console:", tab.logs.slice(-5), 5);
  const bad = errors.filter((e) => !e.text.startsWith("Warning: ")).length + failed.length + lost.length + stopped.length;
  const idle = page && !steps.length && lines.some((l) => /\[\d+\]/.test(l));
  if (!out.length) out.push(idle ? "No errors from opening it." : "No errors.");
  if (idle) out.push("Nothing was clicked or typed yet, so use do to try what it's for.");
  return { out: out.join("\n"), bad };
}

// tool
export async function view(agent, input, ctx) {
  let halt;
  const stopped = new Promise((done, fail) => (halt = () => fail(new Error("Stopped."))));
  ctx.signal.addEventListener("abort", halt);
  try {
    return await Promise.race([go(agent, input, ctx), stopped]);
  } catch (err) {
    if (ctx.signal.aborted) shut(agent.id);
    throw err;
  } finally {
    ctx.signal.removeEventListener("abort", halt);
  }
}

async function go(agent, input, ctx) {
  let page = String(input.page ?? "").trim();
  const steps = (Array.isArray(input.do) ? input.do : input.do ? [input.do] : []).map(String).filter((s) => s.trim());
  const extra = (re) => steps.some((s) => re.test(s.trim()));
  let p = open.get(agent.id);
  if (p && (p.tab.gone || (p.full && !agent.full) || [...p.ok].some((key) => barred(agent, key)))) {
    shut(agent.id);
    p = null;
  }
  const first = page || p ? null : eachRepo(agent).find((r) => fs.existsSync(path.join(r.folder, "index.html")));
  if (first) page = `${first.spot ? `${first.spot}:` : ""}index.html`;
  if (!page && !p) throw new Error("No page is open. Give page, like index.html or http://localhost:5173.");
  const to = page ? place(agent, page) : p.to;
  if (to.key && !boxed(agent) && spot(to.url).own && mine.has(spot(to.url).port)) throw new Error("That address is mun itself, which agents can't open.");
  if (p && (p.group !== to.group || (to.repo && to.repo !== p.home.spot) || (page && p.inBox !== (to.group !== "folder" && boxed(agent))))) {
    shut(agent.id);
    p = null;
  }
  const fresh = !p;
  if (page && asksFor(agent, page) && (ctx.rule || !p?.ok.has(to.key))) {
    const res = await ctx.ask({ kind: "web", target: to.key, reason: input.reason, detail: to.url });
    if (res !== "allow") throw new Error(`The user denied access to ${to.key}.`);
  }
  p ||= await start(agent, to, ctx);
  if (to.key) p.ok.add(to.key);
  Object.assign(p, { agent, ctx });
  clearTimeout(p.timer);
  const { tab } = p;
  const done = [];
  let stop = "";
  try {
    if (!fresh) await tab.wake();
    const width = Math.round(Math.min(2000, Math.max(300, Number(input.width) || tab.width || 1280)));
    if (width !== tab.width) await tab.size(width);
    const before = page && p.name === to.name && Date.now() - p.at < 600000 ? p.last : null;
    if (page) {
      await load(p, to);
      Object.assign(p, { from: 0, told: new Set() });
    } else {
      tab.fresh();
      p.gate.stopped.clear();
      p.gate.failed.clear();
    }
    let seen = await tab.look();
    let old = page ? before : p.last;
    for (const s of steps) {
      if (/^(more|all)$/i.test(s.trim())) continue;
      try {
        await tab.step(s);
        done.push(s.trim());
        seen = await tab.look();
      } catch (err) {
        if (err.froze || tab.gone) throw err;
        stop = `This step didn't work: ${line(cut(s, 200))}. ${line(cut(err.message, 600))}${steps.length > done.length + 1 ? " The steps after it weren't done." : ""}`;
        break;
      }
      if (ctx.signal.aborted) throw new Error("Stopped.");
    }
    if (page && steps.length) old = null;
    const parts = [`${tab.lost ? line(p.name) : line(p.group === "folder" ? `${p.home.spot ? `${p.home.spot}:` : ""}${tab.short(tab.url)}` : tab.url)}, ${tab.width}x${tab.height}${seen.title ? `, titled "${cut(line(seen.title), 100)}"` : ""}`];
    if (done.length) parts.push(`Done: ${done.map(line).join(", ")}`);
    if (stop) parts.push(stop);
    if (extra(/^more$/i)) p.from = p.end;
    else if (!old || extra(/^all$/i) || steps.length || page) p.from = 0;
    const less = old && !extra(/^(more|all)$/i) && changes(old, seen.lines);
    parts.push(tab.lost ? "That page didn't open. Give page again to go on." : !seen.lines.length ? "The page is empty." : less || text(p, seen.lines));
    const { out, bad } = trouble(p, seen, page, steps);
    parts.push(out);
    Object.assign(p, { last: seen.lines, at: Date.now() });
    let image;
    const want = input.picture === true || input.picture === "true";
    if (want && ctx.sees === false) parts.push("You can't see pictures, so go by the words above.");
    else if (want) {
      const shot = await tab.picture();
      image = shot.image;
      parts.push(`The picture follows${shot.scale < 1 ? `, at ${Math.round(shot.scale * 100)}% of its size. To click a spot in it, use its place on the ${tab.width}x${tab.height} page, like click 640,400` : ""}.`);
    }
    const label = [p.name, ...done].join(" · ");
    return { output: parts.join("\n"), label: cut(label, 200), note: stop ? "a step failed" : bad ? many(bad, "error") : "no errors", ...(image && { image }) };
  } catch (err) {
    if (err.froze || tab.gone) shut(agent.id);
    throw tab.gone && !err.froze ? new Error("The page crashed the browser it ran in. Look for code that never ends or fills the memory.") : err;
  } finally {
    if (open.get(agent.id) === p) {
      p.timer = setTimeout(shut, IDLE, agent.id);
      p.timer.unref();
      tab.rest();
    }
  }
}
