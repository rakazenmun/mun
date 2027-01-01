import { askLine, unhide } from "./asks.js";
import * as lines from "./lines.js";
import { app, api, names, agentById, raceNow, inHere, cloud, here, tab, reposOf } from "./state.js";
import { $, words, statusPill, controls, spentLine, found, plain } from "./text.js";
import { toast, render, say, main, rerender, sheet, atEnd, scrollEnd } from "./draw.js";
import { asking } from "./ask.js";
import { keyHint } from "./needs.js";
import { showRequest } from "./sheet.js";
import { boxHtml, wallHtml, setting, boxBar } from "./box.js";
import { screenCtl, screenNote, paintScreen, retryScreen } from "./screen.js";
import { paintDemo } from "./demo.js";
import { born, paintOffers, saidHtml, loadRules, loadGuide, loadSkills, rulesHtml } from "./pages/rules.js";
import { liveOutput, missed } from "./events.js";
import { plug, loadPlugins } from "./plug.js";
import { loadChanges } from "./pages/changes.js";
import { loadBranch } from "./pages/review.js";
import { triggersHtml, schedulesHtml } from "./sheets/schedule.js";
import { loadGit } from "./sheets/pr.js";
import { paintSetup } from "./sheets/ready.js";
import { showSpend } from "./sheets/spend.js";
import { oldNews } from "./pages/old.js";
import { offersHere, paintCmp, paintTo, paintBusy, paintGoing, cmpHtml, chatHtml, showChat } from "./pages/chat.js";
import { bossAgent, bossJobs, loadBoss, paintBoss } from "./pages/boss.js";
import { paintGoal, paintNow, feedLive, refreshFiles, notesHtml, loadLive } from "./pages/agent.js";
import { logHtml } from "./pages/log.js";
import { debateLive, debateNow, paintDebate, paintUp } from "./pages/debate.js";
import { laneWords, testWords, paintRace, lanePill, laneNums, laneSpend, raceLive, raceOutput } from "./pages/race.js";
import { mergeById, mergeOn, waits, paintMerge, mergeLive } from "./pages/merge.js";
import { loadMerges } from "./pages/merges.js";
import { loadScores } from "./pages/scores.js";
import { usageLine } from "./pages/keys.js";
import { loadOllama, paintModels, runtimeHtml } from "./pages/local.js";
import { paintGetting } from "./free.js";
import { appNote } from "./sheets/agent.js";
import { backTo } from "./sheets/key.js";
import { paintShelf } from "./pages/plugins.js";
import { mcpHtml, bridgeHtml, devicesHtml } from "./pages/settings.js";
import { routeHtml } from "./pages/router.js";
import { paintBoxLog } from "./pages/boxlog.js";
import { isSettings } from "./places.js";
import { side, paintSaves } from "./side.js";
import { hear } from "./sound.js";
import { linkIn, newFiles } from "./files.js";
import { onVoice } from "./voice.js";
import { dashSoon } from "./render.js";
import { paintPlans } from "./plans.js";
import { notify } from "./notify.js";
import { look, putLook } from "./kept.js";
import { pagesSoon } from "./page.js";
import { onSite } from "./site.js";
import { onCatchup } from "./away.js";
import { onArchived, paintArchive } from "./pages/archive.js";
import { touch } from "./phone.js";

const LOGS = 3000;

function trim(list, box) {
  if (list.length > LOGS) list.shift();
  while (box.children.length > LOGS) box.lastChild.remove();
}

const parts = (a) => a && JSON.stringify([!!a.screen, reposOf(a).map((r) => [r.name, r.folder, !!r.git])]);

function redraw() {
  const was = look();
  render();
  putLook(was);
}

