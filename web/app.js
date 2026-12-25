import * as lines from "./lines.js";
import { token, api, app, names } from "./state.js";
import { $, span, since, esc } from "./text.js";
import { toast, main, atEnd, render } from "./draw.js";
import { showRequest } from "./sheet.js";
import { fit, tray } from "./composer.js";
import { loadPlugins } from "./plug.js";
import { loads, pile, onEvent } from "./live.js";
import "./input/click.js";
import "./input/keyboard.js";
import "./input/change.js";
import "./input/submit.js";
import "./input/composer.js";
import "./input/screen.js";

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

window.addEventListener("hashchange", () => app.settings && render());
boot().catch((e) => (main.innerHTML = `<div class="page"><div class="empty"><h2>mun isn't reachable</h2><div>${esc(e.message)}</div></div></div>`));
