import { esc, odd, isOdd, sign } from "./asks.js";

const PIECE = 300;
const INK = 1000;
const ROW = 18;
const AROUND = 8;
const views = new Map();
const notes = new Map();
const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
let on = {};

// view
const SPLIT = 760;
export const splits = () => localStorage.getItem("mun-diff") === "split";
export const canSplit = (width) => width >= SPLIT;

export function setSplit(want) {
  want ? localStorage.setItem("mun-diff", "split") : localStorage.removeItem("mun-diff");
  const all = [...document.querySelectorAll("mun-lines")].filter((el) => el.close).map((el) => [el, el.clientWidth]);
  for (const [el, wide] of all) el.fit(wide);
}

const eye = new IntersectionObserver((all) => {
  for (const { target, isIntersecting } of all) {
    target.close = isIntersecting;
    target.fit();
  }
}, { rootMargin: "400px" });
const width = new ResizeObserver((all) => all.forEach(({ target }) => target.fit()));

export const viewHtml = () => `<div class="seg rv-view" role="group" aria-label="View">${[["", "One Column"], ["split", "Side by Side"]].map(([v, text]) => `<button type="button" data-act="diff-view" data-v="${v}" class="${splits() === !!v ? "on" : ""}" aria-pressed="${splits() === !!v}">${text}</button>`).join("")}</div>`;

export const setup = (tools) => (on = tools);
export const drop = (k) => views.get(k)?.write || views.delete(k);
export const writing = (k) => !!views.get(k)?.write?.text.trim();

// data
const asked = new Map();

function load(id) {
  const was = notes.get(id);
  // a list asked for before you saved a comment came in after it, and hid it
  const got = ({ comments }) => (notes.has(id) && notes.get(id) !== was ? stale(id) : hear({ agentId: id, comments }));
  if (!asked.has(id)) asked.set(id, on.api("GET", `/api/agents/${id}/comments`).then(got).finally(() => asked.delete(id)));
  return asked.get(id);
}

export function hear(p) {
  notes.set(p.agentId, p.comments);
  for (const el of document.querySelectorAll("mun-lines, mun-notes")) if (el.agent === p.agentId) el.refresh();
}

let soon = 0;
export function stale(id) {
  if (!notes.has(id)) return;
  clearTimeout(soon);
  soon = setTimeout(() => load(id).catch(() => {}), 300);
}

export function forget() {
  notes.clear();
  for (const el of document.querySelectorAll("mun-notes")) el.start();
}

const listOf = (id) => notes.get(id) || [];

// cards
const words = { draft: "Not sent", sent: "Sent", fixed: "Fixed", kept: "Not changed", quiet: "No answer" };

function stateOf(c) {
  if (!c.sent) return "draft";
  if (c.ok === undefined) return c.end ? "quiet" : "sent";
  return c.ok ? "fixed" : "kept";
}

function hint(c, name) {
  if (!c.sent) return { moved: `Now ${c.to}.`, changed: "This code changed after you wrote this.", gone: "This file is gone now." }[c.now.state] || "";
  if (!c.ok || c.now.state === "changed") return "";
  if (c.undid) return "You undid a change in this file after this.";
  return c.fix ? "The code you picked is the same as before." : `${name} says it's fixed, but nothing changed in this file.`;
}

export function noteHtml({ id = "", who = "", where = "", code = "", text, state, say = "", by = "", warn = "", tools = "" }) {
  return `<section class="note ${state}" data-note="${id}" role="group" tabindex="-1" aria-label="${esc(`Comment${where ? ` on ${where}` : ""}`)}">
    <div class="note-top">${where ? `<button type="button" class="link" data-note-act="go">${odd(where)}</button>` : `<b>${esc(who)}</b>`}<span class="note-state">${words[state]}</span></div>
    ${code ? `<div class="note-code mono">${odd(code)}</div>` : ""}
    <div class="note-text">${esc(text)}</div>
    ${say ? `<div class="note-say"><b>${esc(by)}</b> ${esc(say)}</div>` : ""}
    ${warn ? `<div class="note-warn">${esc(warn)}</div>` : ""}
    ${tools ? `<div class="note-acts">${tools}</div>` : ""}
  </section>`;
}

