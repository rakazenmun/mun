const root = document.documentElement;
const box = {
  all: "initial", display: "block", position: "fixed", inset: "0", width: "100%", height: "100%",
  "backdrop-filter": "blur(14px)",
};
const page = { zoom: "1", display: "block", "content-visibility": "visible", animation: "none", transition: "none" };
const [own, phone] = document.styleSheets;
const dark = [...own.cssRules].find((r) => /prefers-color-scheme/.test(r.media?.mediaText)).media;
const usual = dark.mediaText;
let open = null;
let off = [];
let away = !document.hasFocus();
let timer;
let room = [0, 0];

const pin = (el, css) => Object.entries(css).forEach(([k, v]) => el.style.setProperty(k, v, "important"));

export function bare(on) {
  for (const s of off) s.disabled = false;
  off = [];
  dark.mediaText = usual;
  root.style.removeProperty("color-scheme");
  if (!on) return;
  const scheme = getComputedStyle(root).colorScheme;
  off = [...document.styleSheets].filter((s) => ![own, phone].includes(s) && !s.disabled);
  for (const s of off) s.disabled = true;
  if (!/^(light|dark)$/.test(scheme)) return;
  dark.mediaText = scheme === "dark" ? "all" : "not all";
  pin(root, { "color-scheme": scheme });
}

export const asking = () => open?.id;
export const askDoc = () => open.frame.contentDocument;

export function rest() {
  const doc = askDoc();
  const row = doc.querySelector(".actions");
  const on = row.contains(doc.activeElement) && doc.activeElement;
  row.inert = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    row.inert = false;
    if (on && doc.activeElement === doc.body) on.focus();
  }, 500);
}

// the click that brings mun to the front landed on Allow
function watch(win) {
  win.addEventListener("blur", () => setTimeout(() => (away ||= !document.hasFocus())));
  win.addEventListener("focus", () => {
    if (away && open) rest();
    away = false;
  });
}
watch(window);

export function roomFor(top, low) {
  room = [top, low];
  if (open) pin(open.frame, { top: `${top}px`, height: `calc(100% - ${top + low}px)` });
}

export function openAsk(id, html, hear, take) {
  const frame = document.createElement("iframe");
  const scheme = getComputedStyle(root).colorScheme;
  open = { id, frame };
  frame.id = "ask";
  frame.popover = "manual";
  pin(frame, { ...box, "color-scheme": scheme });
  pin(root, page);
  root.append(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/phone.css" media="${phone.media.mediaText}"></head><body class="ask"><div class="veil"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ask-title" tabindex="-1">${html}</div></div></body></html>`);
  doc.close();
  frame.title = doc.title = doc.querySelector("h2").textContent;
  doc.addEventListener("keydown", (ev) => ev.repeat && ev.key === "Enter" && ev.preventDefault());
  watch(frame.contentWindow);
  rest();
  for (const k in hear) doc.addEventListener(k, hear[k]);
  frame.showPopover();
  roomFor(...room);
  if (take) focusAsk();
}

export function focusAsk() {
  document.body.inert = true;
  open.frame.focus();
  open.frame.contentDocument.querySelector(".sheet").focus();
}

export function closeAsk() {
  clearTimeout(timer);
  open.frame.remove();
  open = null;
  document.body.inert = false;
  for (const k in page) root.style.removeProperty(k);
}
