const root = document.documentElement;
const box = {
  all: "initial", display: "block", position: "fixed", inset: "0", width: "100%", height: "100%",
  "backdrop-filter": "blur(14px)",
};
const page = { zoom: "1", display: "block", "content-visibility": "visible", animation: "none", transition: "none" };
const own = document.styleSheets[0];
const dark = [...own.cssRules].find((r) => /prefers-color-scheme/.test(r.media?.mediaText)).media;
const usual = dark.mediaText;
let open = null;
let off = [];

const pin = (el, css) => Object.entries(css).forEach(([k, v]) => el.style.setProperty(k, v, "important"));

export function bare(on) {
  for (const s of off) s.disabled = false;
  off = [];
  dark.mediaText = usual;
  root.style.removeProperty("color-scheme");
  if (!on) return;
  const scheme = getComputedStyle(root).colorScheme;
  off = [...document.styleSheets].filter((s) => s !== own && !s.disabled);
  for (const s of off) s.disabled = true;
  if (!/^(light|dark)$/.test(scheme)) return;
  dark.mediaText = scheme === "dark" ? "all" : "not all";
  pin(root, { "color-scheme": scheme });
}

export const asking = () => open?.id;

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
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="ask"><div class="veil"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ask-title" tabindex="-1">${html}</div></div></body></html>`);
  doc.close();
  frame.title = doc.title = doc.querySelector("h2").textContent;
  for (const k in hear) doc.addEventListener(k, hear[k]);
  doc.addEventListener("keydown", (ev) => ev.repeat && ev.key === "Enter" && ev.preventDefault());
  const row = doc.querySelector(".actions");
  row.inert = true;
  setTimeout(() => (row.inert = false), 500);
  frame.showPopover();
  if (take) focusAsk();
}

export function focusAsk() {
  document.body.inert = true;
  open.frame.focus();
  open.frame.contentDocument.querySelector(".sheet").focus();
}

export function closeAsk() {
  open.frame.remove();
  open = null;
  document.body.inert = false;
  for (const k in page) root.style.removeProperty(k);
}
