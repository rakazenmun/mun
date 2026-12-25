import { api, app } from "../state.js";
import { $ } from "../text.js";
import { toast } from "../draw.js";

const screenAt = (ev) => {
  const img = ev.target.closest(".screen.held img");
  if (!img) return null;
  const r = img.getBoundingClientRect();
  return { x: Math.round(((ev.clientX - r.left) / r.width) * 1280), y: Math.round(((ev.clientY - r.top) / r.height) * 800) };
};
const sendScreen = (b) => api("POST", `/api/agents/${app.view.split("/")[1]}/screen/input`, b).catch((e) => toast(e.message));
const keysyms = { Enter: "Return", Backspace: "BackSpace", Escape: "Escape", Tab: "Tab", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Delete: "Delete", Home: "Home", End: "End", PageUp: "Prior", PageDown: "Next", " ": "space" };

document.addEventListener("mousedown", (ev) => {
  const at = screenAt(ev);
  if (!at) return;
  ev.preventDefault();
  ev.target.closest(".screen").focus();
  sendScreen({ type: "click", ...at, button: ev.button, double: ev.detail === 2 });
});

document.addEventListener("contextmenu", (ev) => {
  if (screenAt(ev)) ev.preventDefault();
});

document.addEventListener("keydown", (ev) => {
  if (!ev.target.matches?.(".screen.held")) return;
  if (ev.key === "Escape" && ev.shiftKey) return $('[data-act="screen"]', ev.target.closest(".box")).focus();
  ev.preventDefault();
  let k = keysyms[ev.key] || (ev.key.length === 1 ? ev.key : null);
  if (!k) return;
  if (ev.key.length === 1 && !/^\w$/.test(ev.key)) k = `0x${ev.key.codePointAt(0).toString(16)}`;
  const mods = [ev.ctrlKey && "ctrl", ev.altKey && "alt", ev.metaKey && "super"].filter(Boolean);
  sendScreen({ type: "key", key: [...mods, k].join("+") });
});
