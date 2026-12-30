import { odd } from "./asks.js";
import { agentById, api, app, headers } from "./state.js";
import { esc, aria } from "./text.js";
import { say, toast } from "./draw.js";
import { openMenu } from "./input/menu.js";
import { touch } from "./phone.js";
import { isDoc } from "./doc.js";

const PHONE = 390;
const WIDE = 1280;
const PAD = 60;
export const icon = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
export const icons = {
  back: "M12.5 4.5L7 10l5.5 5.5",
  again: "M15.5 10a5.5 5.5 0 1 1-1.7-4M15.8 3.4v3.2h-3.2",
  close: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  more: "M6 8.5l4 4 4-4",
  point: "M4.5 4.5l4 11 1.9-4.8L15.5 9z",
  fit: "M4 5.5h12v9H4z",
  phone: "M7 3.5h6v13H7zM9.2 14.5h1.6",
  wide: "M3 4.5h14v8.5H3zM7.5 16h5M10 13v3",
  send: "M10 15.5V5M5.5 9.5L10 5l4.5 4.5",
  lock: "M6 9h8v6.5H6zM7.5 9V7a2.5 2.5 0 0 1 5 0v2",
};
const sizes = { fit: "Fit", phone: "Phone", wide: "Desktop" };
export const btn = (act, text, more = "") => `<button type="button" class="pv-btn" data-pv="${act}" title="${text}" ${aria(text)} ${more}>${icon(icons[act])}</button>`;

const small = matchMedia("(max-width: 900px)");

// saved
const keyOf = (id) => `mun-page-${id}`;
const kept = (id) => {
  try {
    return JSON.parse(localStorage.getItem(keyOf(id))) || {};
  } catch {
    return {};
  }
};
const keep = (id, more) => localStorage.setItem(keyOf(id), JSON.stringify({ ...kept(id), ...more }));
export const isOpen = (id) => kept(id).open === true;

const split = () => document.querySelector("#main .split");
const view = () => document.querySelector("mun-page");

export function showPage(id, page) {
  keep(id, { open: true, ...(page && { page }) });
  const old = view();
  if (old) return page && old.go(page);
  document.querySelector("mun-site")?.remove();
  split().insertAdjacentHTML("beforeend", `<mun-page data-agent="${id}"></mun-page>`);
  split().classList.add("has-page");
  mark();
}

export function hidePage(id) {
  keep(id, { open: false });
  api("DELETE", `/api/agents/${id}/page`).catch(() => {});
  view()?.remove();
  document.querySelector("mun-site")?.remove();
  split().classList.remove("has-page");
  mark();
}

const mark = () => {
  const b = document.getElementById("page-btn");
  b?.setAttribute("aria-pressed", !!view());
  b?.classList.toggle("on", !!view());
};

export function flipPage(id) {
  view() ? hidePage(id) : showPage(id);
  document.getElementById("page-btn").focus();
}

let checking = 0;

export async function findPages(id) {
  const at = ++checking;
  const got = await api("GET", `/api/agents/${id}/page`);
  const b = document.getElementById("page-btn");
  if (at !== checking || app.live?.id !== id || !b) return;
  app.live.pages = got.pages;
  app.live.ready = got.ready;
  b.hidden = !got.pages.length && !view();
  view()?.found(got.pages);
}

let soon = 0;
export function pagesSoon(id) {
  clearTimeout(soon);
  soon = setTimeout(() => app.live?.id === id && findPages(id).catch(() => {}), 800);
}

