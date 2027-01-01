import { picksOf, broughtText } from "../bring.js";
import { bringOld, goOn } from "../pages/old.js";
import { bringAll } from "../pages/import.js";
import { api, app, agentById } from "../state.js";
import { $, day } from "../text.js";
import { render, toast } from "../draw.js";
import { agentOf, closeSheet, showErr } from "../sheet.js";
import { fit, tray } from "../composer.js";
import { sure } from "../pages/rules.js";
import { mergeNow } from "../sheets/merge.js";
import { fixRead } from "../sheets/pr.js";
import { untilRow } from "../pages/agent.js";
import { serversOf } from "../sheets/agent.js";
import { bossNow } from "../pages/boss.js";
import { issueLook } from "../sheets/issue.js";
import { teamNeeds } from "../sheets/team.js";
import { plugReviewSheet } from "../pages/plugins.js";
import { signIn, mcpHtml } from "../pages/settings.js";
import { refresh } from "../live.js";
import { readyOf } from "../sheets/ready.js";
import { tryAgain } from "../sheets/agent.js";
import { mark, unmark, markText, putBack, arrived, waits, settle } from "../kept.js";
import { keep as keepDraft } from "../drafts.js";
import { goBack } from "../sheets/back.js";
import { looksKey } from "../secret.js";
import { lacks, fetchModel, moveTo } from "../free.js";

const SOON = 20000;
const sending = new WeakSet();

function starting(form, on) {
  form.querySelector(".btn.blue").disabled = form.elements.task.readOnly = on;
  form.toggleAttribute("data-sent", on);
}