const tool = (act, text, c) => `<button type="button" class="link" data-note-act="${act}" aria-label="${esc(`${text}: ${c.text.slice(0, 60)}`)}">${text}</button>`;

function card(c, full) {
  const name = on.name(c.agentId);
  const state = stateOf(c);
  const tools = state === "draft" ? tool("edit", "Edit", c) + tool("drop", "Remove", c) : `${c.fix ? tool("fix", "See Change", c) : ""}${state === "sent" ? "" : tool("again", "Ask Again", c) + tool("drop", "Done", c)}`;
  const place = full ? { where: `${on.short(c.show)}, ${c.line}`, code: c.code } : { who: "You" };
  return noteHtml({ id: c.id, ...place, text: c.text, state, say: c.say, by: name, warn: hint(c, name), tools });
}

function editor(text, label, go, more) {
  return `<section class="note write" ${more}><textarea rows="2" maxlength="4000" placeholder="What should change here?" aria-label="${esc(label)}">${esc(text)}</textarea><div class="note-acts"><button type="button" class="btn small" data-note-act="cancel">Cancel</button><button type="button" class="btn small blue" data-note-act="save" ${text.trim() ? "" : "disabled"}>${go}</button></div></section>`;
}

const grow = (box) => {
  box.style.height = "";
  box.style.height = `${box.scrollHeight + 2}px`;
};

const edits = new Map();
const spots = new Map();

class Notes extends HTMLElement {
  constructor() {
    super();
    this.addEventListener("click", (ev) => this.click(ev));
    this.addEventListener("input", (ev) => this.typing(ev));
    this.addEventListener("keydown", (ev) => this.keys(ev));
    this.addEventListener("focusin", (ev) => (this.inside = ev.target));
    this.addEventListener("focusout", () => document.hasFocus() && queueMicrotask(() => this.isConnected && !this.contains(document.activeElement) && (this.inside = null)));
  }

  get where() {
    return `${this.localName} ${this.dataset.k || this.dataset.agent}`;
  }

  disconnectedCallback() {
    this.here = false;
    if (!this.inside) return;
    spots.set(this.where, { ...this.spotOf(this.inside), at: Date.now() });
    [...document.querySelectorAll(this.localName)].find((x) => x.here && x.where === this.where)?.comeBack();
  }

  spotOf(el) {
    const box = el.closest(".note");
    return { note: box && (box.dataset.note || box.dataset.edit || ""), row: el.dataset.i, act: el.dataset.noteAct, typed: el.matches("textarea") && [el.selectionStart, el.selectionEnd] };
  }

  giveBack({ note, row, act, typed }) {
    const box = note === null ? null : this.querySelector(note ? `[data-note="${note}"], [data-edit="${note}"]` : ".write:not([data-edit])");
    const el = row !== undefined ? this.querySelector(`.ln[data-i="${row}"]`) : (typed && box?.querySelector("textarea")) || (act && (box || this).querySelector(`[data-note-act="${act}"]`)) || box;
    el?.focus({ preventScroll: true });
    this.inside = el;
    if (typed && el?.matches("textarea")) el.setSelectionRange(...typed);
  }

  comeBack() {
    this.here = true;
    const was = spots.get(this.where);
    spots.delete(this.where);
    if (was && Date.now() - was.at < 1000 && document.activeElement === document.body) this.giveBack(was);
  }

  typing({ target }) {
    const box = target.closest(".note.write");
    if (!box) return;
    box.querySelector('[data-note-act="save"]').disabled = !target.value.trim();
    grow(target);
    this.kept(box, target.value);
  }

  kept(box, text) {
    edits.set(this.of(box.dataset.edit), text);
  }

  of(id) {
    return `${this.localName} ${id}`;
  }

