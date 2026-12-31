import { esc } from "./text.js";

// the frame has no scripts and no way to the internet, and mun only reads where things are in it
const RULES = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
const LOOK = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { background: var(--desk); color-scheme: light; scrollbar-color: var(--soft) var(--desk); }
body { margin: 0; font: 14px/1.5 Arial, Helvetica, sans-serif; color: #1f2328; -webkit-text-size-adjust: none; }
.link { color: #1d4ed8; text-decoration: underline; }
code, pre { font-family: "Courier New", ui-monospace, monospace; }
.lost { display: grid; place-items: center; min-height: 80px; padding: 8px; background: #f3f4f6; color: #57606a; border: 1px solid #d0d7de; text-align: center; }
.paper { max-width: 816px; min-height: calc(100vh - 32px); margin: 16px auto; padding: clamp(20px, 9%, 84px); background: #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.16); font-size: 14.6px; overflow-wrap: anywhere; }
.paper > :first-child { margin-top: 0; }
.paper h1, .paper h2, .paper h3, .paper h4, .paper h5, .paper h6 { margin: 1.3em 0 0.45em; line-height: 1.25; font-weight: bold; }
.paper h1 { font-size: 1.9em; } .paper h2 { font-size: 1.4em; } .paper h3 { font-size: 1.15em; } .paper h4, .paper h5, .paper h6 { font-size: 1em; }
.paper p { margin: 0 0 0.75em; min-height: 1em; }
.paper ul, .paper ol { margin: 0 0 0.75em; padding-left: 1.7em; } .paper li { margin: 0.2em 0; } .paper li ul, .paper li ol { margin: 0; }
.paper blockquote { margin: 0.8em 0; padding-left: 14px; border-left: 3px solid #bcd0fa; }
.paper pre { margin: 0.8em 0; padding: 10px 12px; background: #f3f4f6; white-space: pre-wrap; font-size: 0.88em; }
.paper code { padding: 1px 4px; background: #f3f4f6; font-size: 0.92em; }
.paper hr { border: 0; border-top: 1px solid #d0d7de; margin: 1.3em 0; }
.paper img { display: block; max-width: 100%; height: auto; margin: 0.8em 0; }
.paper .cut { margin: 2em calc(-1 * clamp(20px, 9%, 84px)); height: 14px; background: var(--desk); }
.wide { overflow-x: auto; margin: 0.8em 0; }
.paper table { border-collapse: collapse; width: 100%; font-size: 0.92em; }
.paper td { padding: 6px 8px; border: solid #d0d7de; border-width: 1px 0; vertical-align: top; }
.paper .head tr:first-child td { font-weight: bold; background: #f3f4f6; }
.sheet table { border-collapse: separate; border-spacing: 0; table-layout: fixed; background: #fff; font-size: 13.5px; line-height: 1.35; }
.sheet td, .sheet th { height: 22px; padding: 2px 6px; border: solid #e2e5e9; border-width: 0 1px 1px 0; overflow: hidden; white-space: nowrap; vertical-align: middle; }
.sheet td { text-overflow: ellipsis; }
.sheet th { position: sticky; background: #f3f4f6; color: #57606a; font-weight: normal; font-size: 12px; text-align: center; }
.sheet thead th { top: 0; z-index: 2; } .sheet tbody th { left: 0; z-index: 1; } .sheet thead th:first-child { left: 0; z-index: 3; }
.sheet .err { color: #b91c1c; }
figure { margin: 16px auto; padding: 0 16px; max-width: 1100px; }
.slide { position: relative; width: 100%; overflow: hidden; background: #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.16); container-type: inline-size; line-height: 1.17; }
figcaption { display: flex; gap: 12px; padding: 6px 2px 0; color: var(--soft); font-size: 12px; } figcaption span { flex: 1; }
.box { position: absolute; } .box.text { display: flex; flex-direction: column; } .box img { position: absolute; } .box:has(> img) { overflow: hidden; }
.box p { position: relative; margin: 0; white-space: pre-wrap; overflow-wrap: break-word; } .box i { position: absolute; font-style: normal; }
.box table { width: 100%; height: 100%; border-collapse: collapse; table-layout: fixed; } .box td { vertical-align: middle; }
@media print { figure { break-inside: avoid; } }`;

class Doc extends HTMLElement {
  // got is what the server drew: {kind, html, tabs, more}. says false when a newer one took its place before it was there
  show(got, name) {
    this.late?.(false);
    const old = this.frame?.contentDocument;
    const same = this.name === name;
    const [top, left] = same && old ? [old.documentElement.scrollTop, old.documentElement.scrollLeft] : [0, 0];
    this.tab = same && got.tabs?.[this.tab] ? this.tab : 0;
    this.name = name;
    this.classList.add("doc-view");
    const frame = Object.assign(document.createElement("iframe"), { title: name, tabIndex: 0 });
    frame.setAttribute("sandbox", "allow-same-origin");
    const tint = getComputedStyle(this);
    const [desk, soft] = ["--panel", "--ink2"].map((k) => tint.getPropertyValue(k).trim().replace(/[<>;{}]/g, ""));
    frame.srcdoc = `<!doctype html><html lang=""><head><meta http-equiv="Content-Security-Policy" content="${RULES}"><title>${esc(name)}</title><style>:root { --desk: ${desk}; --soft: ${soft}; }${LOOK}</style></head><body>${got.html}</body></html>`;
    const tabs = got.tabs?.length > 1 ? `<div class="doc-tabs" role="tablist" aria-label="Sheets">${got.tabs.map((t, i) => `<button type="button" role="tab" data-tab="${i}" aria-selected="${i === this.tab}">${esc(t)}</button>`).join("")}</div>` : "";
    this.replaceChildren(frame);
    this.insertAdjacentHTML("beforeend", `${got.more ? `<div class="doc-more">This is the start of it. The file is longer.</div>` : ""}${tabs}`);
    this.frame = frame;
    this.onclick = (ev) => ev.target.dataset.tab && this.turn(Number(ev.target.dataset.tab));
    return new Promise((done) => {
      this.late = done;
      frame.onload = () => {
        const page = frame.contentDocument;
        this.turn(this.tab);
        page.documentElement.scrollTo(left, top);
        // keys pressed in the document still reach mun
        for (const k of ["keydown", "keyup"]) page.addEventListener(k, (ev) => this.dispatchEvent(new KeyboardEvent(k, ev)) || ev.preventDefault());
        for (const k of ["pointermove", "pointerleave", "click"]) page.addEventListener(k, (ev) => this.dispatchEvent(new CustomEvent(`doc-${k}`, { detail: this.partAt(ev.target) })));
        page.addEventListener("scroll", () => this.dispatchEvent(new CustomEvent("doc-scroll")));
        done(true);
      };
    });
  }

  turn(n) {
    this.tab = n;
    this.frame.contentDocument.querySelectorAll(".sheet").forEach((s, i) => (s.hidden = i !== n));
    this.querySelectorAll("[data-tab]").forEach((b, i) => b.setAttribute("aria-selected", i === n));
    this.dispatchEvent(new CustomEvent("doc-scroll"));
  }

  partAt = (el) => el?.closest?.("[data-at]") || null;

  get parts() {
    return [...this.frame.contentDocument.querySelectorAll("[data-at]")].filter((el) => el.offsetParent && el.textContent.trim());
  }

  rect(el) {
    const r = el.getBoundingClientRect();
    return { x: r.x + this.offsetLeft, y: r.y + this.offsetTop, w: r.width, h: r.height };
  }
}

// a file in one of an agent's repos goes by repo:path to the page panel
export const spotOf = (path) => path.replace(/^([\w.-]+):\//, "$1:");

export const isDoc = (name) => /\.(docx|xlsx|pptx)$/i.test(name);

customElements.define("mun-doc", Doc);
