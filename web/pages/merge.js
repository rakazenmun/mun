import { odd, sign } from "../asks.js";
import { app, api, agentById, here } from "../state.js";
import { esc, many, aria, span, $, md } from "../text.js";
import { main, render, drawSoon } from "../draw.js";
import { openSheet } from "../sheet.js";
import { up } from "../places.js";
import { linesHtml } from "../lines.js";
import { eventHtml, steps } from "../events.js";
import { testWords } from "./race.js";

const busy = ["making", "fixing", "testing", "landing"];
export const mergeById = (id) => app.merges.find((m) => m.id === id);
export const mergeOn = (m) => busy.includes(m.status);
export const isOpen = (m) => !["done", "dropped"].includes(m.status);
export const mergesHere = () => here("merges").filter((m) => m.status === "open");
export const waits = (m) => (m.left ? `has ${many(m.left, "conflict")} that ${m.left === 1 ? "needs" : "need"} you` : "is done with the conflicts. Look at them and merge.");
const idNow = () => app.view.split("/")[1];
const ends = { merge: (m) => `Merge into ${m.base}`, update: () => "Update Branch", pr: () => "Update Branch", get: () => "Update Branch" };
const size = (n) => (n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);

// top
function line(m) {
  const by = agentById(m.as)?.name || m.name;
  if (m.status === "making") return "Making a copy…";
  if (m.status === "landing") return "Merging…";
  if (m.status === "dropped") return m.why ? esc(m.why) : `Dropped. ${esc(m.branch)} and ${esc(m.base)} didn't change.`;
  if (m.status === "done") return m.why ? esc(m.why) : m.merged ? `Merged into ${esc(m.base)}.` : `${esc(m.from)} is in ${esc(m.branch)} now.`;
  if (m.status === "testing" && (m.step === "copy" || m.test?.state === "line")) return "Copying the folder…";
  if (m.status === "testing") return "Testing the merged copy…";
  if (m.status === "fixing") return m.step === "agent" ? `${esc(by)} is fixing what broke, try ${m.tries} of 3…` : m.step === "copy" ? "Copying the folder…" : `${esc(by)} is going through ${many(m.total || 0, "conflict")}…`;
  if (!m.total) return m.extra?.length ? "Nothing clashed, but the test needed a fix. Nothing is merged yet." : "Nothing clashes. Nothing is merged yet.";
  return m.left ? `${m.left} of ${many(m.total, "conflict")} left for you to look at.` : `${m.total === 1 ? "The conflict is" : `All ${m.total} conflicts are`} settled. Nothing is merged yet.`;
}

function tools(m) {
  if (m.status === "landing" || !isOpen(m)) return "";
  if (mergeOn(m)) return `<button class="btn" data-act="mg-stop">Stop</button>`;
  return `<button class="btn" data-act="mg-drop">Drop It</button><button class="btn blue" data-act="mg-keep" ${m.left ? "disabled" : ""}>${esc(ends[m.how](m))}</button>`;
}

