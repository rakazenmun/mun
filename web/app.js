import { asking, focusAsk } from "./ask.js";
import * as lines from "./lines.js";
import { pickRow, picksOf, broughtText } from "./bring.js";
import { token, api, app, names, agentById, PAGE } from "./state.js";
import { $, span, since, long, esc } from "./text.js";
import { toast, main, atEnd, render, sheet, palKey } from "./draw.js";
import { typing, tab } from "./focus.js";
import { showRequest, showErr, closeSheet } from "./sheet.js";
import { leaveFull } from "./screen.js";
import { fit, tray, ment, showMention, pickMention, hideMention, attach } from "./composer.js";
import { loading } from "./demo.js";
import { rulePart, sure } from "./pages/rules.js";
import { loadPlugins, plug, theme } from "./plug.js";
import { prSheet, fixRead } from "./sheets/pr.js";
import { showChat } from "./pages/chat.js";
import { untilRow } from "./pages/agent.js";
import { showLog } from "./pages/log.js";
import { showRun, stopPlay, showStep } from "./pages/replay.js";
import { sharePreview, gifPreview } from "./sheets/share.js";
import { loadOllama } from "./pages/local.js";
import { agentSheet, appNote, loadModels } from "./sheets/agent.js";
import { issueLook } from "./sheets/issue.js";
import { teamModel, showNeeds, teamSheet, teamNeeds } from "./sheets/team.js";
import { plugReviewSheet } from "./pages/plugins.js";
import { routerModels, signIn, mcpHtml } from "./pages/settings.js";
import { closePalette, pal, drawPalette, runPalette } from "./input/palette.js";
import { loads, pile, onEvent, refresh } from "./live.js";
import "./input/click.js";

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

document.addEventListener("focusout", async (ev) => {
  const el = ev.target;
  if (!el.matches("input.tag")) return;
  const models = app.settings.models.map((m) => ({ ...m }));
  const m = models[el.dataset.tag];
  if (!el.value.trim() || el.value.trim() === m.tag) return (el.value = m.tag);
  m.tag = el.value.trim();
  try {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { models }));
    const id = el.closest("[data-models]").dataset.models;
    loadOllama(id);
  } catch (err) {
    toast(err.message);
  }
});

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

document.addEventListener("change", (ev) => {
  if (ev.target.matches(".to select")) ev.target.previousElementSibling.previousElementSibling.textContent = ev.target.selectedOptions[0].text;
  if (ev.target.name === "pick" && ev.target.form?.dataset.form === "bring") return pickRow(ev.target);
  if (ev.target.name === "into") {
    const { title, text } = Object.fromEntries(new FormData(ev.target.form));
    return prSheet(app.pr.agent, ev.target.value, { title, text });
  }
  if (ev.target.name === "how" && ev.target.form?.dataset.form === "trigger") {
    $(".trg-poll", sheet).hidden = ev.target.value !== "poll";
    $(".trg-hook", sheet).hidden = ev.target.value !== "hook";
    return;
  }
  if (ev.target.name === "spot") {
    const row = ev.target.nextElementSibling;
    row.hidden = !!ev.target.value;
    if (!row.hidden) $("input", row).focus();
    return;
  }
  if (ev.target.name === "repeat" && ev.target.form?.dataset.form === "schedule") {
    const v = ev.target.value;
    $(".sch-time", sheet).hidden = v === "once";
    $(".sch-day", sheet).hidden = v !== "week";
    $(".sch-at", sheet).hidden = v !== "once";
    return;
  }
  if (ev.target.form?.dataset.form === "rule") return rulePart();
  if (ev.target.matches(".rule-for select")) {
    const tick = $('[name="open"]', ev.target.closest(".rule-card"));
    if (tick) tick.parentElement.hidden = !!ev.target.value;
    return;
  }
  if (ev.target.name === "tpl") return agentSheet(null, null, app.templates.find((t) => t.id === ev.target.value));
  if (ev.target.name === "keyId" && ev.target.form?.dataset.form === "router") return routerModels(ev.target.value);
  if (ev.target.id === "run") return showRun(Number(ev.target.value));
  if (ev.target.form?.dataset.form === "share") return sharePreview().catch((e) => showErr(e.message));
  if (ev.target.form?.dataset.form === "gif") return gifPreview().catch((e) => showErr(e.message));
  if (ev.target.name === "keyId" && ev.target.form?.dataset.form === "team") return teamModel(ev.target.value);
  if (ev.target.name === "model" && ev.target.form?.dataset.form === "team") return showNeeds(ev.target.form.elements.keyId.value);
  if (ev.target.name === "file" && ev.target.form?.dataset.form === "import") {
    const file = ev.target.files[0];
    if (!file) return;
    file.text().then((text) => api("POST", "/api/teams", { check: true, team: text })).then(teamSheet, (err) => showErr(err.message));
    return;
  }
  if (ev.target.name === "keyId" && $("#models", sheet)) {
    $('input[name="model"]', sheet).value = app.clis[ev.target.value] ? "default" : "";
    appNote(ev.target.value);
    if (ev.target.value) loadModels(ev.target.value);
  }
});