  keys(ev) {
    const box = ev.target.closest(".note.write");
    if (!box) return;
    if (ev.key === "Escape") {
      ev.stopPropagation();
      box.querySelector('[data-note-act="cancel"]').click();
    }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
      ev.preventDefault();
      box.querySelector('[data-note-act="save"]').click();
    }
  }

  async click(ev) {
    const el = ev.target.closest("[data-note-act]");
    const row = !ev.detail && ev.target.closest(".ln[data-i]");
    if (row && this.v.path) return this.open({ from: Number(row.dataset.i), to: Number(row.dataset.i) });
    if (!el) return;
    ev.stopPropagation();
    const box = el.closest(".note");
    const id = box?.dataset.note || box?.dataset.edit;
    const act = el.dataset.noteAct + (el.dataset.cut || "");
    try {
      el.disabled = true;
      await this.act(act, id, box, el);
    } catch (err) {
      on.toast(err.message);
    } finally {
      el.disabled = false;
    }
  }

  async act(act, id, box) {
    const url = `/api/agents/${this.agent}/comments`;
    const c = listOf(this.agent).find((c) => c.id === id);
    if (act === "edit") return this.edit(id, c.text);
    if (act === "cancel") return this.done(id);
    if (act === "save") {
      await on.api("PATCH", `${url}/${id}`, { text: box.querySelector("textarea").value });
      return this.done(id);
    }
    if (act === "again") {
      await on.api("PATCH", `${url}/${id}`, { again: true });
      return this.edit(id, c.text);
    }
    if (act === "drop") {
      await on.api("DELETE", `${url}/${id}`);
      return this.after();
    }
    if (act === "go") return on.go(this, c);
    if (act === "fix") return on.go(this, { ...c, was: c.key, key: `change/${c.fix.id}/${c.fix.n}`, at: -1 });
    if (act === "send") {
      const { sent } = await on.api("POST", `${url}/send`);
      on.toast(`Sent ${many(sent, "comment")} to ${on.name(this.agent)}`);
      on.sent(this);
    }
  }

  edit(id, text) {
    edits.set(this.of(id), text);
    this.refresh();
    const box = this.querySelector(`[data-edit="${id}"] textarea`);
    box.focus();
    box.setSelectionRange(text.length, text.length);
  }

  done(id) {
    edits.delete(this.of(id));
    this.refresh();
    this.querySelector(`[data-note="${id}"]`)?.focus();
  }

  cardOf(c, full) {
    const text = edits.get(this.of(c.id));
    return text !== undefined ? editor(text, "Comment", "Save", `data-edit="${c.id}"`) : card({ ...c, agentId: this.agent }, full);
  }

  swap(draw) {
    const on = this.contains(document.activeElement) ? document.activeElement : null;
    const was = on && this.spotOf(on);
    draw();
    for (const box of this.querySelectorAll(".note textarea")) grow(box);
    if (was && !on.isConnected) this.giveBack(was);
  }
}

// list
class NoteList extends Notes {
  get agent() {
    return this.dataset.agent;
  }

  connectedCallback() {
    this.start();
    this.comeBack();
  }

  start() {
    if (notes.has(this.agent)) this.refresh();
    else load(this.agent).catch(() => {});
  }

  after() {
    (this.querySelector(".note") || this.querySelector("button"))?.focus();
  }

  refresh() {
    const all = listOf(this.agent);
    const mine = all.filter((c) => !c.sent);
    const name = on.name(this.agent);
    if (this.dataset.short !== undefined) {
      const open = all.filter((c) => c.sent && c.ok !== undefined);
      const text = mine.length ? `${many(mine.length, "comment")} not sent yet` : open.length ? `${name} answered ${many(open.length, "comment")}` : "";
      this.innerHTML = text ? `<a class="link" href="#/agent/${this.agent}/changes">${esc(text)}</a>` : "";
      return;
    }
    const order = ["draft", "kept", "quiet", "fixed", "sent"];
    const sorted = all.toSorted((a, b) => order.indexOf(stateOf(a)) - order.indexOf(stateOf(b)));
    const send = mine.length ? `<button type="button" class="btn small blue" data-note-act="send">Send ${mine.length > 1 ? `${mine.length} Comments` : "Comment"} to ${esc(name)}</button>` : "";
    if (this.dataset.bar !== undefined) return void (this.innerHTML = mine.length ? `<span>${many(mine.length, "comment")} not sent</span>${send}` : "");
    this.swap(() => {
      this.innerHTML = all.length ? `<div class="notes-head"><h3 aria-level="2">${many(all.length, "comment")}</h3>${this.dataset.tip === undefined ? send : ""}</div>${sorted.map((c) => this.cardOf(c, true)).join("")}` : this.dataset.tip !== undefined ? `<div class="muted">Click a line to comment on it. To pick more than one, drag down the line numbers. Arrow keys, Shift and Enter work too.</div>` : "";
    });
  }
}