function note(m) {
  const out = [];
  if (m.why && isOpen(m)) out.push(`<div class="warn">${esc(m.why)}</div>`);
  if (m.status === "open" && m.open) {
    const others = here("agents").filter((a) => a.id !== m.as);
    out.push(`<div class="mg-again"><button class="btn small" data-act="mg-again" data-by="${m.as}">Ask ${esc(agentById(m.as)?.name || "Again")} Again</button>${others.length ? `<select data-mg-by aria-label="Ask another agent"><option value="">Ask another agent…</option>${others.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(a.model)})</option>`).join("")}</select>` : ""}</div>`);
  }
  if (m.said && m.tries) out.push(`<details class="mg-said"><summary>What ${esc(agentById(m.as)?.name || m.name)} said</summary><div class="body">${md(m.said)}</div></details>`);
  return out.join("");
}

function testHtml(m) {
  if (!isOpen(m) || m.status === "making") return "";
  const t = m.test;
  const time = t?.state === "running" ? ` <span data-since="${t.since}">${span(Date.now() - t.since)}</span>` : ["pass", "fail", "late"].includes(t?.state) ? ` · ${span(t.ms)}` : "";
  const k = `mg-test/${m.id}`;
  const row = `<span class="k">Test</span><span class="what mono" title="${esc(m.command)}">${esc(m.command)}</span><span class="r">${m.stale ? "Not run since you changed something" : testWords[t?.state] || "Not run yet"}${m.stale ? "" : time}</span>`;
  const done = t?.how && m.command ? `<details class="ev-tool ${m.stale ? "" : t.state}" ${app.diffs.has(k) ? "open" : ""}><summary data-act="mg-out" data-k="${k}">${row}</summary>${app.diffs.get(k) ?? ""}</details>` : m.command ? `<div class="ev-tool ${t?.state || ""}"><div class="row">${row}</div></div>` : "";
  const form = m.status === "open" && !m.open ? `<form data-form="mg-test" class="mg-run"><input name="command" class="mono" aria-label="Test command" autocomplete="off" spellcheck="false" placeholder="Test command, like npm test" value="${esc(m.command)}"><button class="btn small">${t?.how ? "Test Again" : "Run Test"}</button></form>` : "";
  const part = m.command && m.part === m.command ? `<div class="muted">These are only the tests ${esc(m.name)} ran, not all of them.${m.whole ? ` For all of them, run <span class="mono">${esc(m.whole)}</span>.` : ""}</div>` : "";
  return `${done}${part}${t?.why ? `<div class="muted">${esc(t.why)}</div>` : ""}${form}`;
}

// conflicts
const code = (rows, win) => `<div class="diff mono">${rows.map((r) => `<div class="ln ${{ "+": "add", "-": "del" }[r.t] || (r.dim ? "dim" : "")}"><span class="sign">${r.t === "+" ? "+" : r.t === "-" ? "−" : ""}</span><span class="txt">${odd(win ? r.text.replace(/\r$/, "") : r.text) || " "}</span></div>`).join("")}</div>`;
// every line of a file from Windows had a code for its line end behind it
const fromWin = (c) => ([c.start, c.mine, c.theirs].join("").match(/\r?\n/g) || [""]).every((end) => end[0] === "\r");
const plain = (text, dim) => (text ? text.replace(/\n$/, "").split("\n").map((t) => ({ t: " ", text: t, dim })) : []);
const sideHtml = (rows, text, win) => (text || rows?.length ? code(rows, win) : `<div class="diff muted">Nothing here</div>`);

const hows = (m, c) => ({ mine: `Kept ${m.name}'s`, theirs: `Kept ${m.from}'s`, both: "Kept both", swap: "Kept both", start: "Went back to the old lines", mix: "Fitted together", none: "Took it all out" })[c.facts?.how] || "";

function pillOf(m, c) {
  if (c.now === null) return mergeOn(m) && m.status !== "testing" ? `<span class="pill working"><span class="dot working"></span>Working on it</span>` : `<span class="pill waiting"><span class="dot waiting"></span>You pick</span>`;
  if (c.doubt) return `<span class="pill waiting"><span class="dot waiting"></span>Check this</span>`;
  return `<span class="pill">${esc(c.yours ? (c.pick === "own" ? "Your version" : `You: ${hows(m, c)}`) : hows(m, c))}</span>`;
}

const listed = (l) => l.slice(0, 6).map((t) => `<code>${odd(t.trim())}</code>`).join(" ") + (l.length > 6 ? ` and ${l.length - 6} more` : "");

function factsHtml(m, c) {
  if (!c.facts || c.yours) return "";
  const { lost, back, fresh } = c.facts;
  const out = [];
  if (lost.theirs.length) out.push(`Leaves out from ${esc(m.from)}: ${listed(lost.theirs)}`);
  if (lost.mine.length) out.push(`Leaves out from ${esc(m.name)}: ${listed(lost.mine)}`);
  if (back.theirs.length) out.push(`${esc(m.from)} took this out, and it's still here: ${listed(back.theirs)}`);
  if (back.mine.length) out.push(`${esc(m.name)} took this out, and it's still here: ${listed(back.mine)}`);
  if (fresh.length) out.push(`Neither side had this: ${listed(fresh)}`);
  if (c.doubt === "alike") out.push("The two sides look alike here, so keeping both may say the same thing twice.");
  return out.map((t) => `<div class="mg-fact">${t}</div>`).join("");
}

