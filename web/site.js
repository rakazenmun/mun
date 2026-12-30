import { odd } from "./asks.js";
import { api, app } from "./state.js";
import { esc } from "./text.js";
import { say, toast } from "./draw.js";
import { touch } from "./phone.js";
import { btn, icon, icons, Page } from "./page.js";

const WIDE = { w: 1280, h: 800, dpr: 1, touch: false, mobile: false };
const wide = matchMedia("(min-width: 1100px)");
const split = () => document.querySelector("#main .split");
const view = () => document.querySelector("mun-site");
// closed by you, so it stays closed until you or a sign-in opens it
const shut = new Set();

const mark = () => {
  const b = document.getElementById("site-btn");
  if (!b) return;
  b.hidden = !app.live?.site && !view();
  b.setAttribute("aria-pressed", !!view());
  b.classList.toggle("on", !!view());
};

export function showSite(id) {
  if (view() || !split()) return;
  shut.delete(id);
  document.querySelector("mun-page")?.remove();
  document.getElementById("page-btn")?.setAttribute("aria-pressed", false);
  document.getElementById("page-btn")?.classList.remove("on");
  split().insertAdjacentHTML("beforeend", `<mun-site data-agent="${id}"></mun-site>`);
  split().classList.add("has-page");
  mark();
}

export function hideSite(id) {
  shut.add(id);
  view()?.remove();
  split()?.classList.remove("has-page");
  mark();
}

export function flipSite(id) {
  view() ? hideSite(id) : showSite(id);
  document.getElementById("site-btn")?.focus();
}

function news(id, site) {
  if (app.live?.id !== id) return;
  const was = app.live.site;
  app.live.site = site;
  mark();
  if (!site) return view()?.over && view().paint();
  if (site.asks && site.yours && !was?.asks) return showSite(id);
  if (!was && wide.matches && !shut.has(id) && !split()?.matches(".has-page, .has-term")) showSite(id);
}

export async function findSite(id) {
  const { site } = await api("GET", `/api/agents/${id}/site`);
  news(id, site);
}

export function onSite({ agentId, site }) {
  // you said yes to a sign-in somewhere else in mun
  if (site?.asks && site.yours && document.hasFocus() && app.answered === agentId && app.view !== `agent/${agentId}`) location.hash = `#/agent/${agentId}`;
  if (site?.asks) app.answered = null;
  news(agentId, site);
}

class Site extends Page {
  bar() {
    return `<span class="ps-mine">${btn("back", "Back")}${btn("again", "Reload")}</span>
      <form class="pv-go ps-go"><span class="ps-host"></span><input name="address" aria-label="Address" spellcheck="false" autocapitalize="off" autocomplete="off"></form>
      <button type="button" class="btn small ps-take" data-pv="take"></button>${btn("close", "Close")}`;
  }

  typing() {
    // a phone's keyboard learns words from any box that isn't a password box
    if (touch.matches) return `<input type="password" class="pv-keys" aria-label="The page, as a picture. Typing goes into it." autocomplete="off" data-1p-ignore data-lpignore="true">`;
    return super.typing();
  }

  begin() {
    this.page = "site";
    this.start();
  }

  get mine() {
    return !!this.state.yours;
  }

  measure() {
    const [sw, sh] = [this.stage.clientWidth, this.stage.clientHeight];
    if (!this.mine) {
      this.scale = Math.min(1, sw / WIDE.w, sh / WIDE.h);
      return WIDE;
    }
    const w = Math.max(sw, 320);
    this.scale = Math.min(1, sw / w);
    return { w, h: Math.max(200, Math.round(sh / this.scale)), dpr: Math.min(2, devicePixelRatio), touch: touch.matches, mobile: this.small };
  }

  fit() {
    if (!this.stage.clientWidth) return;
    const m = this.measure();
    Object.assign(this.canvas.style, { width: `${m.w * this.scale}px`, height: `${m.h * this.scale}px` });
    clearTimeout(this.soon);
    if (this.mine && this.sized && JSON.stringify(m) !== this.sized) this.soon = setTimeout(() => this.send(), 120);
  }

  async send() {
    if (!this.mine) return this.line || this.gone || !app.live?.site ? undefined : this.start();
    const m = this.measure();
    this.sized = JSON.stringify(m);
    await api("POST", `${this.url}/size`, m).catch(() => {});
    if (!this.line && !this.gone) this.start();
  }

  async go(page) {
    if (!this.mine || !String(page || "").trim()) return;
    try {
      await api("POST", `${this.url}/go`, { page });
      this.keys.focus({ preventScroll: true });
    } catch (err) {
      toast(err.message);
    }
  }

  news(s) {
    const was = this.state;
    this.state = s;
    if (document.activeElement !== this.form.address) this.form.address.value = s.page;
    this.classList.toggle("mine", s.yours);
    if (s.yours !== was.yours) {
      this.sized = "";
      this.fit();
      if (s.yours) {
        this.sized = "new";
        this.send();
        say(s.asks ? `Sign in to ${s.host}. ${this.name} can't see this while you have control.` : `You have control of ${this.name}'s browser.`);
      }
    }
    this.paint();
  }

  frame(meta, blob) {
    this.fresh = false;
    return super.frame(meta, blob).then(() => this.over.hidden || this.paint());
  }