// view
export class Page extends HTMLElement {
  connectedCallback() {
    this.who = this.dataset.agent;
    this.v = Math.random().toString(36).slice(2);
    this.url = `/api/agents/${this.who}/${this.localName.slice(4)}`;
    Object.assign(this, { queue: [], ack: 0, scale: 1, w: 0, h: 0, held: 0, state: {}, at: null, pages: [], race: this.dataset.name, size: this.dataset.name ? "wide" : kept(this.who).size || "fit", hushed: new Set() });
    this.innerHTML = `<div class="pv-bar">${this.bar()}</div>
      <div class="pv-tell" role="status" hidden></div>
      <div class="pv-stage"><canvas aria-hidden="true" width="1" height="1"></canvas>${this.typing()}<mun-doc hidden></mun-doc><div class="pv-box" hidden><span></span></div><div class="pv-state"></div></div>`;
    const find = (s) => this.querySelector(s);
    Object.assign(this, { stage: find(".pv-stage"), canvas: find("canvas"), keys: find(".pv-keys"), box: find(".pv-box"), paper: find("mun-doc"), over: find(".pv-state"), told: find(".pv-tell"), form: find(".pv-go"), list: find('[data-pv="more"]') });
    this.ink = this.canvas.getContext("2d");
    this.addEventListener("click", (ev) => this.click(ev));
    this.form.addEventListener("submit", (ev) => (ev.preventDefault(), this.go(this.form.address.value)));
    this.form.address.addEventListener("focus", (ev) => ev.target.select());
    this.hands();
    this.hold();
    this.see = new ResizeObserver(() => this.fit());
    this.see.observe(this.stage);
    const bars = { "--head": document.querySelector("#main .head.sticky"), "--saves": document.getElementById("saves") };
    this.top = new ResizeObserver(() => Object.entries(bars).forEach(([k, el]) => this.style.setProperty(k, `${el.offsetHeight}px`)));
    Object.values(bars).forEach((el) => this.top.observe(el));
    this.eye = () => (document.hidden ? (this.away = setTimeout(() => this.stop(), 15000)) : (clearTimeout(this.away), this.line || this.doc || this.start()));
    document.addEventListener("visibilitychange", this.eye);
    this.paint();
    this.begin();
  }

  bar() {
    return `${btn("back", "Back")}${btn("again", "Reload")}
      <form class="pv-go"><input name="address" aria-label="Page address" placeholder="Page or address" spellcheck="false" autocapitalize="off" autocomplete="off">${btn("more", "Pages", `aria-haspopup="menu" hidden`)}</form>
      <div class="seg pv-size" role="group" aria-label="Page size">${Object.keys(sizes).map((k) => `<button type="button" data-pv="size" data-size="${k}" title="${sizes[k]}" ${aria(sizes[k])}>${icon(icons[k])}</button>`).join("")}</div>
      <button type="button" class="pv-btn pv-point" data-pv="point" aria-pressed="false" title="Click a part of the page and say what should change">${icon(icons.point)}<span>Point</span></button>${btn("close", "Close page")}`;
  }

  typing() {
    return `<textarea class="pv-keys" aria-label="The page, as a picture. Typing goes into it." autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>`;
  }

  disconnectedCallback() {
    this.see.disconnect();
    this.top.disconnect();
    document.removeEventListener("visibilitychange", this.eye);
    clearTimeout(this.away);
    clearTimeout(this.soon);
    this.gone = true;
    this.stop();
  }

  keep(more) {
    if (!this.race) keep(this.who, more);
  }

  get name() {
    return this.race || agentById(this.who)?.name || "";
  }

  // open
  async begin() {
    if (this.race) this.pages = (await api("GET", this.url).catch(() => ({}))).pages || [];
    else if (!app.live?.pages) await findPages(this.who).catch(() => {});
    if (!this.race) this.pages = app.live?.pages || [];
    if (!this.gone && !this.page) this.first();
  }

  first() {
    const was = kept(this.who).page;
    const next = this.pages.find((p) => p.page === was) || this.pages[0];
    this.list.hidden = this.pages.length < 2;
    if (next) this.go(next.page, false, true);
    else this.paint();
  }

  found(pages) {
    this.pages = pages;
    if (!this.page) return this.first();
    this.list.hidden = pages.length < 2;
    if (this.doc) return this.load();
    const now = pages.find((p) => p.page === this.page);
    if (pages[0] && this.asks && (!now?.needs || pages[0].kind === "server")) this.go(pages[0].page);
  }