document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const data = Object.fromEntries(new FormData(form));
  const kind = form.dataset.form;
  if (form.elements.full) data.full = form.elements.full.checked;
  if (form.elements.screen) data.screen = form.elements.screen.checked;
  if (form.elements.plan) data.plan = form.elements.plan.checked;
  if (form.dataset.form === "agent" || form.dataset.form === "edit") data.mcp = [...form.querySelectorAll('input[name="mcp"]:checked')].map((i) => i.value);
  if (form.elements.lead) data.lead = form.elements.lead.checked;
  // a slow save closed whatever the user had opened since
  const shut = () => form.isConnected && closeSheet();
  try {
    if (kind === "try") {
      $(".err", form).hidden = true;
      form.querySelector("button").disabled = true;
      const a = await api("POST", "/api/try", data).finally(() => (form.querySelector("button").disabled = false));
      await refresh();
      location.hash = `#/agent/${a.id}`;
      render();
    } else if (kind === "github") {
      await api("POST", "/api/github", data);
      if (form.isConnected) await app.next();
    } else if (kind === "pr-fix") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await fixRead(app.live.id, new FormData(form).getAll("ids")).finally(() => (go.disabled = false));
    } else if (kind === "pr-go") {
      await api("POST", `/api/agents/${app.fix.agent}/pr/fix`, { id: app.fix.id });
      shut();
    } else if (kind === "pr-take") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", `/api/agents/${app.pr.agent}/pr/take`, { id: app.pr.id }).finally(() => (go.disabled = false));
      shut();
    } else if (kind === "issue") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await issueLook(data.link).finally(() => (go.disabled = false));
    } else if (kind === "issue-go") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      const a = await api("POST", "/api/issues/start", { ...data, project: app.project }).finally(() => (go.disabled = false));
      if (a.old) {
        form.elements.old.value = "1";
        go.textContent = "Start Anyway";
        return showErr(`Your ${a.base} is missing commits that GitHub has, so the agent would work on old code. Pull them first, or start anyway.`, form);
      }
      await refresh();
      shut();
      location.hash = `#/agent/${a.id}`;
    } else if (kind === "key") {
      const next = form.isConnected && app.next;
      const { id } = await api("POST", "/api/keys", data);
      await refresh();
      shut();
      render();
      if (next) next(id);
      toast("Key added");
    } else if (kind === "team") {
      const need = await teamNeeds(data.keyId, data.model);
      const { agents } = await api("POST", "/api/teams", { team: app.team, keyId: data.keyId, model: data.model });
      for (const m of need) {
        app.pulls[`${data.keyId} ${m}`] = { status: "starting", total: 0, done: 0 };
        await api("POST", `/api/keys/${data.keyId}/pull`, { model: m });
      }
      await refresh();
      shut();
      toast(need.length ? `Added ${agents.length} agents. Their models are downloading in Local Models.` : `Added ${agents.length} agents`);
      location.hash = "#/agents";
      render();
    } else if (kind === "agent") {
      const a = await api("POST", "/api/agents", data);
      await refresh();
      shut();
      location.hash = `#/agent/${a.id}`;
    } else if (kind === "router") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { router: data.keyId ? { keyId: data.keyId, model: data.model || data.typed } : null }));
      toast(data.keyId ? `The router now uses ${data.model || data.typed}` : "The router is back to automatic");
      render();
    } else if (kind === "box") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { boxes: data.boxes === "on", boxMemory: Number(data.boxMemory) }));
      toast(app.settings.boxes ? `Boxes on, ${app.settings.boxMemory} GB each` : "Boxes off");
      render();
    } else if (kind === "cap") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { cap: Number(data.cap) }));
      toast(`Memory cap set to ${app.settings.cap} GB`);
      render();
    } else if (kind === "mcp") {
      app.mcp = (await api("POST", "/api/mcp", data)).servers;
      shut();
      signIn(app.mcp.find((s) => s.name === data.name.trim()));
    } else if (kind === "bring") {
      const picks = picksOf(form);
      app.mcp = (await api("POST", "/api/mcp/bring", { picks })).servers;
      shut();
      toast(broughtText(picks.length));
      const box = document.getElementById("mcp");
      if (box) box.innerHTML = mcpHtml();
    } else if (kind === "plug-look") {
      plugReviewSheet(await api("POST", "/api/plugins/inspect", { from: data.from }));
    } else if (kind === "plug-set") {
      const p = app.plugins.find((x) => x.id === form.dataset.id);
      for (const x of p.settings) if (x.type === "switch") data[x.key] = form.elements[x.key].checked;
      await api("PATCH", `/api/plugins/${p.id}`, { settings: data });
      shut();
      toast("Saved");
    } else if (kind === "bridge") {
      app.bridge = (await api("POST", `/api/bridge/${form.dataset.kind}`, data)).bridge;
      shut();
      render();
    } else if (kind === "hook") {
      await api("POST", `/api/agents/${app.live.id}/triggers`, { source: "web", text: data.text });
      shut();
    } else if (kind === "trigger") {
      data.on = [...form.querySelectorAll('input[name="on"]:checked')].map((i) => i.value);
      await api("POST", `/api/agents/${app.live.id}/triggers`, data);
      shut();
    } else if (kind === "schedule") {
      if (data.at) data.at = new Date(data.at).toISOString();
      await api("POST", `/api/agents/${app.live.id}/schedules`, data);
      shut();
    } else if (kind === "share") {
      const { name, html, at } = app.share.out;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = `${name}${app.share.debate ? "" : " run"} ${new Date(at).toISOString().slice(0, 10)}.html`;
      a.click();
      URL.revokeObjectURL(a.href);
      shut();
      toast("Saved");
    } else if (kind === "gif") {
      const a = document.createElement("a");
      a.href = app.gif.url;
      a.download = `${app.gif.out.name} run ${new Date(app.gif.out.at).toISOString().slice(0, 10)}.gif`;
      a.click();
      shut();
      toast("Saved");
    } else if (kind === "rule") {
      const open = data.how === "go" && !!data.kind && !!data.target.trim();
      if (!data.text.trim()) throw new Error("Write the rule first.");
      if (open && !(await sure(agentById(data.agentId).name, data))) return;
      await api("POST", "/api/rules", { ...data, open });
      shut();
    } else if (kind === "note") {
      await api("POST", `/api/agents/${app.live.id}/memory`, { note: data.note });
      form.reset();
    } else if (kind === "rewind") {
      await api("POST", `/api/agents/${app.live.id}/rewind`, { n: Number(data.n), text: data.text });
      shut();
    } else if (kind === "tpl") {
      const t = await api("POST", "/api/templates", data);
      app.templates.push(t);
      shut();
      render();
      toast(`Saved ${t.name} as a template`);
    } else if (kind === "move") {
      await api("PATCH", `/api/agents/${data.id}`, { project: data.project });
      await api("PATCH", `/api/projects/${data.project}`, { current: true });
      shut();
      location.hash = `#/agent/${data.id}`;
    } else if (kind === "project") {
      const p = data.id ? { id: data.id } : await api("POST", "/api/projects", { name: data.name });
      await api("PATCH", `/api/projects/${p.id}`, { name: data.name, cap: Number(data.cap) || 0 });
      shut();
      if (!data.id) location.hash = "#/agents";
    } else if (kind === "task") {
      await api("POST", "/api/tasks", data);
      shut();
    } else if (kind === "edit") {
      await api("PATCH", `/api/agents/${data.id}`, data);
      shut();
      render();
    } else if (kind === "debate") {
      await api("POST", "/api/debates", { ...data, project: app.project });
      app.newDebate = false;
      app.dlive = {};
      render();
    } else if (kind === "race") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", "/api/races", { job: data.job, ids: new FormData(form).getAll("ids"), folder: data.spot || data.folder, test: data.test, project: app.project }).finally(() => (go.disabled = false));
      app.newRace = false;
      render();
    } else if (kind === "debate-say") {
      const text = data.text.trim();
      if (!text) return;
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      await api("POST", "/api/chat", { to: "everyone", text, project: app.project });
    } else if (kind === "say" || kind === "post") {
      if (!data.text.trim() && !app.tray.length) return;
      if (kind === "post" && loading()) return toast("The model is still downloading.");
      const to = kind === "say" ? agentById(app.live.id).name : data.to;
      if (app.tray.some((t) => t.kind === "file" && !t.id)) return toast("Wait for the files to finish adding.");
      const text = [data.text.trim(), ...app.tray.filter((t) => t.kind === "paste").map((t) => t.text)].filter(Boolean).join("\n\n");
      const files = app.tray.filter((t) => t.id).map((t) => t.id);
      const until = kind === "say" && data.command && { command: data.command, tries: data.tries };
      if (until) app.live.command = data.command.trim();
      if (until) untilRow(false);
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      app.tray = [];
      app.starter = null;
      $(".tray", form).innerHTML = "";
      if (until) await api("POST", `/api/agents/${app.live.id}/goal`, { text, files, ...until });
      else await api("POST", "/api/chat", { to: to === "all" ? "everyone" : to, all: to === "all", text, files, project: kind === "say" ? agentById(app.live.id).project : app.project });
    }
  } catch (err) {
    showErr(err.message, form);
  }
});

