import { bringHtml } from "../bring.js";
import { app, api, agentById, raceNow, reposOf } from "../state.js";
import { $, esc, day, farPic, many } from "../text.js";
import { download, fileOf, openFile } from "../files.js";
import { scrollEnd, sheet, toast, main, render } from "../draw.js";
import { focusPage, focusTop } from "../focus.js";
import { agentOf, closeSheet, openSheet, copy, showRequest, showErr } from "../sheet.js";
import { leaveFull } from "../screen.js";
import { tray, fit } from "../composer.js";
import { paintDemo } from "../demo.js";
import { notesSheet, rulePart, ruleSheet, fresh, takeOffer, rulesHtml, loadRules } from "../pages/rules.js";
import { projectSheet } from "../pages/projects.js";
import { taskSheet } from "../pages/tasks.js";
import { flip, undoFile } from "../pages/changes.js";
import { reviewAct } from "../pages/review.js";
import { triggerSheet, hookSheet, scheduleSheet } from "../sheets/schedule.js";
import { spotOf, loadGit, siteOf, prSheet, pickRow, checkPr, prSign, fixSheet, comingSheet } from "../sheets/pr.js";
import { callsSheet } from "../sheets/spend.js";
import { saidIn, showOlder, startFrom } from "../pages/chat.js";
import { clearOld, dropOld, goSheet, moreOld, morePicks, oldPart, oldSheet } from "../pages/old.js";
import { untilRow, olderFeed, peekFile } from "../pages/agent.js";
import { bossAct } from "../pages/boss.js";
import { stopPlay, showStep, sayStep } from "../pages/replay.js";
import { shareSheet, gifSheet } from "../sheets/share.js";
import { bringBack, deleteSheet, freeNow, freeSheet, putAway } from "../pages/archive.js";
import { raceOn, laneFiles, flipRace } from "../pages/race.js";
import { howShown, keepHow, mergeSheet } from "../sheets/merge.js";
import { titlesIn } from "../sheets/words.js";
import { mergeById, editSheet, loadMerge } from "../pages/merge.js";
import { loadOllama, paintModels } from "../pages/local.js";
import { moveTo, toFree } from "../free.js";
import { agentSheet, folderSheet, paintExtra } from "../sheets/agent.js";
import { issueLook, issueSheet } from "../sheets/issue.js";
import { paintReady, addFile, useSetup } from "../sheets/ready.js";
import { backSheet, undoBack, backLines } from "../sheets/back.js";
import { teamSheet, importSheet, exportTeam } from "../sheets/team.js";
import { accountFields, accountSheet, appSheet, keyFields, keySheet } from "../sheets/key.js";
import { plugAddSheet, getPlugin, addedToast, plugSetSheet } from "../pages/plugins.js";
import { mcpSheet, mcpAccessSheet, signIn, bridgeSheet, linkSheet } from "../pages/settings.js";
import { boxLogText } from "../pages/boxlog.js";
import { closeMenu, menu, actions, moreAgents } from "./menu.js";
import { runPalette, closePalette, openPalette, openFiles, openPart } from "./palette.js";
import { keysSheet } from "./keys.js";
import { calm, side } from "../side.js";
import { pin } from "../places.js";
import { refresh } from "../live.js";
import { sample } from "../sound.js";
import { flipPage } from "../page.js";
import { flipSite } from "../site.js";
import { closeAway, showAll } from "../away.js";
import { open } from "../notify.js";
import { openFind } from "../find.js";
import { flipTerm } from "../terminal.js";

const agentNow = () => app.live?.id || app.view.split("/")[1];

const mergeId = () => app.view.split("/")[1];