  paint() {
    const { state: s } = this;
    const on = !!app.live?.site;
    const html = !on || s.dead ? `<p>The browser is closed. ${esc(this.name)} opens it again when it needs it.</p>` : !this.drawn ? `<div class="meter busy"><span style="width:30%"></span></div>` : "";
    if (this.over.dataset.html !== html) {
      this.over.dataset.html = html;
      this.over.innerHTML = html;
    }
    this.over.hidden = !html;
    this.classList.toggle("blank", !!html);
    const host = this.querySelector(".ps-host");
    const name = s.host ? `<span class="ps-lock${s.safe ? "" : " bad"}" title="${s.safe ? "The connection is secure" : "Not secure"}">${icon(icons.lock)}</span>${s.safe ? "" : `<span class="ps-bad">Not secure</span> `}<b><bdi dir="ltr">${odd(s.host)}</bdi></b>` : "";
    if (host.innerHTML !== name) host.innerHTML = name;
    const take = this.querySelector(".ps-take");
    take.textContent = this.mine ? "Hand Back" : "Take Control";
    take.classList.toggle("blue", this.mine);
    take.hidden = !on || s.dead;
    this.tell();
  }

  tell() {
    const { state: s } = this;
    const who = esc(this.name);
    const site = `<b>${odd(s.host || "")}</b>`;
    const parts = [];
    if (s.box) parts.push(`<span>The page says: ${odd(s.box.text)}</span>${s.box.type === "alert" ? "" : `<button type="button" class="btn small" data-pv="no">Cancel</button>`}<button type="button" class="btn small blue" data-pv="ok">OK</button>`);
    else if (s.yours && s.shows) parts.push(`<span class="danger">This page shows something you typed in private. Go to another page before you hand it back, or let ${who} see it.</span><button type="button" class="btn small" data-pv="anyway">Let ${who} See It</button>`);
    else if (s.yours && s.blind) parts.push(`<span class="danger">Typing is off here, because an agent could have made this page.${s.blind === "ask" ? " If you have an account here, type its address above yourself." : ""}</span>${s.asks ? `<button type="button" class="btn small" data-pv="skip">Not Now</button>` : ""}`);
    else if (s.yours && s.held) parts.push(`<span class="danger">The page went to ${site}. Check the name, then click in the page to go on.</span>`);
    else if (s.yours) {
      const warn = [!s.safe && s.host && "This page isn't secure, so others on your network could read what you type.", s.odd && "The address has letters that can look like other ones.", s.fresh && `You haven't signed in here with mun before${s.given ? "" : `, and ${who} picked this address, not you`}. Check the name.`].filter(Boolean).join(" ");
      parts.push(`<span>${s.asks ? `Do what ${site} asks, then press Hand Back.` : "You have control."} ${who} can't see this page until then.${warn ? ` <span class="danger">${warn}</span>` : ""}</span>${s.asks ? `<button type="button" class="btn small" data-pv="skip">Not Now</button>` : ""}`);
    } else if (s.said && !this.hushed.has(s.said)) parts.push(`<span>${odd(s.said)}</span><button type="button" class="pv-x" data-pv="hush" data-what="${esc(s.said)}" title="Hide" aria-label="Hide">×</button>`);
    else if (s.signed?.length) parts.push(`<span>${who} can use your sign-in on ${s.signed.map((h) => `<b>${odd(h)}</b>`).join(", ")}</span><button type="button" class="btn small" data-pv="forget">Forget Sign-In</button>`);
    const html = parts.join("");
    this.told.classList.toggle("calm", !s.box && !s.held && !s.shows && !(s.yours && (s.fresh || !s.safe || s.odd)));
    if (this.told.dataset.html === html) return;
    this.told.dataset.html = html;
    this.told.innerHTML = html;
    this.told.hidden = !html;
  }

  async click(ev) {
    const el = ev.target.closest("[data-pv]");
    if (!el) return;
    const act = el.dataset.pv;
    try {
      if (act === "close") {
        hideSite(this.who);
        document.getElementById("site-btn")?.focus();
      } else if (act === "back") this.push({ k: "back" });
      else if (act === "again") await api("POST", `${this.url}/reload`);
      else if (act === "hush") this.hushed.add(el.dataset.what), this.tell();
      else if (act === "ok" || act === "no") await api("POST", `${this.url}/reply`, { ok: act === "ok" });
      else if (["take", "skip", "anyway"].includes(act)) {
        const on = act === "take" && !this.mine;
        el.disabled = true;
        await api("POST", `${this.url}/control`, { on, no: act === "skip", anyway: act === "anyway" });
        el.disabled = false;
        if (on && !touch.matches) this.keys.focus({ preventScroll: true });
      } else if (act === "forget") {
        el.disabled = true;
        await api("DELETE", this.url);
        hideSite(this.who);
        toast("Forgotten. The site can still list it under your devices, and you can sign out there too.");
      }
    } catch (err) {
      el.disabled = false;
      toast(err.message);
    }
  }

  push(e) {
    if (this.mine) super.push(e);
  }

  key(ev, down, mods) {
    if (!this.mine) return;
    if (ev.key === "Escape" && ev.shiftKey) return down && (ev.stopPropagation(), this.querySelector('[data-pv="take"]').focus());
    super.key(ev, down, mods);
  }
}

customElements.define("mun-site", Site);