function picks(m, c, f) {
  const by = c.by || m.name;
  const all = [["theirs", m.from], ["mine", m.name], ["swap", `${m.from}, then ${m.name}`], ["both", `${m.name}, then ${m.from}`], ...(c.fit ? [["fit", "Fitted together"]] : []), ...(c.made !== undefined ? [["made", `${by}'s fix`]] : [])].filter(([k]) => (c.mine && c.theirs && !c.fit) || !["both", "swap"].includes(k));
  const yes = c.doubt ? `<button class="btn small blue" data-act="mg-pick" data-file="${esc(f.path)}" data-n="${c.n}" data-pick="${c.pick}">Looks Right</button>` : "";
  return `<div class="mg-picks" role="group" aria-label="What to keep">${yes}${all.map(([k, t]) => `<button class="btn small ${c.pick === k ? (c.doubt ? "maybe" : "on") : ""}" aria-pressed="${c.pick === k}" data-act="mg-pick" data-file="${esc(f.path)}" data-n="${c.n}" data-pick="${k}">${esc(t)}</button>`).join("")}<button class="btn small ${c.pick === "own" ? "on" : ""}" aria-pressed="${c.pick === "own"}" data-act="mg-edit" data-file="${esc(f.path)}" data-n="${c.n}">Edit…</button></div>`;
}

function clashHtml(m, f, c) {
  const at = `${f.path}, line ${c.line}`;
  const win = fromWin(c);
  return `<section class="mg-clash ${c.now === null || c.doubt ? "open" : ""}" aria-label="${esc(at)}">
    <div class="top"><span class="muted">Line ${c.line}</span>${pillOf(m, c)}</div>
    <div class="mg-sides"><div><h4 aria-level="4">${esc(m.from)}</h4>${sideHtml(c.sides.theirs, c.theirs, win)}</div><div><h4 aria-level="4">${esc(m.name)}</h4>${sideHtml(c.sides.mine, c.mine, win)}</div></div>
    ${c.now === null ? "" : `<h4 aria-level="4">After the merge</h4>${code([...c.before.map((t) => ({ t: " ", text: t, dim: true })), ...plain(c.now), ...c.after.map((t) => ({ t: " ", text: t, dim: true }))], win)}`}
    ${c.why && !c.yours ? `<div class="mg-why"><b>${esc(c.by || m.name)}</b> ${esc(c.why)}</div>` : ""}
    ${c.now === null ? "" : factsHtml(m, c)}
    ${m.status === "open" ? picks(m, c, f) : ""}
  </section>`;
}

const asks = {
  gone: (m, f) => `${f.mine ? esc(m.from) : esc(m.name)} deleted this file, and ${f.mine ? esc(m.name) : esc(m.from)} changed it.`,
  binary: () => "Both changed this file, and it isn't text, so one of them has to go.",
  made: () => "Both changed this file, and a tool writes it. Pick one, then run that tool again, like npm install.",
  link: () => "Both changed this link.",
  module: () => "Both moved this submodule to another commit.",
  name: () => "Both renamed this file.",
  place: (m, f) => `${f.by === "mine" ? esc(m.name) : esc(m.from)} added this file, and ${f.by === "mine" ? esc(m.from) : esc(m.name)} moved the folder it was in.`,
};