// diff
const bare = (l) => l.text.replace(/\r$/, "").replace(l.a === 1 || l.b === 1 ? /^\ufeff/ : "", "");

function oddHtml(n) {
  return n ? `<div class="diff-odd">${many(n, "line")} here ${n === 1 ? "has" : "have"} hidden characters. They show up as codes like <span class="odd">U+202E</span></div>` : "";
}

const joins = /[\u200c\u200d\ufe00-\ufe0f]/;

function inkHtml(text, ink) {
  if (!ink || joins.test(text)) return odd(text);
  let out = "";
  let at = 0;
  for (let k = 0; k < ink.length; k += 3) {
    out += `${odd(text.slice(at, ink[k]))}<span class="t-${ink[k + 2]}">${odd(text.slice(ink[k], ink[k + 1]))}</span>`;
    at = ink[k + 1];
  }
  return out + odd(text.slice(at));
}

export async function inkIn(el, text, paint) {
  const all = text.split("\n");
  const inks = [];
  for (let at = 0; paint && at < all.length; at += INK) {
    const { rows } = await on.api("GET", `/api/paint/${paint}/${at}/${at + INK}`).catch(() => ({}));
    if (!rows) return;
    inks.push(...rows);
  }
  if (el.isConnected && inks.length) el.innerHTML = all.map((l, i) => inkHtml(l, inks[i])).join("\n");
}

const kinds = { "+": "add", "-": "del" };

function lineHtml(l, i, v, no, twin) {
  const pick = v.path && !twin ? `role="button" tabindex="${i === v.cur ? 0 : -1}"` : "";
  return `<div class="ln ${kinds[l.t] || ""} ${v.fine?.has(i) ? "fine" : ""} ${l.you ? "you" : ""}" ${twin ? `data-twin="${i}" aria-hidden="true"` : `data-i="${i}"`} ${pick}>${no.map((n) => `<span class="no">${n ?? ""}</span>`).join("")}${sign(l.t)}<span class="txt">${inkHtml(bare(l), v.ink[i])}</span></div>`;
}

function partHtml(v, p) {
  let end = p.at;
  while (kinds[v.lines[end + 1]?.t]) end++;
  const nums = v.lines.slice(p.at, end + 1).map((l) => l.b ?? l.a);
  // Math.min(...nums) throws on a part with 130,000 lines
  const [from, to] = nums.reduce(([a, b], n) => [Math.min(a, n), Math.max(b, n)], [nums[0], nums[0]]);
  const where = from === to ? `line ${from}` : `lines ${from} to ${to}`;
  const yours = v.lines.slice(p.at, end + 1).filter((l) => l.t === "+").map((l) => !!l.you);
  const you = yours.includes(true) ? `<span class="you">${yours.includes(false) ? "Partly your edit" : "Your edit"}</span>` : "";
  return `<div class="cut-bar ${p.ok ? "ok" : ""}">${you}<button type="button" class="link" data-note-act="accept" data-part="${p.key}" aria-pressed="${!!p.ok}" aria-label="${p.ok ? "Accepted" : "Accept"} ${where}">${p.ok ? `<span aria-hidden="true">✓ </span>Accepted` : "Accept"}</button><button type="button" class="link" data-note-act="undo" data-part="${p.key}" aria-label="Undo ${where}">Undo</button></div>`;
}

function topHtml(v, i) {
  const p = v.parts?.find((p) => p.at === i);
  if (p) return partHtml(v, p);
  return v.cuts?.includes(i) ? `<div class="cut-bar">${v.cut.includes(i) ? `<span class="muted">Undone</span>` : `<button type="button" class="link" data-note-act="cut" data-cut="${i}">Undo This Part</button>`}</div>` : "";
}