document.addEventListener("keydown", (ev) => {
  if (palKey(ev)) return;
  if (sheet.dataset.pal) {
    if (ev.key === "Escape") return closePalette();
    if (ev.key === "Tab") return ev.preventDefault();
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      pal.at += ev.key === "ArrowDown" ? 1 : -1;
      return drawPalette();
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      return runPalette(pal.at);
    }
    return;
  }
  if (ment.box === ev.target && $(".mention", ev.target.form) && !ev.isComposing) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      ment.at = (ment.at + (ev.key === "ArrowDown" ? 1 : -1) + ment.list.length) % ment.list.length;
      return showMention(ev.target, true);
    }
    if ((ev.key === "Enter" && !ev.shiftKey) || ev.key === "Tab") {
      ev.preventDefault();
      return pickMention(ment.at);
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      return hideMention(ev.target.form);
    }
  }
  if (ev.key === "Enter" && !ev.shiftKey && ev.target.matches(".composer textarea")) {
    ev.preventDefault();
    ev.target.form.requestSubmit();
  }
  if (ev.key.length === 1) typing();
  if (ev.key === "Tab" && asking()) return ev.preventDefault(), focusAsk();
  if (ev.key === "Tab" && !sheet.hidden) return tab(ev);
  if (ev.key === "Escape" && !sheet.hidden) closeSheet();
  if (ev.key === "Escape" && document.fullscreenElement && !ev.target.matches?.(".screen.held")) {
    ev.preventDefault();
    leaveFull().catch(() => {});
  }
  if (app.replay && app.view?.endsWith("/replay") && sheet.hidden && ["ArrowLeft", "ArrowRight"].includes(ev.key) && !ev.target.matches("input, select, textarea")) {
    stopPlay();
    showStep(app.replay.step + (ev.key === "ArrowRight" ? 1 : -1));
  }
});