function hardHtml(m, f) {
  const names = { mine: m.name, theirs: m.from };
  const label = (side) => {
    if (f.kind === "gone") return f[side] ? `Keep ${names[side]}'s` : "Delete it";
    if (f.kind === "name" || f.kind === "place") return f.to[side];
    return `Keep ${names[side]}'s${f[side]?.commit ? ` (${f[side].commit})` : f[side]?.size !== undefined ? ` (${size(f[side].size)})` : ""}`;
  };
  const both = ["theirs", "mine"];
  const pill = f.pick ? `<span class="pill">You: ${esc(label(f.pick).replace(/ \(.*\)$/, ""))}</span>` : `<span class="pill waiting"><span class="dot waiting"></span>You pick</span>`;
  return `<section class="mg-clash ${f.pick ? "" : "open"}" aria-label="${esc(f.path)}"><div class="top"><span>${asks[f.kind](m, f)}</span>${pill}</div>
    ${both.some((s) => f[s]?.image) ? `<div class="mg-sides">${both.map((s) => `<div><h4 aria-level="4">${esc(names[s])}</h4>${f[s]?.image ? `<img alt="${esc(`${names[s]}'s ${f.path}`)}" src="${f[s].image}">` : ""}</div>`).join("")}</div>` : ""}
    ${m.status === "open" ? `<div class="mg-picks" role="group" aria-label="What to keep">${both.map((s) => `<button class="btn small ${f.pick === s ? "on" : ""}" aria-pressed="${f.pick === s}" data-act="mg-pick" data-file="${esc(f.path)}" data-pick="${s}">${esc(label(s))}</button>`).join("")}</div>` : ""}
  </section>`;
}

const leaveOut = (m, f) => (m.status === "open" ? `<button class="btn small" data-act="mg-leave" data-file="${esc(f.path)}" data-off="${f.off ? "" : 1}">${f.off ? "Put Back" : "Leave Out"}</button>` : "");

function fileHtml(m, f) {
  return `<h3 aria-level="2" class="mono">${odd(f.path)}</h3>
    ${f.kind === "text" ? f.clashes.map((c) => clashHtml(m, f, c)).join("") : hardHtml(m, f)}
    ${f.slip ? `<div class="warn mg-slip">${esc(f.slip)}</div>` : ""}
    ${f.outside ? `<section class="mg-clash"><div class="top"><span>${esc(m.name)} also changed other lines here</span>${f.off ? `<span class="tag">Left out</span>` : ""}${leaveOut(m, f)}</div>${linesHtml(`mg/${m.id}/${f.path}`, { lines: f.outside })}</section>` : ""}`;
}

const extraHtml = (m, x) => `<section class="mg-clash"><div class="top"><span class="cf ${x.how}">${sign(x.how)}<span class="mono">${odd(x.path)}</span></span>${x.off ? `<span class="tag">Left out</span>` : ""}${leaveOut(m, x)}</div>${linesHtml(`mg/${m.id}/${x.path}`, { note: x.note || (x.lines ? "" : "This file is too big to compare line by line."), lines: x.lines })}</section>`;

