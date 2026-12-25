import * as lines from "./lines.js";
import { token, api, app, names } from "./state.js";
import { $, span, since, long, esc } from "./text.js";
import { toast, main, atEnd, render } from "./draw.js";
import { showRequest } from "./sheet.js";
import { fit, tray, pickMention, showMention, hideMention, attach } from "./composer.js";
import { loadPlugins } from "./plug.js";
import { loads, pile, onEvent } from "./live.js";
import "./input/click.js";
import "./input/keyboard.js";
import "./input/change.js";
import "./input/submit.js";

function connect(on) {
  return new Promise((ok, fail) => {
    const src = new EventSource(`/api/events?token=${token}`);
    let open = false;
    src.onopen = () => {
      open = true;
      ok(src);
    };
    src.onmessage = (m) => on(JSON.parse(m.data));
    src.onerror = () => {
      src.close();
      open ? setTimeout(again, 2000) : api("GET", "/api/state").then(() => fail(new Error("mun isn't answering.")), fail);
    };
  });
}

// one failed try after sleep or a restart left the window frozen on old news
async function again() {
  try {
    await boot();
  } catch (err) {
    if (err.message === "Reload the page.") return toast(err.message);
    setTimeout(again, 2000);
  }
}

async function boot() {
  const early = [];
  let hear = (p) => early.push(p);
  const src = await connect((p) => hear(p));
  const s = await api("GET", "/api/state").catch((err) => {
    src.close();
    throw err;
  });
  Object.assign(app, s);
  app.routing.clear();
  lines.forget();
  Object.assign(names, s.names);
  await loadPlugins();
  const form = $(".composer form", main);
  const was = form && { text: form.text.value, to: form.to?.value, tray: app.tray, top: atEnd() ? null : main.scrollTop };
  render();
  const now = $(".composer form", main);
  if (was && now) {
    now.text.value = was.text;
    fit(now.text);
    if (now.to && [...now.to.options].some((o) => o.value === was.to)) {
      now.to.value = was.to;
      now.to.dispatchEvent(new Event("change", { bubbles: true }));
    }
    app.tray = was.tray;
    const box = $(".tray", now);
    if (box) box.innerHTML = tray();
    if (was.top !== null) main.scrollTop = was.top;
  }
  showRequest();
  hear = (p) => (loads ? pile.push(p) : onEvent(p));
  early.forEach(onEvent);
  if (Object.values(app.clis).some((c) => c.status === "unknown")) api("POST", "/api/clis").catch(() => {});
}

setInterval(() => {
  for (const el of document.querySelectorAll("[data-until]")) {
    const ms = el.dataset.until - Date.now();
    el.textContent = ms > 0 ? span(ms) : "now";
  }
  for (const el of document.querySelectorAll("[data-since]")) el.textContent = span(Date.now() - el.dataset.since);
  for (const el of document.querySelectorAll("[data-at]")) {
    const text = since(Number(el.dataset.at));
    if (el.textContent !== text) el.textContent = text;
  }
}, 1000);

document.addEventListener("mousedown", (ev) => {
  const row = ev.target.closest(".mention-row");
  if (!row) return;
  ev.preventDefault();
  pickMention(Number(row.dataset.mention));
});
document.addEventListener("click", (ev) => ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("keyup", (ev) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key) && ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("focusout", (ev) => ev.target.matches?.(".composer textarea") && hideMention(ev.target.form));

addEventListener("resize", () => fit());
new ResizeObserver(() => document.body.style.setProperty("--bar", `${main.offsetWidth - main.clientWidth}px`)).observe(main);

document.addEventListener("paste", (ev) => {
  if (!ev.target.matches(".composer textarea")) return;
  if (ev.clipboardData.files.length) {
    ev.preventDefault();
    return attach(ev.target.form, [...ev.clipboardData.files]);
  }
  const text = ev.clipboardData.getData("text");
  if (!long(text)) return;
  ev.preventDefault();
  app.tray.push({ kind: "paste", text });
  $(".tray", ev.target.form).innerHTML = tray();
});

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

document.addEventListener("dragover", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.types.includes("Files")) return;
  ev.preventDefault();
  form.classList.add("drop");
});

document.addEventListener("dragleave", (ev) => {
  if (!ev.relatedTarget) $(".composer form", main)?.classList.remove("drop");
});

document.addEventListener("drop", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  form.classList.remove("drop");
  attach(form, [...ev.dataTransfer.files]);
});

window.addEventListener("hashchange", () => app.settings && render());
boot().catch((e) => (main.innerHTML = `<div class="page"><div class="empty"><h2>mun isn't reachable</h2><div>${esc(e.message)}</div></div></div>`));