document.addEventListener("input", (ev) => {
  if (ev.target.id === "pal-q") {
    pal.at = 0;
    return drawPalette();
  }
  if (ev.target.id === "step") {
    stopPlay();
    showStep(Number(ev.target.value));
  }
  if (ev.target.matches(".composer textarea")) {
    fit(ev.target);
    showMention(ev.target);
  }
});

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

document.addEventListener("change", async (ev) => {
  if (ev.target.matches("[data-plug]")) {
    await api("PATCH", `/api/plugins/${ev.target.dataset.plug}`, { on: ev.target.checked }).catch((err) => toast(err.message));
    return;
  }
  if (ev.target.matches("[data-theme]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { theme: ev.target.value }));
    for (const h of [...plug.hears]) if (h.op === "theme") try {
      h.fn({ op: "theme", theme: ev.target.value });
    } catch {}
    return theme();
  }
  if (ev.target.matches("[data-alerts]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { alerts: ev.target.checked }));
    return toast(app.settings.alerts ? "Alerts on" : "Alerts off");
  }
  if (ev.target.matches("[data-boxnet]")) {
    Object.assign(app.settings, await api("PATCH", "/api/settings", { boxNet: ev.target.checked }));
    return toast(app.settings.boxNet === false ? "Boxes are offline. Running boxes restart offline next time they're used." : "Boxes have internet. Running boxes restart online next time they're used.");
  }
  if (!ev.target.matches(".composer input[type=file]")) return;
  attach(ev.target.form, [...ev.target.files]);
  ev.target.value = "";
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

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.name === "target" && el.form?.dataset.form === "rule") return rulePart();
  if (!el.dataset.search) return;
  app.find = el.value.trim().toLowerCase();
  if (el.dataset.search === "chat") {
    app.rows = PAGE;
    showChat();
  } else if (app.logs) showLog();
});