function unitHtml(unit, v) {
  const first = v.lines[unit[0] < 0 ? unit[1] : unit[0]];
  if (first.t === "gap") return `<div class="gap">⋯${v.near ? ` <button type="button" class="link" data-note-act="more">Show More Lines</button>` : ""}</div>`;
  const top = topHtml(v, unit[0]) || (unit.length > 1 && unit[1] !== unit[0] ? topHtml(v, unit[1]) : "");
  if (unit.length < 2) return `${top}${lineHtml(first, unit[0], v, [first.a, first.b])}`;
  const [a, b] = unit;
  const none = `<div class="ln none"></div>`;
  return `${top}<div class="pair">${a < 0 ? none : lineHtml(v.lines[a], a, v, [v.lines[a].a], a === b)}${b < 0 ? none : lineHtml(v.lines[b], b, v, [v.lines[b].b])}</div>`;
}

function unitsOf(lines, two) {
  if (!two) return lines.map((_, i) => [i]);
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const from = i;
    while (lines[i]?.t === "-") i++;
    const mid = i;
    while (lines[i]?.t === "+") i++;
    if (i === from) out.push([i, i++]);
    for (let k = 0; k < Math.max(mid - from, i - mid) && kinds[lines[from].t]; k++) out.push([from + k < mid ? from + k : -1, mid + k < i ? mid + k : -1]);
  }
  return out;
}

function fineOf(v) {
  const all = new Set();
  for (const p of v.parts || []) for (let i = p.at; p.ok && kinds[v.lines[i]?.t]; i++) all.add(i);
  return all;
}

export function renew(k, n) {
  if (views.has(k)) views.get(k).n = n;
}

export function linesHtml(k, out, near = 0) {
  if (out.note) return `<div class="diff muted">${esc(out.note)}</div>`;
  if (!out.lines.length) return `<div class="diff muted">No line changed.</div>`;
  const old = views.get(k);
  const same = old && old.lines.length === out.lines.length && old.lines.every((l, i) => l.t === out.lines[i].t && l.text === out.lines[i].text);
  const v = { cur: out.lines.findIndex((l) => l.t !== "gap"), top: 0, left: 0, ink: [], ...(same && old), cuts: null, parts: null, ...out, near, units: null, drawn: false };
  v.fine = fineOf(v);
  if (old?.write && !same) {
    const last = old.lines[old.write.to];
    const hits = out.lines.map((l, i) => (l.text === last.text && l.t === last.t ? i : -1)).filter((i) => i >= 0);
    const to = hits.sort((a, b) => Math.abs(a - old.write.to) - Math.abs(b - old.write.to))[0];
    v.write = { ...old.write, from: to ?? v.cur, to: to ?? v.cur };
  }
  v.odd = v.lines.filter((l) => l.t !== "gap" && isOdd(bare(l))).length;
  views.set(k, v);
  return `<mun-lines class="diff mono" data-k="${esc(k)}" role="group" aria-label="Changed lines${out.path ? ` in ${esc(out.path.split(/[\\/]/).pop())}` : ""}"></mun-lines>`;
}

function openHtml(v) {
  const name = on.editor();
  if (!name || !v.path || v.n || !v.lines.some((l) => l.b)) return "";
  return `<div class="diff-open"><button type="button" class="link" data-note-act="open">Open in ${esc(name)}</button></div>`;
}

class Lines extends Notes {
  constructor() {
    super();
    this.addEventListener("pointerdown", (ev) => this.down(ev));
    this.addEventListener("pointerover", (ev) => this.over(ev));
    this.addEventListener("scroll", () => this.rolled());
  }

  get v() {
    return views.get(this.dataset.k) || {};
  }

  get agent() {
    return this.v.agentId;
  }