export function onEvent(p) {
  if (app.live && app.live.id === (p.agentId || p.agent?.id) && ["files", "changes", "agent", "now"].includes(p.op)) pagesSoon(app.live.id);
  for (const h of [...plug.hears]) if (h.op === p.op || h.op === "*") try {
    h.fn(p);
  } catch {}
  notify(p);
  hear(p);
  if (p.op === "toast") return toast(p.text);
  if (p.op === "quitting") {
    app.quitting = p.on;
    return paintSaves();
  }
  if (p.op === "saves") {
    if (app.saves.stuck && !p.saves.stuck) toast("Everything is saved again");
    app.saves = p.saves;
    return paintSaves();
  }
  if (p.op === "devices") {
    app.devices = p.devices;
    const box = document.getElementById("devices");
    if (box) box.innerHTML = devicesHtml();
    return;
  }
  if (p.op === "catchup") {
    onCatchup(p.catchup);
    dashSoon();
    return side();
  }
  if (p.op === "site") return onSite(p), paintNow();
  if (p.op === "old") return oldNews(p);
  if (p.op === "plugins") {
    app.plugins = p.plugins;
    return api("GET", "/api/state").then(async (s) => {
      Object.assign(names, s.names);
      app.providers = s.providers;
      await loadPlugins();
      paintShelf();
      if (app.view === "dashboard" || (isSettings(app.view) && !/^settings\/import/.test(app.view) && !["rules", "router", "local", "keys"].includes(app.view)) || /^(p\/|agent\/\w+$)/.test(app.view || "")) render();
      else side();
    });
  }
  if (p.op === "rules") {
    const news = p.offers.filter((o) => o.state === "open" && !app.offers.some((x) => x.id === o.id));
    Object.assign(app, { rules: p.rules, offers: p.offers });
    for (const o of news.filter((o) => offersHere().includes(o))) {
      born.set(o.id, Date.now());
      say(`${agentById(o.agentId).name} has a rule for you: ${o.text}`);
    }
    paintOffers(news.filter((o) => offersHere().includes(o)));
    const box = document.getElementById("said");
    if (box) box.innerHTML = saidHtml(app.live?.id || app.view.split("/")[1]);
    if (app.view === "rules") loadRules().catch(() => {});
    dashSoon();
    return side();
  }
  if (p.op === "race") {
    const old = raceNow();
    app.races = app.races.filter((x) => x.id !== p.race.id).concat(p.race).sort((a, b) => a.at - b.at);
    if (inHere(p.race)) p.race.lanes.forEach((l, i) => {
      const was = old?.id === p.race.id && old.lanes[i].state;
      if (p.race.status === "open" && was === "running" && l.state !== was) say(`${l.name}: ${laneWords[l.state]}`);
      const ran = old?.id === p.race.id && old.lanes[i].test?.state;
      if (p.race.status === "open" && ran === "running" && l.test?.how) say(`${l.name}'s test: ${testWords[l.test.state]}`);
    });
    paintRace(old);
    paintGoing();
    dashSoon();
    return side();
  }
  if (p.op === "merge") {
    const m = p.merge;
    const old = mergeById(m.id);
    app.merges = app.merges.filter((x) => x.id !== m.id).concat(m).sort((a, b) => a.at - b.at);
    if (inHere(m) && old && mergeOn(old) && m.status === "open") say(`${m.name} ${waits(m)}`);
    paintMerge(m);
    if (app.view === "merges") loadMerges().catch(() => {});
    if (app.live?.id === m.agentId && old?.status !== m.status && app.view === `agent/${m.agentId}`) loadGit(m.agentId);
    dashSoon();
    return side();
  }
  if (p.op === "clash") return app.live?.id === p.agentId && app.view === `agent/${p.agentId}` && loadGit(p.agentId);
  if (p.op === "line") {
    app.lines = app.lines.filter((l) => l.project !== p.line.project).concat(p.line.list.length ? p.line : []);
    if (app.view === "merges") loadMerges().catch(() => {});
    return;
  }
  if (p.op === "scores") return ["scores", "dashboard"].includes(app.view) && loadScores().catch(() => {});
  if (p.op === "agent" && p.agent.fix) return;
  if (p.op === "agent" && p.agent.boss) return bossAgent(p.agent);
  if (p.op === "boss-jobs") return bossJobs(p);
  if (p.op === "agent" && p.agent.race) {
    const r = app.races.find((r) => r.id === p.agent.race);
    const i = r?.status === "open" ? r.lanes.findIndex((l) => l.id === p.agent.id) : -1;
    if (i < 0) return;
    const l = r.lanes[i];
    const on = p.agent.status === "working" && !p.agent.line;
    if (on && !l.since) l.since = Date.now();
    if (!on && l.since) Object.assign(l, { ms: l.ms + Date.now() - l.since, since: 0 });
    Object.assign(l, { spent: p.agent.spent, now: { status: p.agent.status, line: p.agent.line, until: p.agent.until } });
    const box = app.view === "race" && raceNow() === r && !app.newRace && $(`.lane[data-lane="${i}"]`, main);
    if (!box) return;
    $(".lane-pill", box).innerHTML = lanePill(l);
    $(".lane-nums", box).innerHTML = laneNums(l);
    return;
  }
  if (p.op === "agent") {
    const i = app.agents.findIndex((a) => a.id === p.agent.id);
    if (["error", "budget", "limit"].includes(p.agent.status) && app.agents[i]?.status !== p.agent.status) say(`${p.agent.name}: ${words[p.agent.status]}`);
    const broke = (app.agents[i]?.status === "budget") !== (p.agent.status === "budget");
    // a page opened right as its agent was made stayed "gone", or never got its branch
    const early = i < 0 ? app.view.startsWith(`agent/${p.agent.id}`) || (["debate", "race"].includes(app.view) && $(".empty", main)) : app.view === `agent/${p.agent.id}` && parts(app.agents[i]) !== parts(p.agent);
    if (i < 0) app.agents.push(p.agent);
    else app.agents[i] = p.agent;
    if (early) redraw();
    if (i < 0) paintTo();
    if (broke && app.view === "debate") paintDebate();
    if (app.view === "agent/" + p.agent.id) {
      const box = document.getElementById("live-pill");
      if (box) box.innerHTML = statusPill(p.agent);
      paintSetup(p.agent);
      const on = document.getElementById("live-model");
      if (on) on.textContent = `${p.agent.model} · ${app.clis[p.agent.keyId] ? p.agent.keyLabel : names[p.agent.provider] || ""}`;
      const ctl = $(`[data-ctl="${p.agent.id}"]`, main);
      if (ctl) ctl.innerHTML = controls(p.agent);
      const sc = main.querySelectorAll(".screen-ctl");
      if (sc.length) {
        for (const el of sc) el.innerHTML = screenCtl(p.agent);
        $(".screen", main).classList.toggle("held", p.agent.held);
        document.getElementById("screen-note").innerHTML = screenNote(p.agent);
      }
    }
    paintCmp();
    paintBusy();
    paintNow();
    paintBoss();
    paintGetting();
    return rerender();
  }
  if (p.op === "now") {
    const a = agentById(p.agentId);
    if (!a) return;
    Object.assign(a, { now: p.now, fail: p.fail });
    paintBusy();
    paintUp();
    return paintNow();
  }
  if (p.op === "usage") {
    const k = app.keys.find((x) => x.id === p.keyId);
    if (!k) return;
    k.usage = p.usage;
    const el = $(`[data-usage="${k.id}"]`, main);
    if (el) el.textContent = usageLine(k);
    return;
  }
  if (p.op === "signin") {
    if (p.error) return toast(`ChatGPT sign-in didn't finish: ${p.error}`);
    refresh().then(() => {
      const next = p.key.plan && backTo();
      if (p.key.plan) app.fresh = p.key.id;
      render();
      if (next) next(p.key.id);
    });
    return toast(p.key.plan ? `Signed in to ChatGPT as ${p.key.label}` : "Signed in, but plan usage wasn't shared");
  }
  if (p.op === "clis") {
    const had = cloud().length;
    app.clis = p.clis;
    appNote($('select[name="keyId"]', sheet)?.value);
    if (app.view === "keys" || (app.view === "agents" && !here("agents").length && cloud().length !== had)) render();
    return;
  }
  if (p.op === "left") {
    app.left = p.left;
    return paintPlans();
  }
  if (p.op === "budget") return toast(p.text);
  if (p.op === "spend") {
    const a = agentById(p.agentId);
    if (!a) return laneSpend(p);
    a.spent = p.spend.total;
    const el = $(`[data-spent="${a.id}"]`, main);
    if (el) el.textContent = spentLine(a);
    if (app.view === "agent/" + a.id || (a.boss && app.view === "boss")) showSpend(a, p.spend);
    return dashSoon();
  }
  if (p.op === "demo") {
    app.demo = p.demo?.status === "ready" ? null : p.demo;
    paintDemo();
    if (p.demo?.status !== "ready") return;
    return toast("The demo team is ready");
  }
  if (p.op === "pull") {
    app.pulls[`${p.keyId} ${p.model}`] = p;
    if (p.keyId === "local" && p.model === app.demo?.model) paintDemo();
    paintGetting();
    if (p.error) toast(p.error);
    // every bit of progress asked for the whole list again
    if (app.view === "keys" || app.view === "local") p.finished ? loadOllama(p.keyId) : paintModels(p.keyId);
    return;
  }
  if (p.op === "boxlog") {
    if (app.view !== "boxlog" || !app.boxlog) return;
    app.boxlog.push(p.entry);
    if (app.boxlog.length > 400) app.boxlog.shift();
    return paintBoxLog();
  }
  if (p.op === "wall") {
    app.wall = p.wall;
    const row = document.getElementById("wall");
    if (row) row.innerHTML = wallHtml();
    return dashSoon();
  }
  if (p.op === "box") {
    app.box = p.box;
    const row = document.getElementById("box");
    if (row) row.innerHTML = boxHtml();
    for (const w of document.querySelectorAll(".box-wait")) w.innerHTML = setting(p.box) ? boxBar(p.box) : "";
    paintScreen();
    dashSoon();
    if (p.box.status === "ready") retryScreen();
    return;
  }
  if (p.op === "voice") return onVoice(p.voice);
  if (p.op === "local") {
    const was = app.local.status;
    app.local = p.local;
    const box = document.getElementById("runtime");
    if (box) box.innerHTML = runtimeHtml();
    if (app.view === "local" && was !== p.local.status) ["running", "outside"].includes(p.local.status) ? loadOllama("local") : paintModels("local");
    if (app.demo) paintDemo();
    paintGetting();
    return;
  }
  if (p.op === "routing") {
    if (p.project !== app.project) return;
    if (p.on) app.routing.set(p.id, p);
    else app.routing.delete(p.id);
    return paintBusy();
  }
  if (p.op === "route") {
    if (!app.routes) return;
    app.routes.push(p.entry);
    const box = document.getElementById("routes");
    if (!box) return;
    if (app.routes.length === 1) box.innerHTML = "";
    box.insertAdjacentHTML("afterbegin", routeHtml(p.entry));
    trim(app.routes, box);
    return;
  }
  if (p.op === "ended") {
    const a = agentById(p.agentId);
    if (a) a.ended = p.ended;
    return;
  }
  if (p.op === "goal") {
    app.goals = app.goals.filter((g) => g.agentId !== p.goal.agentId).concat(p.goal);
    return paintGoal(p.goal);
  }
  if (p.op === "archived") {
    onArchived(p);
    paintTo();
    paintBoss();
    paintBusy();
    if (p.agent && app.view.split("/")[1] === p.agentId && app.view.startsWith("agent/")) return (location.hash = "#/agents");
    if (!p.agent && app.view === `archived/${p.agentId}`) return (location.hash = `#/agent/${p.agentId}`);
    return rerender();
  }
  if (p.op === "removed") {
    app.archived = app.archived.filter((a) => a.id !== p.agentId);
    if (app.view === `archived/${p.agentId}`) return (location.hash = "#/archived");
    if (app.view === "archived") paintArchive();
    app.agents = app.agents.filter((a) => a.id !== p.agentId);
    paintBoss();
    app.goals = app.goals.filter((g) => g.agentId !== p.agentId);
    paintTo();
    paintBusy();
    return app.view === "agent/" + p.agentId ? (location.hash = "#/agents") : rerender();
  }
  if (p.op === "event" || p.op === "delta") {
    missed?.push(p);
    if (app.view === "debate") return debateLive(p);
    if (app.view === "race") return raceLive(p);
    if (app.view.startsWith("merge/")) return mergeLive(p);
    return feedLive(p);
  }
  if (p.op === "output") {
    if (app.view === "race") return raceOutput(p);
    return app.live?.id === p.agentId && liveOutput(document.getElementById("feed"), p);
  }
  if (p.op === "log") {
    if (app.view !== `agent/${p.agentId}/log` || !app.logs) return;
    app.logs.push(p.entry);
    if (!found(p.entry, app.find)) return;
    const box = document.getElementById("log");
    if (!box.querySelector(".logrow")) box.innerHTML = "";
    box.insertAdjacentHTML("afterbegin", logHtml(p.entry));
    trim(app.logs, box);
    return;
  }
  if (p.op === "comments") return lines.hear(p);
  if (p.op === "changes") {
    lines.stale(p.agentId);
    if (app.view === `agent/${p.agentId}` || app.view === `agent/${p.agentId}/changes`) loadChanges(p.agentId);
    return;
  }
  if (p.op === "files") {
    newFiles(p.agentId);
    if (app.live?.id === p.agentId) refreshFiles(p.agentId);
    return;
  }
  if (p.op === "pr") {
    if (app.live?.id !== p.agentId) toast(`${p.name}'s ${p.what || "pull request"}: ${p.text}`);
    return;
  }
  if (p.op === "git") {
    if (app.view.startsWith(`agent/${p.agentId}/branch`)) loadBranch(p.agentId).catch((e) => toast(e.message));
    if (app.live?.id === p.agentId) loadGit(p.agentId);
    return;
  }
  if (p.op === "mcp") {
    app.mcp = p.servers;
    const box = document.getElementById("mcp");
    if (box) box.innerHTML = mcpHtml();
    return;
  }
  if (p.op === "bridge") {
    app.bridge = p.bridge;
    const box = document.getElementById("bridge");
    if (box) box.innerHTML = bridgeHtml();
    return;
  }
  if (p.op === "triggers") {
    if (app.live?.id === p.agentId) document.getElementById("triggers").innerHTML = triggersHtml(p.triggers);
    return;
  }
  if (p.op === "schedules") {
    if (app.live?.id === p.agentId) document.getElementById("schedules").innerHTML = schedulesHtml(p.schedules);
    return;
  }
  if (p.op === "kinds") {
    if (app.view === "rules") loadRules().catch(() => {});
    return;
  }
  if (p.op === "skills") {
    if (app.live) loadSkills(app.live.id).catch(() => {});
    if (app.view === "rules") loadRules().catch(() => {});
    return;
  }
  if (p.op === "guide") {
    if (app.live) loadGuide(app.live.id).catch(() => {});
    if (app.view === "rules") loadRules().catch(() => {});
    return;
  }
  if (p.op === "memory") {
    if (app.live?.id === p.agentId) document.getElementById("notes").innerHTML = notesHtml(p.notes);
    return;
  }
  if (p.op === "cleared") {
    if (app.live?.id === p.agentId) app.view === "boss" ? loadBoss() : loadLive(p.agentId);
    return;
  }
  if (p.op === "task" || p.op === "task-removed") {
    const at = app.tasks.findIndex((t) => t.id === (p.task?.id || p.id));
    const now = p.task ? [p.task] : [];
    if (at < 0) app.tasks.push(...now);
    else app.tasks.splice(at, 1, ...now);
    if (app.view === "tasks") render();
    else side();
    return;
  }
  if (p.op === "chat") {
    if (app.chat.some((m) => m.id === p.msg.id)) return;
    app.chat.push(p.msg);
    if (p.msg.from !== "user" && ["user", "everyone"].includes(p.msg.to) && inHere(p.msg)) say(`${p.msg.from}: ${plain(p.msg.text).slice(0, 300)}`);
    const id = p.msg.project || "main";
    if (p.msg.from === "user" && app.seen[id] !== undefined) app.seen[id]++;
    const grid = p.msg.re && document.querySelector(`#room .cmp[data-cmp="${p.msg.re}"]`);
    const stick = app.view === "chat" && (atEnd() || p.msg.from === "user");
    if (app.view === "chat" && grid) {
      grid.outerHTML = cmpHtml(app.chat.find((x) => x.id === p.msg.re));
      linkIn(document.getElementById("room"));
      scrollEnd(stick);
    } else if (app.view === "chat" && inHere(p.msg) && found([p.msg.from, p.msg.to, p.msg.text], app.find)) {
      const room = document.getElementById("room");
      const chat = here("chat").length;
      if (room.querySelector(".empty")) room.innerHTML = "";
      room.insertAdjacentHTML("beforeend", chatHtml(p.msg));
      linkIn(room);
      if (stick && room.children.length > app.rows + 100) showChat();
      app.seen[app.project] = chat;
      scrollEnd(stick);
    }
    dashSoon();
    return side();
  }
  if (p.op === "unsaid") {
    const gone = new Set(p.ids);
    const id = app.chat.find((m) => gone.has(m.id))?.project || "main";
    const mine = app.chat.filter((m) => (m.project || "main") === id);
    app.seen[id] -= mine.slice(0, app.seen[id]).filter((m) => gone.has(m.id)).length;
    app.chat = app.chat.filter((m) => !gone.has(m.id));
    if (app.view === "chat") for (const el of document.querySelectorAll("#room > [data-m], #room > [data-cmp]")) if (gone.has(el.dataset.m || el.dataset.cmp)) el.remove();
    dashSoon();
    return side();
  }
  if (p.op === "debate") {
    const d = debateNow();
    const turn = d?.id === p.debate.id && d.turn !== p.debate.turn;
    app.debates = app.debates.filter((x) => x.id !== p.debate.id).concat(p.debate);
    paintGoing();
    if (app.view !== "debate" || !inHere(p.debate)) return;
    if (turn || !d || d.status !== p.debate.status) app.dlive = {};
    if (!d || d.status !== p.debate.status) return render();
    return paintDebate();
  }
  if (p.op === "projects") {
    const mine = p.by === tab || (p.by === "app" && window.mun && !window.mun.far) || !p.projects.some((x) => x.id === app.project);
    const moved = mine && p.project !== app.project;
    Object.assign(app, { projects: p.projects, ...(mine && { project: p.project }) });
    if (moved) app.routing.clear();
    return moved ? render() : rerender();
  }
  if (p.op === "request") {
    if (app.requests.some((r) => r.id === p.request.id)) return;
    app.requests.push(p.request);
    side();
    showRequest();
    const line = `${p.request.agent} ${askLine(unhide(p.request))}`;
    if (asking() !== p.request.id) sheet.hidden && !asking() ? toast(touch.matches ? line : `${line}. ${keyHint} to answer.`) : say(line, true);
    paintNow();
    return rerender();
  }
  if (p.op === "answered") {
    app.requests = app.requests.filter((r) => r.id !== p.id);
    showRequest();
    paintNow();
    if (app.live) api("GET", `/api/agents/${app.live.id}/files`).then((d) => {
      const box = document.getElementById("rules");
      if (app.live && box) box.innerHTML = rulesHtml(d.rules);
    });
    if (app.view === "rules") loadRules().catch(() => {});
    return rerender();
  }
}

export const pile = [];
export let loads = 0;

export async function refresh() {
  loads++;
  try {
    Object.assign(app, await api("GET", "/api/state"));
  } finally {
    if (!--loads) pile.splice(0).forEach(onEvent);
  }
}
