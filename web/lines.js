import { esc, odd, isOdd, sign } from "./asks.js";

const PIECE = 300;
const AROUND = 8;
const views = new Map();
const notes = new Map();
const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
let on = {};

export const setup = (tools) => (on = tools);
export const drop = (k) => views.get(k)?.write || views.delete(k);
export const writing = (k) => !!views.get(k)?.write?.text.trim();

// data
const asked = new Map();

function load(id) {
  if (!asked.has(id)) asked.set(id, on.api("GET", `/api/agents/${id}/comments`).then(({ comments }) => hear({ agentId: id, comments })).finally(() => asked.delete(id)));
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
    if (this.inside) spots.set(this.where, { ...this.spotOf(this.inside), at: Date.now() });
  }

  spotOf(el) {
    const box = el.closest(".note");
    return { note: box && (box.dataset.note || box.dataset.edit || ""), row: el.dataset.i, act: el.dataset.noteAct, typed: el.matches("textarea") && [el.selectionStart, el.selectionEnd] };
  }

  giveBack({ note, row, act, typed }) {
    const box = note === null ? null : this.querySelector(note ? `[data-note="${note}"], [data-edit="${note}"]` : ".write:not([data-edit])");
    const el = row !== undefined ? this.querySelector(`.ln[data-i="${row}"]`) : (typed && box?.querySelector("textarea")) || (act && (box || this).querySelector(`[data-note-act="${act}"]`)) || box;
    el?.focus({ preventScroll: true });
    if (typed && el?.matches("textarea")) el.setSelectionRange(...typed);
  }

  comeBack() {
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
    const row = !ev.detail && ev.target.closest(".ln");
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

function rowHtml(l, i, v) {
  if (l.t === "gap") return `<div class="gap">⋯${v.near ? ` <button type="button" class="link" data-note-act="more">Show More Lines</button>` : ""}</div>`;
  const cut = v.cuts?.includes(i) ? `<div class="cut-bar">${v.cut.includes(i) ? `<span class="muted">Undone</span>` : `<button type="button" class="link" data-note-act="cut" data-cut="${i}">Undo This Part</button>`}</div>` : "";
  return `${cut}<div class="ln ${l.t === "+" ? "add" : l.t === "-" ? "del" : ""}" data-i="${i}" ${v.path ? `role="button" tabindex="${i === v.cur ? 0 : -1}"` : ""}><span class="no">${l.a ?? ""}</span><span class="no">${l.b ?? ""}</span>${sign(l.t)}<span class="txt">${odd(bare(l))}</span></div>`;
}

export function linesHtml(k, out, near = 0) {
  if (out.note) return `<div class="diff muted">${esc(out.note)}</div>`;
  if (!out.lines.length) return `<div class="diff muted">No line changed.</div>`;
  const old = views.get(k);
  const same = old && old.lines.length === out.lines.length && old.lines.every((l, i) => l.t === out.lines[i].t && l.text === out.lines[i].text);
  const v = { shown: PIECE, cur: out.lines.findIndex((l) => l.t !== "gap"), top: 0, left: 0, ...(same && old), cuts: null, ...out, near };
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
  if (!name || !v.path || !v.lines.some((l) => l.b)) return "";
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
    this.innerHTML = openHtml(v) + oddHtml(v.odd) + v.lines.slice(0, v.shown).map((l, i) => rowHtml(l, i, v)).join("");
    this.drawn = Math.min(v.shown, v.lines.length);
    this.mark();
    if (v.path && !notes.has(v.agentId)) load(v.agentId).catch(() => {});
    this.refresh();
    this.scrollTop = v.top;
    this.scrollLeft = v.left;
    this.comeBack();
  }

  row(i) {
    return this.querySelector(`.ln[data-i="${i}"]`);
  }

  more(to = this.drawn + PIECE) {
    const { v } = this;
    const end = Math.min(v.lines.length, to);
    if (end <= this.drawn) return;
    this.insertAdjacentHTML("beforeend", v.lines.slice(this.drawn, end).map((l, k) => rowHtml(l, this.drawn + k, v)).join(""));
    this.drawn = v.shown = end;
    this.mark();
    this.refresh();
  }

  rolled() {
    if (!this.isConnected) return;
    this.v.top = this.scrollTop;
    this.v.left = this.scrollLeft;
    if (this.scrollTop + this.clientHeight > this.scrollHeight - 600) this.more();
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
    const i = Number(el.dataset.i);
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
    const el = v.drag && ev.target.closest(".ln");
    if (!el) return;
    v.pick = this.range(v.start, Number(el.dataset.i));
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
    if (i >= this.drawn) this.more(i + PIECE);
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
        if (c) this.row(s.at)?.insertAdjacentHTML("afterend", this.cardOf(c));
      }
      const box = this.querySelector(".write:not([data-edit])");
      const spot = v.write && this.row(v.write.to);
      if (!spot || (box && box.dataset.spot !== String(v.write.to))) box?.remove();
      if (!spot || box?.isConnected) return;
      const n = v.write.to - v.write.from + 1;
      spot.insertAdjacentHTML("afterend", editor(v.write.text, n > 1 ? `Comment on ${n} lines` : "Comment on this line", "Add Comment", `data-spot="${v.write.to}"`));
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
