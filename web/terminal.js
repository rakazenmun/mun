import { asking, focusAsk } from "./ask.js";
import { agentById, api, app } from "./state.js";
import { $, aria } from "./text.js";
import { main, say } from "./draw.js";
import { fit, tray } from "./composer.js";
import { focusPage } from "./focus.js";
import { quote } from "./shell/text.js";

const inApp = !!window.mun?.shell;
const from = inApp ? "mun-shell://app" : location.origin;
const colors = ["card", "panel", "ink", "ink2", "line", "fill", "blue", "on-blue", "focus", "orange"];

export const canTerm = () => inApp || !app.shell.why;

const keyOf = (id) => `mun-term-${id}`;
const kept = (id) => {
  try {
    return JSON.parse(localStorage.getItem(keyOf(id))) || {};
  } catch {
    return {};
  }
};
const keep = (id, more) => localStorage.setItem(keyOf(id), JSON.stringify({ ...kept(id), ...more }));
const small = matchMedia("(max-width: 900px)");
let want = "";

export const termOpen = (id) => want === id || (!small.matches && kept(id).open === true);

const view = () => $("mun-term", main);

const mark = () => {
  const b = document.getElementById("term-btn");
  b?.setAttribute("aria-pressed", !!view());
  b?.classList.toggle("on", !!view());
};

export function showTerm(id, focus = want === id) {
  want = "";
  keep(id, { open: true });
  if (view()) return;
  const split = $(".split", main);
  split.insertAdjacentHTML("beforeend", `<mun-term data-agent="${id}" ${focus ? "data-focus" : ""}></mun-term>`);
  split.classList.add("has-term");
  mark();
}

export function hideTerm(id) {
  keep(id, { open: false });
  view()?.remove();
  $(".split", main)?.classList.remove("has-term");
  mark();
  focusPage();
}

export const flipTerm = (id) => (view() ? hideTerm(id) : showTerm(id, true));

export function pressTerm(id) {
  if (app.view !== `agent/${id}`) {
    keep(id, { open: true });
    want = id;
    location.hash = `#/agent/${id}`;
    return;
  }
  flipTerm(id);
}

function look() {
  const css = getComputedStyle(document.documentElement);
  const spot = document.createElement("i");
  document.body.append(spot);
  const vars = { "--mono": css.getPropertyValue("--mono"), "--font": css.getPropertyValue("--font"), "--text": css.getPropertyValue("--text") };
  for (const c of colors) {
    spot.style.color = `var(--${c})`;
    vars[`--${c}`] = getComputedStyle(spot).color;
  }
  spot.style.cssText = "background: var(--card); color: color(from var(--card) xyz-d65 y y y)";
  const [, y] = /xyz-d65 ([\d.e-]+)/.exec(getComputedStyle(spot).color) || [0, 1];
  spot.remove();
  return { vars, isDark: Number(y) < 0.18, size: 12.5 * (Number(vars["--text"]) || 1) };
}

const LATE = 10000;

class Term extends HTMLElement {
  connectedCallback() {
    const id = this.dataset.agent;
    this.innerHTML = `<iframe ${aria("Terminal")} title="Terminal" src="${inApp ? from : ""}/shell/index.html?from=${encodeURIComponent(location.origin)}"></iframe>`;
    this.frame = this.firstChild;
    this.late = setTimeout(() => this.stuck(id), LATE);
    this.frame.onload = () => {
      clearTimeout(this.late);
      this.late = setTimeout(() => this.up || this.stuck(id), 1000);
    };
    this.hear = (ev) => ev.source === this.frame.contentWindow && ev.origin === from && this.heard(id, ev.data);
    addEventListener("message", this.hear);
    const bars = { "--head": $(".head.sticky", main), "--saves": document.getElementById("saves") };
    this.top = new ResizeObserver(() => Object.entries(bars).forEach(([k, el]) => this.style.setProperty(k, `${el.offsetHeight}px`)));
    Object.values(bars).forEach((el) => this.top.observe(el));
    this.dark = matchMedia("(prefers-color-scheme: dark)");
    this.paint = () => this.tell({ op: "look", ...look() });
    this.dark.addEventListener("change", this.paint);
    this.links = new MutationObserver(() => setTimeout(this.paint, 50));
    this.links.observe(document.head, { childList: true, attributes: true, subtree: true });
    document.head.addEventListener("load", this.paint, true);
    this.asks = new MutationObserver(() => this.tell({ op: "ask", on: !!asking() }));
    this.asks.observe(document.documentElement, { childList: true });
  }

  disconnectedCallback() {
    clearTimeout(this.late);
    removeEventListener("message", this.hear);
    this.top.disconnect();
    this.links.disconnect();
    this.asks.disconnect();
    this.dark.removeEventListener("change", this.paint);
    document.head.removeEventListener("load", this.paint, true);
  }

  stuck(id) {
    this.insertAdjacentHTML("beforeend", `<div class="empty" role="alert"><h2>The terminal didn't open</h2><div>If you start mun with npm start, run npm install in its folder and start it again.</div><button type="button" class="btn">Close</button></div>`);
    this.lastChild.lastChild.onclick = () => hideTerm(id);
  }

  tell(x) {
    this.frame.contentWindow?.postMessage(x, from);
  }

  focus() {
    this.frame.focus();
    this.tell({ op: "focus" });
  }

  async key() {
    return inApp ? {} : api("POST", "/api/shell").catch((err) => ({ error: err.message }));
  }

  async heard(id, x) {
    if (x.op === "ready") {
      this.up = true;
      clearTimeout(this.late);
      $(".empty", this)?.remove();
      const focus = "focus" in this.dataset;
      if (focus) this.frame.focus();
      this.tell({ op: "open", agent: id, at: kept(id).at, look: look(), focus, ...(await this.key()) });
    }
    if (x.op === "key") this.tell({ op: "key", ...(await this.key()) });
    if (x.op === "at") keep(id, { at: x.id });
    if (x.op === "hide") hideTerm(id);
    if (x.op === "add") this.add(id, x.text);
    if (x.op === "answer" && asking()) focusAsk();
    if (x.op === "press") document.body.dispatchEvent(new KeyboardEvent("keydown", { ...x.key, bubbles: true, cancelable: true }));
  }

  add(id, text) {
    const form = $(".composer form", main);
    if (!text || !form) return;
    app.tray.push({ kind: "paste", name: "Terminal", lines: text.split("\n").length, text: quote(text, "my terminal in your folder") });
    $(".tray", form).innerHTML = tray();
    say(`Added to your message to ${agentById(id).name}`);
    if (getComputedStyle(this).position === "fixed") hideTerm(id);
    form.text.focus();
    fit(form.text);
  }
}

customElements.define("mun-term", Term);

