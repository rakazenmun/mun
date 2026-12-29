import { main, jumped } from "./draw.js";
import { touch } from "./phone.js";

const REST = 500;
const risky = `:is(button, a)[data-act]:is(${["stop", "pause", "resume", "all", "offer", "said-drop", "drop-rule", "drop-kind", "undo", "rollback", "merge", "retry", "goal-again", "race-keep", "race-undo", "race-stop", "race-retry", "race-test", "mg-keep", "line-more", "mg-drop", "mg-pick", "mg-again", "mg-leave", "mg-stop", "drop-task", "move-task", "guide-turn", "guide-drop", "pull", "forget"].map((a) => `[data-act="${a}"]`).join()})`;
const spots = new Map();
let shown = 0;

// an ask answers only to a press on a button that has been in the same place for a while
export function steady(doc, sheet, row, calmFor = REST) {
  const { defaultView: win } = doc;
  let spot = "";
  let since = Infinity;
  let last = 0;
  let down = null;
  const place = () => {
    const a = sheet.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    return [a.top, a.left, a.width, a.height, b.top + sheet.scrollTop, b.left, b.width, b.height, win.innerHeight].map(Math.round).join();
  };
  const calm = () => {
    const now = performance.now();
    const at = place();
    if (at !== spot || now - last > 400 || doc.readyState !== "complete") since = now;
    spot = at;
    last = now;
    return now - since >= calmFor;
  };
  let on = null;
  const shut = (yes) => {
    if (yes) on = row.contains(doc.activeElement) ? doc.activeElement : null;
    row.inert = yes;
    if (!yes && on && doc.activeElement === doc.body) on.focus();
  };
  const back = () => {
    since = performance.now();
    if (!row.inert) shut(true);
  };
  shut(true);
  document.addEventListener("visibilitychange", back);
  const timer = win.setInterval(() => {
    if (!row.isConnected) return;
    const open = calm() && !row.dataset.sent;
    if (row.inert === open) shut(!open);
    if (open) calmFor = REST;
  }, 50);
  win.addEventListener("pagehide", () => {
    win.clearInterval(timer);
    document.removeEventListener("visibilitychange", back);
  });
  doc.addEventListener("pointerdown", (ev) => {
    const still = calm();
    down = still ? ev.target.closest("button") : null;
    if (!still) since = performance.now();
  }, true);
  doc.addEventListener("click", (ev) => {
    const el = ev.target.closest(".actions button");
    if (el && ev.isTrusted && !(calm() && (!ev.detail || down === el))) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
    down = null;
  }, true);
  return back;
}

const keyOf = (el) => JSON.stringify(el.dataset);

function note() {
  const now = Date.now();
  if (now - shown > 1000) spots.clear();
  shown = now;
  if (!touch.matches || document.hidden) return;
  const seen = new Set();
  for (const el of main.querySelectorAll(risky)) {
    const key = keyOf(el);
    const { left, top } = el.getBoundingClientRect();
    const deep = top + main.scrollTop;
    const old = spots.get(key);
    const same = old && Math.abs(old.left - left) < 6 && (Math.abs(old.top - top) < 6 || (Math.abs(old.deep - deep) < 6 && now - jumped > REST));
    seen.add(key);
    spots.set(key, { left, top, deep, since: same ? old.since : now });
  }
  for (const key of spots.keys()) if (!seen.has(key)) spots.delete(key);
}

setInterval(note, 100);
document.addEventListener("click", (ev) => {
  const el = touch.matches && ev.detail && ev.target.closest?.(risky);
  if (!el || !main.contains(el)) return;
  note();
  const at = spots.get(keyOf(el));
  if (at && Date.now() - at.since >= REST) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, true);