  connectedCallback() {
    const { v } = this;
    this.draw();
    if (v.path && !notes.has(v.agentId)) load(v.agentId).catch(() => {});
    this.comeBack();
    eye.observe(this);
    width.observe(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.eye?.disconnect();
    eye.unobserve(this);
    width.unobserve(this);
  }

  fit(wide = this.clientWidth) {
    const { v } = this;
    // cqw counts the scrollbar in, and Undo was under it
    if (wide) this.style.setProperty("--wide", `${wide}px`);
    if (!this.close || !v.units || !wide || v.two === (splits() && canSplit(wide))) return;
    this.swap(() => this.draw(wide));
  }

  draw(wide = this.clientWidth) {
    const { v } = this;
    const two = splits() && canSplit(wide || SPLIT);
    if (!v.units || v.two !== two) {
      v.two = two;
      v.units = unitsOf(v.lines, two);
      v.at = [];
      v.units.forEach((u, k) => u.forEach((i) => i >= 0 && (v.at[i] = k)));
      if (v.drawn) v.top = 0;
      v.drawn = true;
    }
    this.classList.toggle("two", two);
    const count = Math.ceil(v.units.length / PIECE);
    this.innerHTML = openHtml(v) + oddHtml(v.odd) + Array.from({ length: count }, (_, k) => `<div class="piece" data-p="${k}" style="height:${Math.min(PIECE, v.units.length - k * PIECE) * ROW}px"></div>`).join("");
    this.fill(0);
    if (v.went) this.fill(Math.floor(v.at[v.cur] / PIECE));
    this.eye?.disconnect();
    if (count > 1) {
      this.eye = new IntersectionObserver((all) => all.forEach((x) => x.isIntersecting && this.fill(Number(x.target.dataset.p))), { root: this, rootMargin: "700px 0px" });
      for (const el of this.querySelectorAll(".piece[style]")) this.eye.observe(el);
    }
    if (v.top) this.scrollTop = v.top;
    if (v.left) this.scrollLeft = v.left;
  }

  fill(k) {
    const { v } = this;
    const el = this.querySelector(`.piece[data-p="${k}"][style]`);
    if (!el) return;
    el.removeAttribute("style");
    this.eye?.unobserve(el);
    const units = v.units.slice(k * PIECE, (k + 1) * PIECE);
    el.innerHTML = units.map((u) => unitHtml(u, v)).join("");
    this.mark();
    this.refresh();
    this.color(el, units);
  }

  async color(el, units) {
    const { v } = this;
    const all = units.flat().filter((i) => i >= 0 && v.ink[i] === undefined);
    if (!v.paint || !all.length) return;
    const low = Math.min(...all);
    const high = Math.max(...all) + 1;
    for (let at = low; at < high; at += INK) {
      const { rows } = await on.api("GET", `/api/paint/${v.paint}/${at}/${Math.min(high, at + INK)}`).catch(() => ({}));
      if (!rows) return;
      rows.forEach((ink, k) => (v.ink[at + k] = ink));
    }
    if (el.isConnected) for (const row of el.querySelectorAll(".ln:not(.none)")) {
      const i = row.dataset.i ?? row.dataset.twin;
      if (v.ink[i]?.length) row.lastElementChild.innerHTML = inkHtml(bare(v.lines[i]), v.ink[i]);
    }
  }

  under(i) {
    const el = this.row(i);
    return el?.closest(".pair") || el;
  }

  accepted(key, ok) {
    const { v } = this;
    v.parts.find((p) => p.key === key).ok = ok;
    v.fine = fineOf(v);
    this.draw();
    const next = ok && v.parts.find((p) => !p.ok && p.at > v.parts.find((x) => x.key === key).at);
    (next && this.bar(next.key)) || this.bar(key);
  }

  bar(key) {
    const el = this.querySelector(`[data-note-act="accept"][data-part="${key}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
    return el;
  }

  row(i) {
    return this.querySelector(`.ln[data-i="${i}"]`);
  }

  rolled() {
    if (!this.isConnected) return;
    this.v.top = this.scrollTop;
    this.v.left = this.scrollLeft;
  }

  // pick
  mark() {
    const { v } = this;
    for (const el of this.querySelectorAll(".ln.on")) el.classList.remove("on"), el.removeAttribute("aria-pressed");
    const p = v.write || v.pick;
    if (!p) return;
    for (let i = p.from; i <= p.to; i++) {
      const el = this.row(i);
      el?.classList.add("on");
      el?.setAttribute("aria-pressed", true);
    }
  }

  lineNow() {
    const { lines, cur, went } = this.v;
    const from = went ? cur : Math.max(0, lines.findIndex((l) => ["+", "-"].includes(l.t)));
    return lines.slice(from).find((l) => l.b)?.b || lines.findLast((l) => l.b).b;
  }

  range(a, b) {
    const { lines } = this.v;
    const step = b < a ? -1 : 1;
    let end = a;
    while (end !== b && lines[end + step] && lines[end + step].t !== "gap") end += step;
    return { from: Math.min(a, end), to: Math.max(a, end) };
  }

  down(ev) {
    const { v } = this;
    const el = ev.target.closest(".ln");
    if (!el || !v.path || ev.button) return;
    const i = Number(el.dataset.i ?? el.dataset.twin);
    if (Number.isNaN(i)) return;
    const gutter = !ev.target.closest(".txt");
    if (ev.target.hasPointerCapture(ev.pointerId)) ev.target.releasePointerCapture(ev.pointerId);
    if (ev.shiftKey && v.write) {
      Object.assign(v.write, this.range(v.start, i));
      this.mark();
      return this.refresh();
    }
    if (writing(this.dataset.k)) return;
    if (ev.shiftKey && v.pick) v.pick = this.range(v.start, i);
    else {
      v.start = i;
      v.pick = gutter ? { from: i, to: i } : null;
      v.drag = gutter;
    }
    this.mark();
    const up = ({ type }) => {
      v.drag = false;
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      if (type === "pointercancel" || (!gutter && !getSelection().isCollapsed)) return;
      this.open(v.pick || { from: i, to: i });
    };
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }

  over(ev) {
    const { v } = this;
    const el = v.drag ? ev.target.closest(".ln") : null;
    const i = Number(el?.dataset.i ?? el?.dataset.twin);
    if (Number.isNaN(i)) return;
    v.pick = this.range(v.start, i);
    this.mark();
  }

  open(p) {
    const { v } = this;
    v.write = { ...p, text: v.kept?.from === p.from ? v.kept.text : "" };
    v.pick = null;
    v.start = p.from;
    this.at(p.to, false);
    this.mark();
    this.refresh();
    const box = this.querySelector(".write:not([data-edit])");
    box.querySelector("textarea").focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest" });
  }

  at(i, focus = true) {
    const { v } = this;
    this.fill(Math.floor(v.at[i] / PIECE));
    this.row(v.cur)?.setAttribute("tabindex", -1);
    v.cur = i;
    v.went = true;
    const el = this.row(i);
    el.tabIndex = 0;
    if (focus) el.focus();
  }

  keys(ev) {
    const { v } = this;
    const el = ev.target.closest(".ln");
    if (!el || !v.path) return super.keys(ev);
    const i = Number(el.dataset.i);
    const last = v.lines.length - 1;
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 20, PageUp: i - 20, Home: 0, End: last }[ev.key];
    if (go !== undefined && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      let to = Math.max(0, Math.min(last, go));
      const step = go < i ? -1 : 1;
      if (ev.shiftKey) {
        if (!v.pick) v.start = i;
        v.pick = this.range(v.start, to);
        to = to < v.start ? v.pick.from : v.pick.to;
      } else {
        while (v.lines[to]?.t === "gap") to += step;
        if (!v.lines[to]) to = step < 0 ? v.lines.findIndex((l) => l.t !== "gap") : v.lines.findLastIndex((l) => l.t !== "gap");
        v.pick = null;
      }
      this.at(to);
      this.mark();
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      if (!writing(this.dataset.k)) return this.open(v.pick || { from: i, to: i });
      this.querySelector(".write:not([data-edit]) textarea").focus();
    } else if (ev.key === "Escape" && v.pick) {
      ev.stopPropagation();
      v.pick = null;
      this.mark();
    }
  }

  // write
  kept(box, text) {
    if (box.dataset.edit) return super.kept(box, text);
    this.v.write.text = text;
  }

  async act(act, id, box, el) {
    const { v } = this;
    if (act === "open") return on.open(v.agentId, v.path, this.lineNow());
    if (act === "more") return on.more(this, el.closest(".gap"));
    if (act === "accept" || act === "undo") return on.part(this, el.dataset.part, act === "undo" ? "" : !v.parts.find((p) => p.key === el.dataset.part).ok);
    if (act.startsWith("cut")) return on.cut(v.agentId, v.of, Number(act.slice(3)));
    if (id || !["save", "cancel"].includes(act)) return super.act(act, id, box);
    const { from, to, text } = v.write;
    if (act === "cancel") v.kept = { from, text };
    else {
      const wall = (list) => list.findIndex((l) => l.t === "gap");
      const up = v.lines.slice(Math.max(0, from - AROUND), from).reverse();
      const down = v.lines.slice(to + 1, to + 1 + AROUND);
      const near = (list) => (wall(list) < 0 ? list : list.slice(0, wall(list)));
      const rows = [...near(up).reverse(), ...v.lines.slice(from, to + 1).map((l) => ({ ...l, on: true })), ...near(down)].map((l) => ({ ...l, text: l.text.slice(0, 2001) }));
      const c = await on.api("POST", `/api/agents/${v.agentId}/comments`, { path: v.path, key: v.key, at: to, rows, text });
      // the change can be drawn again while the comment is on its way
      const now = this.v;
      if (!now.seats.some((s) => s.id === c.id)) now.seats = [...now.seats, { id: c.id, at: now.write?.to ?? to }];
      now.kept = null;
    }
    const now = this.isConnected ? this : [...document.querySelectorAll("mun-lines")].find((x) => x.dataset.k === this.dataset.k);
    this.v.write = null;
    now?.mark();
    now?.refresh();
    now?.row(this.v.cur)?.focus({ preventScroll: true });
  }

  after() {
    this.row(this.v.cur)?.focus({ preventScroll: true });
  }

  refresh() {
    const { v } = this;
    if (!v.path) return;
    const all = listOf(v.agentId);
    this.swap(() => {
      for (const el of this.querySelectorAll(".note:not(.write), .note[data-edit]")) el.remove();
      for (const s of v.seats.toReversed()) {
        const c = all.find((c) => c.id === s.id);
        const spot = c && this.under(s.at);
        if (!spot) continue;
        spot.insertAdjacentHTML("afterend", this.cardOf(c));
        spot.nextElementSibling.classList.toggle("right", v.two && v.lines[s.at].t !== "-");
      }
      const box = this.querySelector(".write:not([data-edit])");
      const spot = v.write && this.under(v.write.to);
      if (!spot || (box && box.dataset.spot !== String(v.write.to))) box?.remove();
      if (!spot || box?.isConnected) return;
      const n = v.write.to - v.write.from + 1;
      spot.insertAdjacentHTML("afterend", editor(v.write.text, n > 1 ? `Comment on ${n} lines` : "Comment on this line", "Add Comment", `data-spot="${v.write.to}"`));
      spot.nextElementSibling.classList.toggle("right", v.two && v.lines[v.write.to].t !== "-");
    });
  }

  // the line under the button stays where it was
  grew(row, y) {
    const i = this.v.lines.findIndex((l) => l.a === row.a && l.b === row.b);
    this.at(i, false);
    const el = this.row(i);
    this.scrollTop += el.getBoundingClientRect().top - this.getBoundingClientRect().top - y;
    el.focus({ preventScroll: true });
  }

  show(id, at) {
    const i = this.v.seats?.find((s) => s.id === id)?.at ?? at;
    if (i === undefined || i < 0) return this.focus();
    this.at(i, false);
    const el = this.querySelector(`[data-note="${id}"]`) || this.row(i);
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center" });
  }
}

customElements.define("mun-notes", NoteList);
customElements.define("mun-lines", Lines);

// sent
export function marksHtml(marks) {
  return `<div class="bubble marks"><b>${many(marks.length, "comment")}</b>${marks.map((m) => `<div class="mark"><div class="mono">${odd(m.show)}, ${esc(m.line)}</div><div>${esc(m.text)}</div></div>`).join("")}</div>`;
}