// page
export function mergePage(id) {
  const m = mergeById(id);
  if (!m) return `<div class="page"><div class="empty"><h2>That merge is gone</h2></div></div>`;
  return `<div class="page wide mg">
    <div class="head sticky"><div>${up(`agent/${m.agentId}`, m.name)}<h1>${esc(m.from)} and ${esc(m.name)}</h1><div class="sub" id="mg-line">${line(m)}</div></div><div class="tools" id="mg-tools">${tools(m)}</div></div>
    <div id="mg-busy">${mergeOn(m) ? `<div class="meter busy"><span style="width:30%"></span></div>` : ""}</div>
    <div id="mg-note">${note(m)}</div>
    <div class="lane-test" id="mg-test">${testHtml(m)}</div>
    <div class="lane-feed" id="mg-feed" tabindex="0" role="group" ${aria(`${m.name}'s steps`)}></div>
    <div id="mg-files">${isOpen(m) ? `<div class="muted">Loading…</div>` : ""}</div>
  </div>`;
}

function put(el, html) {
  if (!el || el.was === html) return;
  el.innerHTML = el.was = html;
}

const waitHtml = (text) => `<div class="mg-wait"><span class="muted">${esc(text)}</span><button class="btn small" data-act="mg-load">Try Again</button></div>`;

export async function loadMerge(id = idNow()) {
  const m = mergeById(id);
  const box = document.getElementById("mg-files");
  if (!m || !box) return;
  const say = (text) => box.isConnected && box.querySelector(":scope > .muted, :scope > .mg-wait") && (box.innerHTML = waitHtml(text));
  const slow = setTimeout(() => say(`Still reading both sides of ${m.names?.length ? many(m.names.length, "file") : "the merge"}…`), 3000);
  try {
    await fill(id, m);
  } catch (err) {
    say(err.name === "TimeoutError" ? "This is taking too long." : err.message);
  } finally {
    clearTimeout(slow);
  }
}

async function fill(id, m) {
  const wait = { wait: 30000 };
  const [s, { events }] = await Promise.all([api("GET", `/api/merges/${id}`, null, wait), isOpen(m) ? api("GET", `/api/merges/${id}/events`, null, wait) : { events: [] }]);
  if (app.view !== `merge/${id}` || (app.merge?.merge.id === id && app.merge.merge.rev > s.merge.rev)) return;
  app.merge = s;
  const box = document.getElementById("mg-files");
  const cards = [...s.files.map((f) => [f.path, "", fileHtml(s.merge, f)]), ...(s.extra.length ? [["", "mg-more", `<h3 aria-level="2">${esc(agentById(s.merge.as)?.name || s.merge.name)} also changed</h3>${s.extra.map((x) => extraHtml(s.merge, x)).join("")}`]] : [])];
  if (box.querySelector(":scope > .muted, :scope > .mg-wait") || [...box.children].some((el, i) => el.dataset.file !== cards[i]?.[0]) || box.children.length !== cards.length) {
    box.innerHTML = cards.map(([k, c]) => `<div class="mg-file ${c}" data-file="${esc(k)}"></div>`).join("");
  }
  const { activeElement: on } = document;
  const back = box.contains(on) && [on.closest(".mg-file").dataset.file, on.dataset.act, on.dataset.n, on.dataset.pick];
  cards.forEach(([, , html], i) => put(box.children[i], html));
  if (back && !box.contains(document.activeElement)) [...box.querySelectorAll(`[data-act="${back[1]}"]`)].find((el) => el.closest(".mg-file").dataset.file === back[0] && el.dataset.n === back[2] && el.dataset.pick === back[3])?.focus({ preventScroll: true });
  const feed = document.getElementById("mg-feed");
  put(feed, events.filter((e) => steps.includes(e.type)).map((e) => eventHtml(e, s.merge.name)).join(""));
  feed.scrollTop = feed.scrollHeight;
}

export function paintMerge(m) {
  if (app.view !== `merge/${m.id}`) return;
  if (!document.getElementById("mg-line")) return render();
  const was = document.activeElement?.closest?.("#mg-tools, #mg-note") && document.activeElement.dataset.act;
  put(document.getElementById("mg-line"), line(m));
  put(document.getElementById("mg-tools"), tools(m));
  put(document.getElementById("mg-busy"), mergeOn(m) ? `<div class="meter busy"><span style="width:30%"></span></div>` : "");
  put(document.getElementById("mg-note"), note(m));
  if (!document.activeElement?.closest?.("#mg-test form")) put(document.getElementById("mg-test"), testHtml(m));
  if (was && document.activeElement === document.body) $(`[data-act="${was}"]`, main)?.focus();
  drawSoon("merge", () => app.view === `merge/${m.id}` && loadMerge().catch(() => {}));
}

export function mergeLive(p) {
  const id = p.event?.agentId;
  if (p.op === "event" && id && id === mergeById(idNow())?.lane) drawSoon("merge", () => app.view.startsWith("merge/") && loadMerge().catch(() => {}));
}

export function editSheet(file, n) {
  const f = app.merge.files.find((f) => f.path === file);
  const c = f.clashes.find((c) => c.n === n);
  const text = c.now ?? (c.mine + c.theirs);
  openSheet(`<h2>Edit</h2><p class="mono">${odd(file)}, line ${c.line}</p>
  <form data-form="mg-own" data-file="${esc(file)}" data-n="${n}"><textarea name="text" class="mono" rows="${Math.min(20, Math.max(4, text.split("\n").length + 1))}" spellcheck="false" aria-label="The lines after the merge">${esc(text)}</textarea>
    <div class="hint">These lines take the place of both sides.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Use This</button></div></form>`);
}
