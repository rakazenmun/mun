export const touch = matchMedia("(pointer: coarse)");
export const small = matchMedia("(max-width: 700px), (max-height: 500px) and (pointer: coarse)");
// an iPad says it is a Mac
export const apple = /iPhone|iPad/.test(navigator.userAgent) || (/^Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
export const phone = apple || /Android/.test(navigator.userAgent);
const view = window.visualViewport;
const root = document.documentElement;
const tall = new Map();
export const room = { top: 0, low: 0 };
let was = "";

const writes = (el) => el?.matches("textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file])");
const busy = () => !!(writes(document.activeElement) || writes(document.activeElement?.contentDocument?.activeElement));

// iphones lay the keyboard over the page and only tell this about it
function look() {
  if (!touch.matches || view.scale > 1.01) return;
  const full = root.clientHeight;
  const over = full - view.height;
  const top = over > 120 ? Math.max(0, Math.round(view.offsetTop)) : 0;
  const low = over > 120 ? Math.max(0, Math.round(over - view.offsetTop)) : 0;
  const high = full - top - low;
  tall.set(innerWidth, Math.max(tall.get(innerWidth) || 0, high));
  const typing = busy() && tall.get(innerWidth) - high > 120 && high < 480;
  const now = `${top} ${low} ${typing}`;
  if (now === was) return;
  was = now;
  root.style.setProperty("--top", `${top}px`);
  root.style.setProperty("--low", `${low}px`);
  document.body.classList.toggle("typing", typing);
  Object.assign(room, { top, low });
  dispatchEvent(new Event("resize"));
  if (top + low === 0) return;
  const at = document.activeElement;
  const el = at?.contentDocument?.activeElement || at;
  if (el.closest(".sheet, form:not(.composer form)")) el.scrollIntoView({ block: "nearest" });
}

if (view) {
  view.addEventListener("resize", look);
  view.addEventListener("scroll", look);
  document.addEventListener("focusin", () => setTimeout(look, 50));
  document.addEventListener("focusout", () => setTimeout(look, 50));
}