  measure() {
    const [sw, sh] = [this.stage.clientWidth, this.stage.clientHeight];
    const w = { fit: Math.max(sw, 280), phone: PHONE, wide: Math.max(WIDE, sw) }[this.small ? "fit" : this.size];
    this.scale = Math.min(1, sw / w);
    return { w, h: Math.max(200, Math.round(sh / this.scale)), dpr: Math.min(2, Math.round(devicePixelRatio * this.scale * 100) / 100), touch: touch.matches, mobile: this.small || this.size === "phone" };
  }

  get small() {
    return this.race ? small.matches : getComputedStyle(this).position === "fixed";
  }

  fit() {
    if (!this.stage.clientWidth) return;
    if (this.doc) return this.at && this.drawBox({ ...this.shown, rect: this.paper.rect(this.at) });
    const m = this.measure();
    Object.assign(this.canvas.style, { width: `${m.w * this.scale}px`, height: `${m.h * this.scale}px` });
    this.drawBox();
    clearTimeout(this.soon);
    if (this.page && !this.asks && this.sized && JSON.stringify(m) !== this.sized) this.soon = setTimeout(() => this.send(false), 120);
  }

  go(page, sure, back) {
    page = String(page || "").trim();
    if (!page) return;
    const needs = !sure && this.pages.find((p) => p.page === page)?.needs;
    const doc = isDoc(page);
    Object.assign(this, { page, asks: needs, state: {}, error: "", fresh: true, doc, stamp: "" });
    this.classList.toggle("doc", doc);
    this.paper.hidden = !doc;
    this.form.address.value = page;
    this.keep({ page });
    this.unpick();
    this.paint();
    if (doc) return this.stop(), this.load();
    if (needs) return this.stop();
    return this.send(back ? undefined : true);
  }

  // documents
  async load() {
    const { page } = this;
    try {
      const got = await api("POST", `/api/agents/${this.who}/doc`, { page, stamp: this.stamp });
      if (this.gone || this.page !== page) return;
      this.error = "";
      if (!got.html) return;
      this.stamp = got.stamp;
      if (!this.wrote) this.unpick();
      if (!(await this.paper.show(got, page))) return;
      this.fresh = false;
      this.drawn = true;
      if (this.at) this.at = null, this.box.hidden = true;
    } catch (err) {
      if (this.page !== page) return;
      Object.assign(this, { error: err.message, stamp: "" });
    }
    this.paint();
  }

  hold() {
    const { paper } = this;
    const on = (k, fn) => paper.addEventListener(k, (ev) => this.on && fn(ev.detail));
    on("doc-pointermove", (el) => this.at || this.mark(el));
    on("doc-pointerleave", () => this.at || this.drawBox(null));
    on("doc-click", (el) => el && this.choose(el));
    on("doc-scroll", () => (this.at ? this.fit() : this.drawBox(null)));
  }

  mark(el, loud) {
    this.near = el;
    this.drawBox(el && { rect: this.paper.rect(el), what: el.dataset.at });
    if (loud && el) say(`${el.dataset.at}. ${el.textContent.trim().slice(0, 100)}`);
  }

  choose(el) {
    if (this.sending) return;
    this.at = el;
    this.mark(el);
    this.write(true);
  }

