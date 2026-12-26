import { app, PAGE, agentById } from "./state.js";
import { $ } from "./text.js";
import { main, toast, scrollEnd, sheet, drawSoon, later } from "./draw.js";
import { focusPage } from "./focus.js";
import { label } from "./sheet.js";
import { paintDemo } from "./demo.js";
import { rulesPage, loadRules } from "./pages/rules.js";
import { plugPage, paintPanels } from "./plug.js";
import { projectsPage } from "./pages/projects.js";
import { tasksPage } from "./pages/tasks.js";
import { changesPage, loadChanges, branchPage, loadBranch } from "./pages/changes.js";
import { chatPage, jump, paintBusy } from "./pages/chat.js";
import { loadOld, loadOldList, oldChatPage, oldPage } from "./pages/old.js";
import { livePage, loadLive } from "./pages/agent.js";
import { logPage, loadLog } from "./pages/log.js";
import { stopPlay, replayPage, loadReplay } from "./pages/replay.js";
import { debatePage, loadDebate } from "./pages/debate.js";
import { racePage, loadRace } from "./pages/race.js";
import { mergesPage, loadMerges } from "./pages/merges.js";
import { mergePage, loadMerge } from "./pages/merge.js";
import { scoresPage, loadScores } from "./pages/scores.js";
import { keysPage } from "./pages/keys.js";
import { loadOllama, localPage, graniteBanner } from "./pages/local.js";
import { agentsPage } from "./pages/agents.js";
import { shelfPage, loadShelf } from "./pages/plugins.js";
import { settingsPage, routerModels, loadMemory } from "./pages/settings.js";
import { routerPage, loadRoutes } from "./pages/router.js";
import { dashPage, paintDash, countBoxes, reading } from "./pages/dashboard.js";
import { boxLogPage, loadBoxLog } from "./pages/boxlog.js";
import { rest } from "./screen.js";
import { side } from "./side.js";
import { asking } from "./ask.js";
import { showRequest } from "./sheet.js";
import { askLeft, paintPlans } from "./plans.js";

function render() {
  const hash = location.hash.slice(2) || "agents";
  stopPlay();
  reading();
  const moved = app.view && app.view !== hash;
  if (moved) app.replay = null;
  app.view = hash;
  reading();
  if (moved) main.scrollTop = 0;
  if (moved) app.rows = PAGE;
  app.live = null;
  app.find = "";
  app.tray = [];
  if (hash.startsWith("agent/") && hash.endsWith("/changes")) {
    const id = hash.split("/")[1];
    main.innerHTML = changesPage(id);
    if (agentById(id)) loadChanges(id).catch((e) => toast(e.message));
  } else if (/^agent\/\w+\/branch(\/|$)/.test(hash)) {
    const id = hash.split("/")[1];
    main.innerHTML = branchPage(id);
    if ($("#branch", main)) loadBranch(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/") && hash.endsWith("/replay")) {
    const id = hash.split("/")[1];
    main.innerHTML = replayPage(id);
    if (agentById(id)) loadReplay(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/") && hash.endsWith("/log")) {
    const id = hash.split("/")[1];
    main.innerHTML = logPage(id);
    if (agentById(id)) loadLog(id).catch((e) => toast(e.message));
  } else if (hash.startsWith("agent/")) {
    const id = hash.split("/")[1];
    main.innerHTML = livePage(id);
    rest();
    if (agentById(id)) loadLive(id).catch((e) => toast(e.message));
  } else if (hash === "chat") {
    main.innerHTML = chatPage();
    paintDemo();
    paintBusy();
    scrollEnd(true);
  } else if (hash === "old") {
    main.innerHTML = oldPage();
    loadOldList().catch((e) => toast(e.message));
  } else if (/^old\/\w+\/\d+$/.test(hash)) {
    const [, id, n] = hash.split("/");
    main.innerHTML = oldChatPage();
    loadOld(id, Number(n)).catch((e) => toast(e.message));
  } else if (hash === "race") {
    main.innerHTML = racePage();
    loadRace().catch((e) => toast(e.message));
  } else if (hash === "merges") {
    main.innerHTML = mergesPage();
    loadMerges().catch((e) => toast(e.message));
  } else if (hash.startsWith("merge/")) {
    main.innerHTML = mergePage(hash.slice(6));
    loadMerge().catch((e) => toast(e.message));
  } else if (hash === "debate") {
    main.innerHTML = debatePage();
    scrollEnd(true);
    loadDebate().catch((e) => toast(e.message));
  } else if (hash === "dashboard") {
    main.innerHTML = dashPage();
    paintDash();
    countBoxes();
  } else if (hash === "tasks") main.innerHTML = tasksPage();
  else if (hash === "rules") {
    main.innerHTML = rulesPage();
    loadRules().catch((e) => toast(e.message));
  } else if (hash === "scores") {
    main.innerHTML = scoresPage();
    loadScores().catch((e) => toast(e.message));
  } else if (hash === "plugins") {
    main.innerHTML = shelfPage();
    loadShelf().catch((e) => toast(e.message));
  } else if (hash === "projects") main.innerHTML = projectsPage();
  else if (hash === "keys") {
    main.innerHTML = keysPage();
    for (const k of app.keys) if (k.provider === "ollama" && !k.local) loadOllama(k.id);
  } else if (hash === "local") {
    main.innerHTML = localPage();
    loadOllama("local");
  } else if (hash === "settings") {
    main.innerHTML = settingsPage();
    routerModels(app.settings.router?.keyId);
    loadMemory().catch((e) => toast(e.message));
  } else if (hash === "router") {
    main.innerHTML = routerPage();
    loadRoutes().catch((e) => toast(e.message));
  } else if (hash.startsWith("p/")) plugPage(hash);
  else if (hash === "boxlog") {
    main.innerHTML = boxLogPage();
    loadBoxLog().catch((e) => toast(e.message));
  }
  else {
    main.innerHTML = agentsPage();
    graniteBanner().catch(() => {});
  }
  paintPanels(hash);
  paintPlans();
  if (/^(dashboard|keys|chat|race|merge\/\w+|agent\/\w+)$/.test(hash)) askLeft();
  side();
  if (hash === "debate" || hash === "race") label(main);
  const h = $("h1", main);
  document.title = h ? `${($("[data-agent]", h) || h).textContent} · mun` : "mun";
  if (moved && sheet.hidden) focusPage();
  if (moved && !asking()) showRequest();
  const to = app.jump;
  app.jump = null;
  if (to && hash === "chat") jump(to);
}

function rerender() {
  if (app.view === "dashboard") dashSoon(), side();
  else if (!/^(agent\/|merge\/|p\/|old)/.test(app.view || "") && !["chat", "debate", "race", "merges", "rules", "scores", "plugins"].includes(app.view)) render();
  else side();
}

export const dashSoon = () => app.view === "dashboard" && drawSoon("dash", paintDash);

later({ render, rerender });