document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const { view } = app;
  if (form.closest(".composer") && waits(view)) await settle().catch(() => {});
  if (!form.isConnected) return;
  const data = Object.fromEntries(new FormData(form));
  const kind = form.dataset.form;
  if (sending.has(form)) return;
  if (!["say", "post", "boss", "debate-say", "note"].includes(kind)) sending.add(form);
  if (form.elements.full) data.full = form.elements.full.checked;
  if (form.elements.screen) data.screen = form.elements.screen.checked;
  if (form.elements.plan) data.plan = form.elements.plan.checked;
  if (form.dataset.form === "agent" || form.dataset.form === "edit") Object.assign(data, serversOf(form));
  if (form.elements.lead) data.lead = form.elements.lead.checked;
  if (form.elements.checkKey) data.check = data.checkKey ? { keyId: data.checkKey, model: data.checkModel, rounds: data.checkRounds } : null;
  // a slow save closed whatever the user had opened since
  const shut = () => form.isConnected && closeSheet();
  let back = null;
  let sent = null;
  const key = `${kind} ${view}`;
  const make = (url, what) => api("POST", url, what, { once: mark(key, [url, what]) });
  const tell = (url, what, wait) => {
    sent = markText(view, [url, what]);
    return api("POST", url, what, { once: sent.id, wait });
  };
  let wasKey = false;
  try {
    // a key pasted as the model gets added as a key, and the form goes on with it
    if (["agent", "edit"].includes(kind) && looksKey(data.model)) {
      const secret = data.model;
      form.elements.model.value = "";
      data.keyId = (await api("POST", "/api/keys", { secret, guess: true, check: true })).id;
      const { models, best } = await api("GET", `/api/keys/${data.keyId}/models`);
      data.model = best || models[0];
      data.cheap = "";
      wasKey = true;
    }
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
    } else if (["tracker", "host"].includes(kind)) {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", kind === "host" ? "/api/hosts" : "/api/issues/signin", data).finally(() => (go.disabled = false));
      if (form.isConnected) await app.next();
    } else if (kind === "merge") {
      await mergeNow(form);
    } else if (kind === "pr-fix") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await fixRead(agentOf(form), form.dataset.repo, new FormData(form).getAll("ids")).finally(() => (go.disabled = false));
    } else if (kind === "pr-go") {
      await api("POST", `/api/agents/${app.fix.agent}/pr/fix`, { id: app.fix.id });
      shut();
    } else if (kind === "pr-take") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      const m = await api("POST", `/api/agents/${app.pr.agent}/pr/take`, { id: app.pr.id, spot: app.pr.spot }).finally(() => (go.disabled = false));
      shut();
      if (m.status) location.hash = `#/merge/${m.id}`;
    } else if (kind === "mg-own") {
      await api("POST", `/api/merges/${view.split("/")[1]}/pick`, { file: form.dataset.file, n: form.dataset.n, pick: "own", text: data.text });
      shut();
    } else if (kind === "merges") {
      await api("POST", `/api/projects/${app.project}/branches`, { command: data.command, branches: new FormData(form).getAll("at").map((x) => x.split("/")).map(([id, spot]) => ({ id, spot })) });
    } else if (kind === "mg-test") {
      await api("POST", `/api/merges/${view.split("/")[1]}/test`, { command: data.command });
    } else if (kind === "issue") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await issueLook(data.link).finally(() => (go.disabled = false));
    } else if (kind === "issue-go") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      const a = await make("/api/issues/start", { ...data, ready: readyOf(form), project: app.project }).finally(() => (go.disabled = false));
      if (a.old) {
        form.elements.old.value = "1";
        go.textContent = "Start Anyway";
        return showErr(`Your ${a.base} is missing commits that ${a.on || "GitHub"} has, so the agent would work on old code. Pull them first, or start anyway.`, form);
      }
      await refresh();
      shut();
      location.hash = `#/agent/${a.id}`;
    } else if (kind === "key") {
      const next = form.isConnected && app.next;
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      const { id } = await api("POST", "/api/keys", { ...data, check: true }).finally(() => (go.disabled = false));
      app.fresh = id;
      await refresh();
      shut();
      render();
      if (next) next(id);
      toast("Key added");
    } else if (kind === "account") {
      const { id } = await make("/api/accounts", data);
      await refresh();
      shut();
      render();
      toast(app.clis[id].status === "signedout" ? "Account added. Sign in to it next." : "Account added");
    } else if (kind === "app") {
      await make("/api/clis/add", { ...data, paid: form.elements.paid.checked, wall: form.elements.wall?.checked });
      await refresh();
      shut();
      render();
    } else if (kind === "team") {
      const need = await teamNeeds(data.keyId, data.model);
      const { agents } = await make("/api/teams", { team: app.team, keyId: data.keyId, model: data.model, repo: data.repo });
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
      starting(form, true);
      const need = await lacks(data.keyId, data.model);
      const a = await make("/api/agents", { ...data, more: data.more.split("\n"), ready: readyOf(form) });
      if (need) await fetchModel(data.keyId, data.model);
      app.fresh = null;
      await refresh();
      // you went on to something else while it started
      if (!form.isConnected) toast(`${a.name} started`), render();
      else {
        shut();
        location.hash = `#/agent/${a.id}`;
      }
      if (data.task?.trim()) await api("POST", "/api/chat", { to: a.name, text: data.task.trim(), project: a.project || "main" }).catch((err) => toast(err.message));
    } else if (kind === "folder") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await api("POST", `/api/agents/${data.id}/folders`, { folder: data.folder, branch: data.branch, ready: readyOf(form) }).finally(() => (go.disabled = false));
      await refresh();
      shut();
      render();
    } else if (kind === "router") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { router: data.keyId ? { keyId: data.keyId, model: data.model || data.typed } : null }));
      toast(data.keyId ? `The router now uses ${data.model || data.typed}` : "The router is back to automatic");
      render();
    } else if (kind === "box") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { boxes: data.boxes === "on", boxMemory: Number(data.boxMemory) }));
      toast(app.settings.boxes ? `Boxes on, ${app.settings.boxMemory} GB each` : "Boxes off");
      render();
    } else if (kind === "at") {
      const { at } = await api("PATCH", "/api/settings", { at: data.at.trim() });
      app.settings.at = at;
      app.at = at;
      toast(at ? "Saved. Press New Link to sign in a phone" : "Off. mun only answers on this computer");
      render();
    } else if (kind === "cap") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { cap: Number(data.cap) }));
      toast(`Memory cap set to ${app.settings.cap} GB`);
      render();
    } else if (kind === "mcp") {
      app.mcp = (await api("POST", "/api/mcp", data)).servers;
      shut();
      signIn(app.mcp.find((s) => s.name === data.name.trim()));
    } else if (kind === "mcp-access") {
      const picked = (name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((i) => i.value);
      const more = form.elements.net ? { keep: picked("keep"), add: data.add, act: data.act, net: data.net, ...(form.elements.sites && { sites: data.sites }) } : {};
      app.mcp = (await api("PATCH", `/api/mcp/${form.dataset.id}`, { off: !form.elements.walled.checked, ...more })).servers;
      shut();
    } else if (kind === "bring") {
      const picks = picksOf(form);
      app.mcp = (await api("POST", "/api/mcp/bring", { picks })).servers;
      shut();
      toast(broughtText(picks));
      const box = document.getElementById("mcp");
      if (box) box.innerHTML = mcpHtml();
    } else if (kind === "switch") {
      await bringAll(form);
    } else if (kind === "notes") {
      await api("POST", "/api/guide", { name: data.name, text: data.text });
      shut();
      toast("Every agent gets these from its next message.");
    } else if (kind === "old-bring") {
      await bringOld();
      shut();
      if (app.view !== "old") location.hash = "#/old";
    } else if (kind === "old-go") {
      await goOn(data, make);
      shut();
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
      await make(`/api/agents/${agentOf(form)}/triggers`, { source: "web", text: data.text });
      shut();
    } else if (kind === "trigger") {
      data.on = [...form.querySelectorAll('input[name="on"]:checked')].map((i) => i.value);
      await make(`/api/agents/${agentOf(form)}/triggers`, data);
      shut();
    } else if (kind === "schedule") {
      if (data.at) data.at = new Date(data.at).toISOString();
      await make(`/api/agents/${agentOf(form)}/schedules`, data);
      shut();
    } else if (kind === "share") {
      const { name, html, at } = app.share.out;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = `${name}${app.share.debate ? "" : " run"} ${day(at)}.html`;
      a.click();
      URL.revokeObjectURL(a.href);
      shut();
      toast("Saved");
    } else if (kind === "gif") {
      const a = document.createElement("a");
      a.href = app.gif.url;
      a.download = `${app.gif.out.name} run ${day(app.gif.out.at)}.gif`;
      a.click();
      shut();
      toast("Saved");
    } else if (kind === "rule") {
      const open = data.how === "go" && !!data.kind && !!data.target.trim();
      if (!data.text.trim()) throw new Error("Write the rule first.");
      if (open && !(await sure(agentById(data.agentId).name, data))) return;
      await make("/api/rules", { ...data, open });
      shut();
    } else if (kind === "note") {
      await make(`/api/agents/${agentOf(form)}/memory`, { note: data.note });
      // the next note can be half typed by the time this one is saved
      if (form.elements.note.value === data.note) form.reset();
    } else if (kind === "rewind") {
      await make(`/api/agents/${agentOf(form)}/rewind`, { n: Number(data.n), text: data.text });
      shut();
    } else if (kind === "said") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await make(`/api/chat/${data.id}`, { text: data.text }).finally(() => (go.disabled = false));
      shut();
    } else if (kind === "back") {
      await goBack(form);
    } else if (kind === "tpl") {
      const t = await make("/api/templates", data);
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
      const p = data.id ? { id: data.id } : await make("/api/projects", { name: data.name });
      await api("PATCH", `/api/projects/${p.id}`, { name: data.name, cap: Number(data.cap) || 0 });
      shut();
      if (!data.id) location.hash = "#/agents";
    } else if (kind === "task") {
      await make("/api/tasks", data);
      shut();
    } else if (kind === "edit") {
      const need = await lacks(data.keyId, data.model);
      await api("PATCH", `/api/agents/${data.id}`, { ...data, ready: readyOf(form) });
      if (need) await fetchModel(data.keyId, data.model);
      shut();
      render();
    } else if (kind === "developer") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { developer: true }));
      shut();
      render();
    } else if (kind === "free") {
      await moveTo(data.id, "local", data.model);
      shut();
    } else if (kind === "debate") {
      await make("/api/debates", { ...data, project: app.project });
      app.newDebate = false;
      app.dlive = {};
      render();
    } else if (kind === "race") {
      const go = form.querySelector(".btn.blue");
      go.disabled = true;
      $(".err", form).hidden = true;
      await make("/api/races", { job: data.job, ids: new FormData(form).getAll("ids"), folder: data.spot || data.folder, test: data.test, ready: readyOf(form), project: app.project }).finally(() => (go.disabled = false));
      app.newRace = false;
      render();
    } else if (kind === "debate-say") {
      const text = data.text.trim();
      if (!text) return;
      back = { text: data.text, files: [] };
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      await tell("/api/chat", { to: "everyone", text, project: app.project }, SOON);
      arrived(sent);
    } else if (kind === "boss-set") {
      await api("PATCH", `/api/agents/${bossNow().id}`, data);
      shut();
    } else if (["say", "post", "boss"].includes(kind)) {
      if (!data.text.trim() && !app.tray.length) return;
      const to = kind === "post" ? data.to : agentById(agentOf(form))?.name;
      if (app.tray.some((t) => t.kind === "file" && !t.id)) return toast("Wait for the files to finish adding.");
      const text = [data.text.trim(), ...app.tray.filter((t) => t.kind === "paste").map((t) => t.text)].filter(Boolean).join("\n\n");
      const files = app.tray.filter((t) => t.id).map((t) => t.id);
      const until = kind === "say" && data.command && { command: data.command, tries: data.tries, spot: data.repo };
      back = { text: data.text, files: app.tray, until };
      if (until && data.repo && app.live) app.live.commands[data.repo] = data.command.trim();
      else if (until && app.live) app.live.command = data.command.trim();
      if (until) untilRow(false);
      form.querySelector("textarea").value = "";
      fit(form.querySelector("textarea"));
      app.tray = [];
      $(".tray", form).innerHTML = "";
      const id = agentOf(form);
      keepDraft();
      if (until) await tell(`/api/agents/${id}/goal`, { text, files, ...until });
      else if (kind === "boss") await tell("/api/boss", { text, files }, SOON);
      else await tell("/api/chat", { to: to === "all" ? "everyone" : to, all: to === "all", text, files, project: kind === "say" ? agentById(id).project : app.project }, SOON);
      arrived(sent);
    }
    unmark(key);
    if (wasKey) setTimeout(() => toast("That was an API key, so mun added it and uses it for this agent"), 100);
  } catch (err) {
    if (sent) {
      putBack(sent, back);
      setTimeout(() => settle().catch(() => {}), 1500);
    }
    if (kind === "agent" && !form.isConnected) return tryAgain({ ...data, extra: false }, err.message);
    showErr(err.message, form);
  } finally {
    sending.delete(form);
    if (kind === "agent") starting(form, false);
  }
});