  walk(ev) {
    const list = this.paper.parts;
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key] * (ev.shiftKey ? 5 : 1);
    const at = list.indexOf(this.near);
    if (ev.key === "Enter") return at >= 0 && this.choose(this.near);
    const next = list[at < 0 ? 0 : Math.max(0, Math.min(list.length - 1, at + by))];
    next?.scrollIntoView({ block: "nearest" });
    this.mark(next, true);
  }

  async send(again) {
    const m = this.measure();
    this.sized = JSON.stringify(m);
    try {
      await api("POST", this.url, { page: again ? this.page : this.state.page || this.page, ...m, again });
      this.error = "";
      if (!this.line && !this.gone) this.start();
    } catch (err) {
      this.error = err.message;
      this.paint();
    }
  }

  // stream
  async start() {
    this.stop();
    if (!this.page || this.asks || this.doc) return;
    const line = (this.line = new AbortController());
    try {
      const res = await fetch(`${this.url}/live?v=${this.v}`, { headers: headers(), signal: line.signal });
      if (!res.ok) throw new Error((await res.json()).error);
      let buf = new Uint8Array(0);
      for (const from = res.body.getReader(); ; ) {
        const { done, value } = await from.read();
        if (done) break;
        const all = new Uint8Array(buf.length + value.length);
        all.set(buf);
        all.set(value, buf.length);
        buf = this.read(all);
      }
    } catch {}
    if (this.line !== line) return;
    this.line = null;
    if (this.gone || document.hidden) return;
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.send(false), 1000);
  }

  stop() {
    this.line?.abort();
    this.line = null;
  }

  read(all) {
    const see = new DataView(all.buffer, all.byteOffset);
    let at = 0;
    while (all.length - at >= 8) {
      const [n, pic] = [see.getUint32(at), see.getUint32(at + 4)];
      if (all.length - at < 8 + n + pic) break;
      const meta = JSON.parse(new TextDecoder().decode(all.subarray(at + 8, at + 8 + n)));
      if (meta.op === "frame") this.frame(meta, new Blob([all.slice(at + 8 + n, at + 8 + n + pic)], { type: "image/jpeg" }));
      else this.news(meta);
      at += 8 + n + pic;
    }
    return all.slice(at);
  }

  async frame(meta, blob) {
    this.want = meta.n;
    const pic = await createImageBitmap(blob).catch(() => null);
    this.ack = Math.max(this.ack, meta.n);
    this.pump();
    if (!pic || (this.drawn > meta.n && !this.fresh)) return pic?.close();
    if (this.canvas.width !== pic.width || this.canvas.height !== pic.height) Object.assign(this.canvas, { width: pic.width, height: pic.height });
    this.ink.drawImage(pic, 0, 0);
    pic.close();
    Object.assign(this, { drawn: meta.n, w: meta.w, h: meta.h });
    if (this.fresh) {
      this.fresh = false;
      this.paint();
    }
  }

  news(s) {
    const old = this.state;
    this.state = s;
    if (document.activeElement !== this.form.address) this.form.address.value = s.page;
    this.form.address.title = s.title;
    if (s.page && s.page !== old.page && !s.problem) this.page = s.page;
    if (s.busy && !old.busy) {
      this.later = this.wrote ? null : this.at;
      if (!this.ask) this.drawBox(null);
    }
    if (!s.busy && this.later) this.pick(false, this.later);
    this.paint();
  }

  // words
  paint() {
    const { state: s } = this;
    this.classList.toggle("busy", !!s.busy);
    this.querySelectorAll('[data-pv="size"]').forEach((b) => {
      const on = b.dataset.size === this.size;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
    });
    const ask = this.race ? "" : `<button type="button" class="btn small blue" data-pv="ask">Ask ${esc(this.name)} to Start It</button>`;
    const html = this.error
      ? `<p>${esc(this.error)}</p><button type="button" class="btn small" data-pv="again">Try Again</button>`
      : this.asks
        ? `<p>This page only works with its server running.</p><div>${ask}<button type="button" class="btn small" data-pv="sure">Open Anyway</button></div>`
        : !this.page
          ? `<p>No page yet.${this.race ? "" : ` Ask ${esc(this.name)} to make one.`}</p>`
          : s.waits
            ? `<p>${esc(s.problem)} It shows up here once the server runs.</p>${ask}`
            : s.problem
              ? `<p>${odd(s.problem)}</p><button type="button" class="btn small" data-pv="again">Open Again</button>`
              : this.fresh || !this.drawn
                ? `<div class="meter busy"><span style="width:30%"></span></div>`
                : "";
    if (this.over.dataset.html !== html) {
      this.over.dataset.html = html;
      this.over.innerHTML = html;
    }
    this.over.hidden = !html;
    this.querySelector('[data-pv="point"]').disabled = !!(this.error || this.asks || !this.page || s.problem);
    this.classList.toggle("blank", !!html);
    this.tell();
  }

  tell() {
    const { state: s } = this;
    const away = s.away && !this.hushed.has(s.away.url) && s.away;
    const host = (s.blocked || []).find((h) => !this.hushed.has(h));
    const html = away
      ? `<span>The page wants to go to <b>${odd(away.host)}</b></span><button type="button" class="btn small" data-pv="allow" data-host="${esc(away.host)}">Go There</button>${/^https?:/.test(away.url) && !/^localhost(:|$)/.test(away.host) ? `<button type="button" class="btn small" data-pv="outside" data-url="${esc(away.url)}">Open in Browser</button>` : ""}<button type="button" class="pv-x" data-pv="hush" data-what="${esc(away.url)}" title="Hide" aria-label="Hide">×</button>`
      : host
        ? `<span>The page wants to load things from <b>${odd(host)}</b></span><button type="button" class="btn small" data-pv="allow" data-host="${esc(host)}">Allow</button><button type="button" class="pv-x" data-pv="hush" data-what="${esc(host)}" title="Hide" aria-label="Hide">×</button>`
        : s.said && !this.hushed.has(s.said)
          ? `<span>${odd(s.said)}</span><button type="button" class="pv-x" data-pv="hush" data-what="${esc(s.said)}" title="Hide" aria-label="Hide">×</button>`
          : "";
    if (this.told.dataset.html === html) return;
    this.told.dataset.html = html;
    this.told.innerHTML = html;
    this.told.hidden = !html;
  }

  // buttons
  async click(ev) {
    const el = ev.target.closest("[data-pv]");
    if (!el) return;
    const act = el.dataset.pv;
    try {
      if (act === "close") {
        hidePage(this.who);
        document.getElementById("page-btn")?.focus();
      } else if (act === "again" && this.doc) this.go(this.page);
      else if (act === "again") this.state.problem || this.error || !this.line ? this.go(this.page, true) : this.push({ k: "reload" });
      else if (act === "sure") this.go(this.page, true);
      else if (act === "back") this.push({ k: "back" });
      else if (act === "size") for (const p of this.race ? document.querySelectorAll("mun-page") : [this]) p.resize(el.dataset.size);
      else if (act === "point") this.pointing(!this.on);
      else if (act === "wider") await this.pick(true);
      else if (act === "hush") this.hushed.add(el.dataset.what), this.tell();
      else if (act === "outside") window.open(el.dataset.url, "_blank", "noopener");
      else if (act === "allow") {
        el.disabled = true;
        await api("POST", `${this.url}/allow`, { host: el.dataset.host });
      } else if (act === "more") this.drop(el);
      else if (act === "ask") {
        el.disabled = true;
        await api("POST", "/api/chat", { to: this.name, project: agentById(this.who).project || "main", text: `Start the server for ${this.page} and leave it running, so I can see the page. Then tell me its address.` });
      }
    } catch (err) {
      el.disabled = false;
      toast(err.message);
    }
  }

  drop(el) {
    const r = el.getBoundingClientRect();
    openMenu(this.pages.slice(0, 15).map((p, i) => `<button data-page="${i}">${odd(p.page)}</button>`).join(""), r.right - 220, r.bottom + 6, (b) => this.go(this.pages[b.dataset.page].page));
  }

  resize(size) {
    this.size = size;
    this.keep({ size });
    this.unpick();
    this.fit();
    this.paint();
  }

  // hands
  push(e) {
    if (this.doc) return;
    const last = this.queue.at(-1);
    if (last && last.k === e.k && e.k === "move" && last.held === e.held) Object.assign(last, e);
    else if (last && e.k === "wheel" && last.k === "wheel") Object.assign(last, { ...e, dx: last.dx + e.dx, dy: last.dy + e.dy });
    else if (last && e.k === "touch" && e.t === "move" && last.t === "move") Object.assign(last, e);
    else this.queue.push(e);
    this.pump();
  }

  async pump() {
    if (this.pumping || (!this.queue.length && this.ack === this.acked)) return;
    this.pumping = true;
    const events = this.queue.splice(0);
    const { ack } = this;
    try {
      const { cursor, types } = await api("POST", `${this.url}/input`, { v: this.v, ack, events });
      this.acked = ack;
      if (cursor) this.stage.style.cursor = this.on ? "" : cursor;
      if (types !== undefined) this.types = types;
    } catch {
      this.acked = ack;
    }
    this.pumping = false;
    this.pump();
  }

  spot(ev) {
    const r = this.canvas.getBoundingClientRect();
    return { x: Math.round((ev.clientX - r.left) / this.scale), y: Math.round((ev.clientY - r.top) / this.scale) };
  }

  hands() {
    const { stage, keys } = this;
    const mods = (ev) => (ev.altKey ? 1 : 0) | (ev.ctrlKey ? 2 : 0) | (ev.metaKey ? 4 : 0) | (ev.shiftKey ? 8 : 0);
    const mine = (ev) => ev.target === this.canvas && !this.classList.contains("blank");
    const finger = (ev) => ev.pointerType === "touch";
    stage.addEventListener("pointermove", (ev) => {
      if (!mine(ev) && !this.held) return;
      const at = this.spot(ev);
      if (this.on) return finger(ev) || this.hover(at);
      if (finger(ev)) return this.held && this.push({ k: "touch", t: "move", ...at });
      this.push({ k: "move", ...at, mods: mods(ev), held: this.held });
    });
    stage.addEventListener("pointerleave", () => this.on && !this.at && (this.box.hidden = true));
    stage.addEventListener("pointerdown", (ev) => {
      if (!mine(ev)) return;
      ev.preventDefault();
      const at = this.spot(ev);
      if (this.on) return ev.button ? undefined : this.pick(false, at);
      this.canvas.setPointerCapture(ev.pointerId);
      this.held = finger(ev) ? 1 : ev.buttons;
      if (finger(ev)) {
        this.from = at;
        return this.push({ k: "touch", t: "start", ...at });
      }
      keys.focus({ preventScroll: true });
      const near = this.last && Date.now() - this.last.time < 450 && Math.hypot(at.x - this.last.x, at.y - this.last.y) < 5;
      this.last = { ...at, time: Date.now(), n: near ? (this.last.n % 3) + 1 : 1 };
      this.push({ k: "down", ...at, button: ev.button, n: this.last.n, mods: mods(ev) });
    });
    const up = (ev) => {
      if (!this.held || this.on) return;
      this.held = finger(ev) ? 0 : ev.buttons;
      const at = this.spot(ev);
      if (!finger(ev)) return this.push({ k: "up", ...at, button: Math.max(0, ev.button), n: this.last?.n || 1, mods: mods(ev) });
      this.push({ k: "touch", t: ev.type === "pointerup" ? "end" : "cancel" });
      const still = this.from && Math.hypot(at.x - this.from.x, at.y - this.from.y) < 10;
      if (still && (this.state.boxes || []).some(([x, y, w, h]) => at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h)) keys.focus({ preventScroll: true });
      else if (still) keys.blur();
    };
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", up);
    stage.addEventListener("contextmenu", (ev) => mine(ev) && ev.preventDefault());
    stage.addEventListener("wheel", (ev) => {
      if (!mine(ev) || ev.ctrlKey) return;
      ev.preventDefault();
      const k = [1, 16, this.h][ev.deltaMode] / this.scale;
      if (this.on) this.unpick();
      this.push({ k: "wheel", ...this.spot(ev), dx: ev.deltaX * k, dy: ev.deltaY * k, mods: mods(ev) });
    }, { passive: false });
    keys.addEventListener("keydown", (ev) => this.key(ev, true, mods(ev)));
    keys.addEventListener("keyup", (ev) => this.key(ev, false, mods(ev)));
    keys.addEventListener("paste", (ev) => {
      ev.preventDefault();
      this.push({ k: "text", text: ev.clipboardData.getData("text/plain") });
    });
    let old = "";
    keys.addEventListener("focus", () => {
      keys.value = old = "";
    });
    keys.addEventListener("input", (ev) => {
      const now = keys.value;
      let same = 0;
      while (same < old.length && same < now.length && old[same] === now[same]) same++;
      for (let i = same; i < old.length; i++) for (const down of [true, false]) this.push({ k: "key", key: "Backspace", code: "Backspace", num: 8, down });
      if (now.length > same) this.push({ k: "text", text: now.slice(same) });
      old = now;
      if (now.length > 500 && !ev.isComposing) keys.value = old = "";
    });
  }

  key(ev, down, mods) {
    if (this.on && down) return this.steer(ev);
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Escape" && ev.shiftKey) return down && (ev.stopPropagation(), this.querySelector('[data-pv="point"]').focus());
    const k = ev.key.toLowerCase();
    const cmd = ev.metaKey || (ev.ctrlKey && !ev.altKey);
    if (cmd && k === "v") return ev.stopPropagation();
    if (cmd && ["c", "x"].includes(k)) {
      ev.preventDefault();
      if (!down) return;
      const text = api("POST", `${this.url}/copy`).then((got) => got.text);
      navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]).catch(() => {});
      if (k === "x") for (const d of [true, false]) this.push({ k: "key", key: "Backspace", code: "Backspace", num: 8, down: d });
      return;
    }
    if (cmd && ![..."azybiu"].includes(k) && !/^(Arrow|Backspace|Delete|Home|End|Enter)/.test(ev.key)) return;
    if (/^(F\d+|Dead|Unidentified)$/.test(ev.key)) return;
    if (touch.matches && [...ev.key].length === 1) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.push({ k: "key", key: ev.key, code: ev.code, num: ev.keyCode, down, again: ev.repeat, mods });
  }

  // point
  pointing(on) {
    this.on = on;
    this.classList.toggle("pointing", on);
    const b = this.querySelector('[data-pv="point"]');
    b.setAttribute("aria-pressed", on);
    b.classList.toggle("on", on);
    this.stage.style.cursor = "";
    if (this.doc) this.paper.frame.contentDocument.documentElement.style.cursor = on ? "crosshair" : "";
    this.unpick();
    if (!on) return;
    say("Click what should change. Arrow keys move the spot and Enter picks it.");
    this.keys.focus({ preventScroll: true });
  }

  steer(ev) {
    const step = ev.shiftKey ? 4 : 24;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (!by && !["Enter", "Escape"].includes(ev.key)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === "Escape") {
      this.pointing(false);
      return this.querySelector('[data-pv="point"]').focus();
    }
    if (this.doc) return this.walk(ev);
    const at = this.near || { x: Math.round(this.w / 2), y: Math.round(this.h / 2) };
    if (ev.key === "Enter") return this.pick(false, at);
    this.hover({ x: Math.min(this.w - 1, Math.max(0, at.x + by[0])), y: Math.min(this.h - 1, Math.max(0, at.y + by[1])) }, true);
  }

  async hover(at, loud) {
    this.near = at;
    if (this.at) return;
    if (this.looking) return (this.next = [at, loud]);
    this.looking = true;
    const got = await api("POST", `${this.url}/point`, at).catch(() => ({}));
    this.looking = false;
    if (!this.at && this.on) this.drawBox(got.at);
    if (loud && got.at) say(got.at.what);
    const { next } = this;
    this.next = null;
    if (next && this.on) this.hover(...next);
  }

  drawBox(what = this.shown) {
    this.shown = what;
    this.box.hidden = !what || !this.on;
    if (this.box.hidden) return;
    const { x, y, w, h } = what.rect;
    const k = this.doc ? 1 : this.scale;
    const [left, top] = this.doc ? [x, y] : [this.canvas.offsetLeft + x * k, this.canvas.offsetTop + y * k];
    Object.assign(this.box.style, { left: `${left}px`, top: `${top}px`, width: `${w * k}px`, height: `${h * k}px` });
    this.box.classList.toggle("low", top < 24);
    this.box.style.setProperty("--cut", `${Math.max(0, -top)}px`);
    this.box.firstChild.textContent = what.what;
    this.ask && this.place();
  }

  unpick() {
    this.at = this.later = null;
    this.ask?.remove();
    this.ask = null;
    this.drawBox(null);
  }

  get wrote() {
    return !!this.ask?.querySelector("textarea").value.trim();
  }

  async pick(wider, at = this.at) {
    if (this.sending) return;
    this.later = this.state.busy && !wider ? at : null;
    if (this.later) return;
    this.at = at;
    const got = await api("POST", `${this.url}/point`, { ...at, pick: true, up: wider });
    if (!this.on || this.at !== at) return;
    if (!got.at) return this.wrote || this.unpick();
    this.picked = got.at.id;
    this.drawBox(got.at);
    this.shot = this.crop(got.at.rect);
    this.write(got.at.top);
  }

  write(top) {
    if (!this.ask) {
      this.stage.insertAdjacentHTML("beforeend", `<form class="pv-ask note write"><textarea rows="2" maxlength="4000" placeholder="What should change here?" aria-label="What should change here?"></textarea><div class="note-acts"><button type="button" class="link" data-pv="wider">Pick What's Around It</button><button class="btn small blue">Send</button></div></form>`);
      this.ask = this.querySelector(".pv-ask");
      const box = this.ask.querySelector("textarea");
      this.ask.addEventListener("submit", (ev) => (ev.preventDefault(), this.note()));
      box.addEventListener("input", () => {
        box.style.height = "";
        box.style.height = `${box.scrollHeight + 2}px`;
        this.place();
      });
      box.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          this.unpick();
          this.keys.focus({ preventScroll: true });
        }
        if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || (touch.matches && !ev.metaKey)) return;
        ev.preventDefault();
        this.ask.requestSubmit();
      });
    }
    this.ask.querySelector('[data-pv="wider"]').hidden = top;
    this.place();
    this.ask.querySelector("textarea").focus({ preventScroll: true });
  }

  place() {
    const { ask, box, stage } = this;
    const gap = 10;
    const [w, h] = [ask.offsetWidth, ask.offsetHeight];
    const under = box.offsetTop + box.offsetHeight + gap;
    const over = box.offsetTop - h - gap - 20;
    const top = under + h < stage.clientHeight - 8 ? under : over > 8 ? over : stage.clientHeight - h - 12;
    Object.assign(ask.style, { left: `${Math.max(8, Math.min(stage.clientWidth - w - 8, box.offsetLeft))}px`, top: `${Math.max(8, top)}px` });
  }

  crop({ x, y, w, h }) {
    const k = this.canvas.width / this.w;
    const [l, t] = [Math.max(0, x - PAD), Math.max(0, y - PAD)];
    const [r, b] = [Math.min(this.w, x + w + PAD), Math.min(this.h, y + h + PAD)];
    if (r - l < 4 || b - t < 4) return "";
    const size = Math.min(1, 1200 / (Math.max(r - l, b - t) * k));
    const pic = Object.assign(document.createElement("canvas"), { width: Math.round((r - l) * k * size), height: Math.round((b - t) * k * size) });
    const ink = pic.getContext("2d");
    ink.drawImage(this.canvas, l * k, t * k, (r - l) * k, (b - t) * k, 0, 0, pic.width, pic.height);
    Object.assign(ink, { strokeStyle: "#0071e3", lineWidth: Math.max(2, 2 * k * size) });
    ink.strokeRect((x - l) * k * size, (y - t) * k * size, w * k * size, h * k * size);
    return pic.toDataURL("image/jpeg", 0.88).split(",")[1];
  }

  async note() {
    const box = this.ask.querySelector("textarea");
    const text = box.value.trim();
    if (!text || this.sending) return box.focus();
    this.sending = true;
    const send = this.ask.querySelector(".blue");
    send.disabled = true;
    try {
      if (this.doc) await api("POST", `/api/agents/${this.who}/doc/note`, { page: this.page, text, at: this.at?.dataset.at || this.shown?.what, said: this.at?.textContent });
      else await api("POST", `${this.url}/note`, { text, pick: this.picked, picture: this.shot });
      this.unpick();
      toast(`Sent to ${this.name}`);
      if (!touch.matches) this.keys.focus({ preventScroll: true });
    } catch (err) {
      send.disabled = false;
      toast(err.message);
    }
    this.sending = false;
  }
}

customElements.define("mun-page", Page);