document.addEventListener("click", async (ev) => {
  if (sheet.dataset.pal) {
    const row = ev.target.closest("[data-pal]");
    if (row) return runPalette(+row.dataset.pal);
    if (ev.target === sheet) return closePalette();
    return;
  }
  const el = ev.target.closest("[data-act]");
  if (ev.target.closest("#menu")) closeMenu();
  const seg = ev.target.closest(".seg[data-seg] button");
  if (seg) {
    seg.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.classList.toggle("on", b === seg)));
    $(`input[name="${seg.parentElement.dataset.seg}"]`, sheet).value = seg.dataset.v;
    if (seg.closest("form")?.dataset.form === "key") keyFields(seg.dataset.v);
    if (seg.closest("form")?.dataset.form === "account") accountFields(seg.dataset.v);
    if (seg.closest("form")?.dataset.form === "rule") rulePart();
    if (seg.closest("form")?.dataset.form === "merge") howShown(seg.closest("form"));
    if (seg.dataset.v !== undefined && ["merge", "pr"].includes(seg.closest("form")?.dataset.form)) await keepHow(seg.dataset.v);
    if (seg.closest("form")?.dataset.form === "pr") {
      const { title, text } = seg.closest("form").elements;
      const typed = Object.fromEntries([title, text].filter((i) => i && i.value !== i.defaultValue).map((i) => [i.name, i.value]));
      await prSheet(app.pr.agent, app.pr.spot, app.pr.to, typed);
    }
    return;
  }
  if (ev.target === sheet) return closeSheet();
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || app.live?.id;
  if (el.closest("a")) ev.preventDefault();
  try {
    if (act === "add-task") taskSheet();
    else if (act === "add-rule") ruleSheet();
    else if (act === "offer") {
      if (!ev.detail || !fresh(id)) await takeOffer(el);
    } else if (act === "said-drop") await api("DELETE", `/api/rules/${id}`);
    else if (act === "calls") await callsSheet(agentById(id));
    else if (act === "all") await api("POST", `/api/projects/${app.project}/${el.dataset.do}`);
    else if (act === "add-project") projectSheet();
    else if (act === "open-project") {
      await api("PATCH", `/api/projects/${el.dataset.project}`, { current: true });
      location.hash = "#/agents";
    } else if (act === "rename-project") projectSheet(app.projects.find((p) => p.id === el.dataset.project));
    else if (act === "del-project") {
      const n = [...app.agents, ...app.archived].filter((a) => (a.project || "main") === el.dataset.project).length;
      if (confirm(`Delete this project${n ? ` and its ${n} agent${n === 1 ? "" : "s"}` : ""}? Its chat and tasks go too. Agent folders stay on disk.`)) await api("DELETE", `/api/projects/${el.dataset.project}`);
    }
    else if (act === "move-task") await api("PATCH", `/api/tasks/${el.dataset.task}`, { status: el.dataset.to });
    else if (act === "drop-task") await api("DELETE", `/api/tasks/${el.dataset.task}`);
    else if (act === "add-key") keySheet(el.dataset.id && ((keyId) => keyId && moveTo(el.dataset.id, keyId).catch((err) => toast(err.message))));
    else if (act === "add-account") accountSheet();
    else if (act === "free") await toFree(id);
    else if (act === "get-model") await moveTo(id, agentById(id).keyId, agentById(id).model);
    else if (act === "to-developer") openPart("settings/general", "Developer");
    else if (act === "swap-model") await moveTo(id, agentById(id).keyId, el.dataset.model);
    else if (act === "see-models") {
      closeSheet();
      location.hash = "#/local";
    }
    else if (act === "check-apps") await api("POST", "/api/clis");
    else if (act === "chatgpt") {
      const { url } = await api("POST", "/api/chatgpt", { keyId: el.dataset.key });
      window.open(url, "_blank");
      toast("Finish signing in to ChatGPT in your browser.");
    }
    else if (act === "local-start") await api("POST", "/api/local");
    else if (act === "skip-small") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { skipSmall: true }));
      document.getElementById("small").innerHTML = "";
    }
    else if (act === "older") showOlder();
    else if (act === "older-feed") await olderFeed();
    else if (act === "find") openPalette(el.parentElement.querySelector(".search")?.value.trim());
    else if (act === "old-look") await oldSheet();
    else if (act === "old-more") moreOld();
    else if (act === "old-picks") morePicks();
    else if (act === "old-part") await oldPart("up" in el.dataset);
    else if (act === "old-go") goSheet();
    else if (act === "old-drop") await dropOld();
    else if (act === "old-clear") await clearOld();
    else if (act === "more") {
      const k = el.dataset.k;
      app.open.has(k) ? app.open.delete(k) : app.open.add(k);
      el.previousElementSibling.classList.toggle("open", app.open.has(k));
      el.textContent = app.open.has(k) ? "Show less" : "Show more";
      el.setAttribute("aria-expanded", app.open.has(k));
    } else if (act === "attach") el.nextElementSibling.click();
    else if (act === "view" || act === "open-doc") await openFile(fileOf(el.dataset));
    else if (act === "download") await download(fileOf(el.dataset));
    else if (act === "far-pic") {
      app.open.add(`pic ${el.dataset.url}`);
      el.outerHTML = farPic(el.dataset.url, el.dataset.alt);
    }
    else if (act === "peek") openSheet(`<h2>Pasted text</h2><pre class="peek">${esc(app.tray[el.dataset.i].text)}</pre><div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
    else if (act === "unpaste") {
      app.tray.splice(el.dataset.i, 1);
      $(".composer .tray", main).innerHTML = tray();
    }
    else if (act === "pull") {
      app.pulls[`${el.dataset.key} ${el.dataset.model}`] = { status: "starting", total: 0, done: 0 };
      if (!el.dataset.go) paintModels(el.dataset.key);
      await api("POST", `/api/keys/${el.dataset.key}/pull`, { model: el.dataset.model });
      if (el.dataset.go) location.hash = "#/" + el.dataset.go;
      else loadOllama(el.dataset.key);
    }
    else if (act === "add-agent") el.dataset.model ? agentSheet(null, null, { name: "", keyId: el.dataset.key, model: el.dataset.model }) : agentSheet(el.dataset.key);
    else if (act === "issue") issueSheet();
    else if (act === "demo") {
      const bad = el.closest(".demo").nextElementSibling;
      bad.hidden = true;
      el.disabled = true;
      try {
        await api("POST", "/api/demo");
        await refresh();
        location.hash = "#/chat";
        render();
      } catch (err) {
        el.disabled = false;
        bad.textContent = err.message;
        bad.hidden = false;
      }
    }
    else if (act === "demo-retry") {
      app.demo = (await api("POST", "/api/demo/retry")).demo;
      paintDemo();
    }
    else if (["diff", "race-diff", "pr-diff", "pr-old", "branch-diff", "mine-diff"].includes(act)) await flip(el);
    else if (["diff-view", "rv-kind", "rv-menu", "rv-edit", "put-back"].includes(act)) await reviewAct(act, el);
    else if (act === "find-file") openFiles();
    else if (act === "undo-job") {
      const owner = app.view.split("/")[1];
      const { job } = await api("GET", `/api/agents/${owner}/job`);
      if (!job) return toast("There's nothing left to undo.");
      if (!confirm(`Undo ${many(job.count, "change")} in ${new Intl.ListFormat("en").format(job.repos)}? That's everything since "${job.text}".`)) return;
      const out = await api("POST", `/api/agents/${owner}/undo`, { change: job.change, back: true });
      toast(`Undid ${many(out.done, "change")}${out.skipped.length ? `. Left alone: ${out.skipped.join(", ")}` : ""}`);
    } else if (act === "undo-file") await undoFile(app.view.split("/")[1], el.dataset.id, Number(el.dataset.n));
    else if (act === "undo" || act === "rollback") {
      const owner = app.view.split("/")[1];
      const out = await api("POST", `/api/agents/${owner}/undo`, { change: el.dataset.id, back: act === "rollback" });
      toast(`Undid ${out.done} change${out.done === 1 ? "" : "s"}${out.skipped.length ? `. Left alone: ${out.skipped.join(", ")}` : ""}`);
    } else if (act === "use-tpl") agentSheet(null, null, app.templates.find((t) => t.id === el.dataset.id));
    else if (act === "del-tpl") {
      await api("DELETE", `/api/templates/${el.dataset.id}`);
      app.templates = app.templates.filter((t) => t.id !== el.dataset.id);
      render();
    } else if (act === "save-tpl") openSheet(`<h2>Save as Template</h2><p>Keeps the key, model, role, folder and access so you can make agents like this one. Chats and files stay with ${esc(agentById(id).name)}.</p>
      <form data-form="tpl"><input type="hidden" name="agentId" value="${id}"><label>Name</label><input name="name" value="${esc(agentById(id).name)}" autocomplete="off"><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div></form>`);
    else if (act === "edit-agent") agentSheet(null, agentById(id));
    else if (act === "add-folder") folderSheet(agentById(id));
    else if (act === "drop-folder") {
      const at = reposOf(agentById(id)).find((x) => x.name === el.dataset.repo);
      if (!confirm(`Remove ${at.name} from ${agentById(id).name}? ${at.git ? `The branch ${at.git.branch} stays in your repo.` : "The folder stays as it is."}`)) return;
      await api("DELETE", `/api/agents/${id}/folders/${at.name}`);
      await refresh();
      render();
    }
    else if (act === "move-agent") openSheet(`<h2>Move ${esc(agentById(id).name)}</h2><p>It keeps its folder, history and cost. Anything it's doing now stops, and it leaves this project's chat.</p>
      <form data-form="move"><input type="hidden" name="id" value="${id}"><label>Project</label><select name="project">${app.projects.filter((p) => p.id !== (agentById(id).project || "main")).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Move</button></div></form>`);
    else if (act === "menu") {
      const box = el.getBoundingClientRect();
      menu(id, box.right - 160, box.bottom + 4);
    } else if (act === "actions") {
      const box = el.getBoundingClientRect();
      actions(id, box.right - 180, box.bottom + 4);
    }
    else if (act === "more-agents") {
      const box = el.getBoundingClientRect();
      moreAgents(box.right - 180, box.bottom + 4);
    }
    else if (act === "edit-msg") openSheet(`<h2>Edit Message</h2><p>${esc(agentById(agentOf()).name)} goes back to this message and runs again from there. Files it changed since then stay as they are. <button class="link" data-act="go-back" data-n="${el.dataset.n}">Go back with the files too</button></p>
      <form data-form="rewind"><input type="hidden" name="n" value="${el.dataset.n}"><textarea name="text" rows="5" aria-label="Message">${esc(el.dataset.text)}</textarea><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save and Rerun</button></div></form>`);
    else if (act === "go-back") await backSheet(agentOf(el), { n: Number(el.dataset.n) });
    else if (act === "undo-back") await undoBack(app.live.id, el.dataset.back);
    else if (act === "back-lines") await backLines(el);
    else if (act === "retry") {
      if (!(await api("POST", `/api/agents/${app.live.id}/retry`)).again) toast("There's nothing to try again. Send a message instead.");
    }
    else if (act === "close") {
      const next = $('form[data-form="key"]', sheet) && app.next;
      closeSheet();
      if (next) next();
    }
    else if (act === "pick-folder") {
      const dir = await window.mun.pickFolder();
      const to = el.closest("form").elements[el.dataset.into || "folder"];
      if (dir) to.value = to.localName === "textarea" && to.value.trim() ? `${to.value.trim()}\n${dir}` : dir;
      paintExtra();
      paintReady(el.closest("form"));
    }
    else if (act === "ready-add") addFile(el);
    else if (act === "ready-use") useSetup(el);
    else if (act === "setup-again") await api("POST", `/api/agents/${id}/setup`, { folder: el.dataset.folder, loose: !!el.dataset.loose });
    else if (act === "show") {
      if (!(await window.mun.show(id, el.dataset.path || ""))) toast("That file is gone.");
    }
    else if (act === "sound") await sample();
    else if (act === "pin") {
      Object.assign(app.settings, await api("PATCH", "/api/settings", { pin: id, on: el.getAttribute("aria-pressed") !== "true" }));
      if (el.isConnected) {
        el.outerHTML = pin(id);
        $(`[data-act="pin"]`, main).focus();
      }
      side();
    } else if (act === "start-race" || act === "start-debate") startFrom(act.slice(6));
    else if (act === "edit-file") await api("POST", `/api/agents/${id || app.live.id}/open`, { path: el.dataset.edit });
    else if (act === "page") flipPage(id);
    else if (act === "site") flipSite(id);
    else if (act === "shell") flipTerm(app.view.split("/")[1]);
    else if (act === "peek-file") await peekFile(el.dataset.of || app.live.id, el.dataset.path);
    else if (act === "idea") {
      const box = $(".composer textarea", main);
      box.value = el.textContent;
      fit(box);
      box.focus();
    }
    else if (act.startsWith("boss-")) await bossAct(act, el);
    else if (act === "until") untilRow(document.getElementById("until").hidden);
    else if (act === "goal-again") await api("POST", `/api/agents/${id}/goal/again`);
    else if (act === "copy") await copy(el);
    else if (act === "copy-msg") {
      const n = Number(app.live && el.closest("[data-n]")?.dataset.n);
      const lane = !n && el.closest(".ev-text, .ev-msg");
      await copy(el, n ? app.live.raw.get(n) ?? app.live.said.get(n) : lane ? $(".body, .bubble", lane).innerText : saidIn(el));
    }
    else if (act === "find-here") openFind();
    else if (act === "newest") {
      scrollEnd(true);
      focusPage();
    }
    else if (act === "edit-said") {
      const m = app.chat.find((x) => x.id === el.dataset.m);
      const who = m.to === "everyone" ? "Everyone who got this" : m.to;
      openSheet(`<h2>Edit Message</h2><p>${esc(who)} goes back to this message and starts again from there. What came after it goes away, here too. Files that changed since then stay as they are.</p>
      <form data-form="said"><input type="hidden" name="id" value="${m.id}"><textarea name="text" rows="5" aria-label="Message">${esc(m.text)}</textarea><div class="err" role="alert" hidden></div>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save and Rerun</button></div></form>`);
    }
    else if (act === "screen") await api("POST", `/api/agents/${app.view.split("/")[1]}/screen/control`, { on: el.dataset.on === "1" });
    else if (act === "full") {
      const el = $(".screen[data-id]", main);
      await el.requestFullscreen();
      el.focus();
    } else if (act === "unfull") await leaveFull();
    else if (act === "box-setup") app.box = await api("POST", "/api/box");
    else if (act === "wall-check") app.wall = await api("POST", "/api/wall");
    else if (act === "box-cancel") app.box = await api("POST", "/api/box/cancel");
    else if (act === "copy-boxlog") {
      await navigator.clipboard.writeText(boxLogText());
      toast("Copied the box log");
    }
    else if (act === "calm") await calm();
    else if (act === "catchup-go") await open(el.dataset.to, el.dataset.project);
    else if (act === "catchup-close") await closeAway();
    else if (act === "catchup-all") showAll();
    else if (act === "stay-open") await api("DELETE", "/api/quit");
    else if (act === "saves-seen") await api("DELETE", "/api/saves");
    else if (act === "review") showRequest(el.dataset.id || true);
    else if (["stop", "pause", "resume"].includes(act)) await api("POST", `/api/agents/${id}/${act}`);
    else if (act === "export") {
      const { name, text } = await api("GET", `/api/agents/${id}/export`);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
      a.download = `${name} chat ${day(Date.now())}.md`;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    else if (act === "debate-stop") await api("POST", `/api/debates/${id}/stop`);
    else if (act === "debate-share") await shareSheet(id, undefined, true);
    else if (act === "race-new" || act === "race-back") {
      app.newRace = act === "race-new";
      render();
    }
    else if (act === "race-stop") await api("POST", `/api/races/${raceNow().id}/stop`);
    else if (act === "race-retry") await api("POST", `/api/races/${raceNow().id}/${el.dataset.lane}/retry`);
    else if (act === "race-test") await api("POST", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
    else if (act === "race-untest") await api("DELETE", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
    else if (act === "race-out") {
      const k = el.dataset.k;
      if (app.diffs.delete(k)) return el.nextElementSibling.remove();
      const { text } = await api("GET", `/api/races/${raceNow().id}/${el.dataset.lane}/test`);
      const html = `<pre>${esc(text.trim() || "It printed nothing.")}</pre>`;
      app.diffs.set(k, html);
      el.insertAdjacentHTML("afterend", html);
    }
    else if (act === "race-drop") {
      if (confirm("Delete every copy? Your folder stays as it is.")) await api("POST", `/api/races/${raceNow().id}/drop`);
    }
    else if (act === "race-keep") {
      const r = raceNow();
      const l = r.lanes[el.dataset.lane];
      if (raceOn(r) && !confirm(`Keep ${l.name}'s copy and stop the others? Their copies get deleted.`)) return;
      el.disabled = true;
      await api("POST", `/api/races/${r.id}/${el.dataset.lane}/keep`).finally(() => (el.disabled = false));
    }
    else if (act === "race-undo") {
      const out = await api("POST", `/api/races/${raceNow().id}/undo`);
      if (out.skipped.length) toast(`Left alone: ${out.skipped.join(", ")}`);
    }
    else if (act === "race-pages") flipRace();
    else if (act === "race-files") {
      const r = raceNow();
      const i = Number(el.dataset.lane);
      const l = r.lanes[i];
      app.files.set(`${r.id}/${i}/${r.status}/${l.sum}`, (await api("GET", `/api/races/${r.id}/files/${i}`)).files);
      $(`.lane[data-lane="${i}"] .lane-files`, main).innerHTML = laneFiles(r, l, i);
    }
    else if (act === "terminal") await api("POST", `/api/agents/${el.dataset.id}/terminal`);
    else if (act === "mg-fix") {
      const spot = spotOf(el);
      const { how } = el.dataset;
      el.disabled = true;
      const m = await api("POST", `/api/agents/${agentNow()}/git/fix`, { spot, how }).finally(() => (el.disabled = false));
      if (m.signin) return prSign(m, () => (closeSheet(), checkPr(agentNow(), true, spot)));
      if (m.status !== "done") return void (location.hash = `#/merge/${m.id}`);
      toast(m.why || (m.merged ? `Merged into ${m.base}` : `${m.branch} is up to date with ${m.from}`));
      loadGit(agentNow());
    }
    else if (act === "line-stop" || act === "line-more") await api("POST", `/api/projects/${app.project}/branches/${act.slice(5)}`);
    else if (act === "mg-load") await loadMerge();
    else if (act === "mg-stop") await api("POST", `/api/merges/${mergeId()}/stop`);
    else if (act === "mg-again") await api("POST", `/api/merges/${mergeId()}/again`, { by: el.dataset.by });
    else if (act === "mg-drop") {
      const m = mergeById(mergeId());
      if (confirm(`Drop this merge? The fixes are deleted, and ${m.branch} stays as it is.`)) await api("POST", `/api/merges/${m.id}/drop`);
    }
    else if (act === "mg-keep") {
      el.disabled = true;
      const from = location.hash;
      const m = await api("POST", `/api/merges/${mergeId()}/keep`).finally(() => (el.disabled = false));
      toast(m.why || (m.merged ? `Merged into ${m.base}` : `${m.branch} is updated`));
      if (location.hash === from) location.hash = `#/agent/${m.agentId}`;
    }
    else if (act === "mg-pick") await api("POST", `/api/merges/${mergeId()}/pick`, { file: el.dataset.file, n: el.dataset.n, pick: el.dataset.pick });
    else if (act === "mg-leave") await api("POST", `/api/merges/${mergeId()}/leave`, { file: el.dataset.file, off: !!el.dataset.off });
    else if (act === "mg-edit") editSheet(el.dataset.file, Number(el.dataset.n));
    else if (act === "mg-out") {
      const { k } = el.dataset;
      if (app.diffs.delete(k)) return el.nextElementSibling.remove();
      const { text } = await api("GET", `/api/merges/${mergeId()}/test`);
      const html = `<pre>${esc(text.trim() || "It printed nothing.")}</pre>`;
      app.diffs.set(k, html);
      el.insertAdjacentHTML("afterend", html);
    }
    else if (act === "debate-new" || act === "debate-back") {
      app.newDebate = act === "debate-new";
      render();
    }
    else if (act === "gif-run") await gifSheet(id, app.view?.endsWith("/replay") && app.replay?.id === id ? app.replay.run : undefined);
    else if (act === "share-run") await shareSheet(id, app.view?.endsWith("/replay") && app.replay?.id === id ? app.replay.run : undefined);
    else if (act === "clear") {
      if (confirm("Clear this agent's history and live view? Its folder stays.")) await api("POST", `/api/agents/${id}/clear`);
    } else if (act === "del-agent") {
      await deleteSheet(id);
    } else if (act === "del-now") {
      await api("DELETE", `/api/agents/${id}`);
      if (el.isConnected) closeSheet();
    } else if (act === "archive") {
      if (!sheet.hidden) closeSheet();
      await putAway(id);
    } else if (act === "unarchive") {
      el.disabled = true;
      await bringBack(id).finally(() => (el.disabled = false));
    } else if (act === "free-agent") await freeSheet(id);
    else if (act === "free-now") {
      el.disabled = true;
      await freeNow(id).finally(() => (el.disabled = false));
    } else if (act === "del-key") {
      if (confirm(app.clis[el.dataset.key] ? "Remove this account from mun? Its folder and sign-in stay on this computer." : "Remove this key from mun?")) {
        await api("DELETE", `/api/keys/${el.dataset.key}`);
        await refresh();
        render();
      }
    } else if (act === "add-app") {
      appSheet();
    } else if (act === "del-app") {
      if (confirm("Remove this agent app from mun? It stays on this computer.")) {
        await api("DELETE", `/api/keys/${el.dataset.key}`);
        await refresh();
        render();
      }
    } else if (act === "expand") {
      el.setAttribute("aria-expanded", el.classList.toggle("open"));
    } else if (act === "merge") {
      await mergeSheet(agentNow(), spotOf(el));
    } else if (act === "unmerge") {
      const g = await api("POST", `/api/agents/${app.live.id}/git/unmerge`, { spot: spotOf(el) });
      toast(`${g.base} is back to before the merge`);
    } else if (act === "pr") {
      await prSheet(agentNow(), spotOf(el));
    } else if (act === "pr-files") {
      const p = app.pr;
      const had = p.files.length;
      p.files = (await api("GET", `/api/agents/${p.agent}/pr/${p.id}/files`)).files;
      if (!el.isConnected) return;
      el.insertAdjacentHTML("beforebegin", p.files.slice(had).map((f, i) => pickRow(f, had + i)).join(""));
      $(`[data-act="pr-diff"][data-n="${had}"]`, sheet).focus();
      el.remove();
    } else if (act === "pr-out") {
      if (app.pr.site) await api("POST", "/api/hosts/out", { url: app.pr.site.url });
      else await api("DELETE", "/api/github");
      await prSheet(app.pr.agent, app.pr.spot);
    } else if (act === "track-out") {
      await api("DELETE", "/api/issues/signin", { link: app.issue.link });
      await issueLook(app.issue.link);
    } else if (act === "pr-check") {
      const id = app.live.id;
      const spot = spotOf(el);
      el.textContent = "Checking…";
      await checkPr(id, true, spot);
      await loadGit(id);
    } else if (act === "pr-signin") {
      const id = app.live.id;
      const spot = spotOf(el);
      const { pr, site, now } = app.git[spot];
      prSign({ repo: pr.repo, site, service: now.service }, () => (closeSheet(), checkPr(id, true, spot)));
    } else if (act === "pr-fix") {
      fixSheet(app.live.id, spotOf(el));
    } else if (act === "pr-back") {
      fixSheet(app.fix.agent, app.fix.spot, app.fix.ids);
    } else if (act === "pr-coming") {
      await comingSheet(app.live.id, spotOf(el));
    } else if (act === "pr-send") {
      const form = el.closest("form");
      const { title, text } = Object.fromEntries(new FormData(form));
      const { off: skip } = app.pr;
      el.disabled = true;
      $(".err", form).hidden = true;
      const out = await api("POST", `/api/agents/${app.pr.agent}/pr/send`, { id: app.pr.id, spot: app.pr.spot, title, text, titles: titlesIn(form), skip }).catch((err) => showErr(err.message, form)).finally(() => (el.disabled = false));
      if (!out) return;
      if (form.isConnected) closeSheet();
      const { pull, mark } = siteOf(app.pr);
      toast(`${app.pr.pr ? "Added to" : "Opened"} ${pull} ${mark}${out.number}`);
    } else if (act === "step") {
      stopPlay();
      showStep(app.replay.step + Number(el.dataset.by));
      sayStep();
    } else if (act === "play") {
      if (app.replay.timer) return stopPlay();
      if (app.replay.step === app.replay.runs[app.replay.run].events.length - 1) showStep(0);
      el.textContent = "Pause";
      app.replay.timer = setInterval(() => showStep(app.replay.step + 1), 1000);
    } else if (act === "team") {
      teamSheet(app.teams.find((t) => t.id === el.dataset.id));
    } else if (act === "import-team") {
      importSheet();
    } else if (act === "export-team") {
      await exportTeam();
    } else if (act === "add-mcp") {
      mcpSheet();
    } else if (act === "mcp-access") {
      mcpAccessSheet(app.mcp.find((s) => s.id === el.dataset.id));
    } else if (act === "add-notes") {
      notesSheet(el.dataset.name);
    } else if (act === "keys") {
      keysSheet();
    } else if (act === "bring-mcp") {
      openSheet(bringHtml((await api("POST", "/api/mcp/look")).apps));
    } else if (act === "drop-mcp") {
      app.mcp = (await api("DELETE", `/api/mcp/${el.dataset.id}`)).servers;
    } else if (act === "retry-mcp") {
      app.mcp = (await api("POST", `/api/mcp/${el.dataset.id}/retry`)).servers;
      signIn(app.mcp.find((s) => s.id === el.dataset.id));
    } else if (act === "signin-mcp") {
      const back = new URL(el.dataset.url).searchParams.get("redirect_uri");
      if (!back || new URL(back).port === location.port) return window.open(el.dataset.url);
      app.mcp = (await api("POST", `/api/mcp/${el.dataset.id}/retry`)).servers;
      signIn(app.mcp.find((s) => s.id === el.dataset.id));
    } else if (act === "new-link") {
      linkSheet(await api("POST", "/api/devices/code", {}));
    } else if (act === "drop-device") {
      const { more } = await api("DELETE", `/api/devices/${el.dataset.id}`);
      if (more) toast(`Signed out, and ${more} more that it let in`);
    } else if (act === "bridge") {
      bridgeSheet(el.dataset.kind);
    } else if (act === "plug-add") plugAddSheet();
    else if (act === "shelf-get") await getPlugin(el);
    else if (act === "plug-cancel") {
      closeSheet();
      await api("DELETE", `/api/plugins/stage/${el.dataset.stage}`);
    } else if (act === "plug-install") {
      el.disabled = true;
      el.textContent = "Adding…";
      try {
        const p = await api("POST", "/api/plugins/install", { stage: el.dataset.stage });
        closeSheet();
        addedToast(p);
      } catch (err) {
        el.disabled = false;
        el.textContent = "Add Plugin";
        const box = $(".err", sheet);
        box.textContent = err.message;
        box.hidden = false;
      }
    } else if (act === "plug-set") plugSetSheet(app.plugins.find((p) => p.id === el.dataset.id));
    else if (act === "plug-log") {
      const p = app.plugins.find((x) => x.id === el.dataset.id);
      openSheet(`<h2>${esc(p.name)} Log</h2><pre class="peek">${p.log.map((l) => `${new Date(l.at).toLocaleTimeString()}  ${esc(l.text)}`).join("\n")}</pre><div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
    } else if (act === "plug-allow") {
      await api("PATCH", `/api/plugins/${el.dataset.id}`, { allow: el.dataset.what });
    } else if (act === "plug-drop") {
      const p = app.plugins.find((x) => x.id === el.dataset.id);
      if (confirm(`Remove ${p.name}? Its settings and saved data go too.`)) await api("DELETE", `/api/plugins/${p.id}`);
    } else if (act === "unbridge") {
      app.bridge = (await api("DELETE", `/api/bridge/${el.dataset.kind}`)).bridge;
      render();
    } else if (act === "command") {
      const got = await api(el.dataset.on ? "POST" : "DELETE", "/api/term/command").catch((err) => ({ command: { ...app.command, error: err.message } }));
      app.command = got.command;
      render();
    } else if (act === "add-trigger") {
      triggerSheet();
    } else if (act === "add-hook") {
      hookSheet();
    } else if (act === "drop-trigger") {
      await api("DELETE", `/api/agents/${app.live.id}/triggers/${el.dataset.id}`);
    } else if (act === "add-schedule") {
      scheduleSheet();
    } else if (act === "drop-schedule") {
      await api("DELETE", `/api/agents/${app.live.id}/schedules/${el.dataset.id}`);
    } else if (act === "forget") {
      await api("DELETE", `/api/agents/${app.live.id}/memory/${el.dataset.i}`);
    } else if (act === "guide-turn") await api("PATCH", "/api/guide", { at: el.dataset.dir, off: !!el.dataset.off });
    else if (act === "skill-turn") await api("PATCH", "/api/skills", { at: el.dataset.dir, off: !!el.dataset.off });
    else if (act === "skill-drop") await api("DELETE", "/api/skills", { at: el.dataset.dir, path: el.dataset.path });
    else if (act === "guide-drop") await api("DELETE", "/api/guide", { at: el.dataset.dir, path: el.dataset.path });
    else if (act === "drop-kind") await api("DELETE", `/api/kinds/${id}`);
    else if (act === "drop-rule") {
      const d = await api("DELETE", `/api/agents/${id}/rules/${el.dataset.i}`);
      const box = document.getElementById("rules");
      box ? (box.innerHTML = rulesHtml(d.rules)) : await loadRules();
    }
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("req-pill").onclick = () => showRequest(true);
document.getElementById("skip").onclick = focusTop;
