import { askLine } from "../asks.js";
import { app, here, projectName, names, cloud, short } from "../state.js";
import { esc, allControls, aria, statusPill, spentLine, controls, keyName, keyLinks } from "../text.js";
import { demoOffer } from "../demo.js";
import { canLine } from "./merges.js";

// the free way in was gone once one agent existed, right when a bad key made people look for it
const stuck = (list) => list.some((a) => a.status === "error") && !list.some((a) => a.spent?.output) && !app.demo;

const teams = () => (app.teams.length ? `<div class="grid teams">${app.teams.map((t) => `<button class="card team" data-act="team" data-id="${esc(t.id)}"><div class="top"><b>${esc(t.name)}</b><span class="muted">${t.agents.length} agents</span></div><div class="meta">${esc(t.about)}</div><div class="last">${t.agents.map((a) => esc(a.name)).join(", ")}</div></button>`).join("")}</div>` : "");

export function agentsPage() {
  const req = app.requests[0];
  const list = here("agents");
  return `<div class="page">
    <div class="head"><div><h1>Agents</h1><div class="sub">${list.length} agent${list.length === 1 ? "" : "s"} in ${esc(projectName())}</div></div>
    <div class="tools">${allControls(list)}${canLine() ? `<a class="btn" href="#/merges">Merge Branches</a>` : ""}${list.length ? `<button class="btn" data-act="export-team">Export Team</button>` : ""}<button class="btn" data-act="import-team">Import Team</button><button class="btn" data-act="issue">Fix an Issue</button><button class="btn blue" data-act="add-agent">New Agent</button></div></div>
    <div id="granite"></div>
    ${req ? `<div class="banner"><span><b>${esc(req.agent)}</b> ${esc(askLine(req))}</span><button class="btn blue small" data-act="review" ${aria(`Review ${req.agent}'s request`)}>Review</button></div>` : ""}
    ${list.length
      ? `<div class="grid">${list.map((a) => `<div class="card go" data-agent="${a.id}">
          <div class="top"><b role="heading" aria-level="2"><a class="open" href="#/agent/${a.id}">${esc(a.name)}</a></b><span class="right">${statusPill(a)}<button class="more" data-act="menu" data-id="${a.id}" title="More" aria-haspopup="menu" ${aria(`More for ${a.name}`)}>···</button></span></div>
          ${a.lead || a.full ? `<div class="meta tags">${a.lead ? `<span class="tag">Lead</span>` : ""}${a.full ? `<span class="tag danger">Full access</span>` : ""}</div>` : ""}
          <div class="meta mono">${esc(a.model)}</div>
          <div class="meta">${app.clis[a.keyId] ? esc(a.keyLabel) : `${esc(names[a.provider] || "")} · ${esc(a.keyLabel || "no key")}`}</div>
          <div class="meta" data-spent="${a.id}">${spentLine(a)}</div>
          <div class="last">${esc(a.last || a.role || "No activity yet")}</div>
          <div class="ctl" data-ctl="${a.id}">${controls(a, true)}</div></div>`).join("")}</div>${stuck(list) ? `<div class="quick">${demoOffer()}</div>` : ""}`
      : `<div class="empty"><h2>No agents yet</h2><div>Each agent gets its own folder and asks you before going outside it. Start with a ready-made team, or make your own agent.</div>${cloud().length ? `<button class="btn blue" data-act="add-agent">New Agent</button>` : ""}</div>
        <form class="quick" data-form="try"><b>Try one agent now</b><span class="muted">${cloud().length ? `Pick a key${cloud().some((k) => k.app) ? " or an app" : ""} and start chatting. No box or download needed.` : "Paste an API key from Anthropic, OpenAI, Google or OpenRouter and start chatting. No box or download needed."}</span>
          <div class="go">${cloud().length ? `<select name="keyId" aria-label="API key">${cloud().map((k) => `<option value="${k.id}" ${k.id === app.fresh ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>` : `<input name="secret" type="password" autocomplete="off" placeholder="sk-ant-…, sk-… or AIza…" aria-label="API key" required>`}<button class="btn blue">Start</button></div><div class="err" role="alert" hidden></div>${cloud().length ? `<div class="keys">${keyLinks()}</div>` : `<div class="demo"><span class="muted">ChatGPT Plus and Pro work without an API key.</span><button type="button" class="btn" data-act="chatgpt">Sign in with ChatGPT</button></div>`}${demoOffer()}</form>
        ${teams()}`}
    ${app.templates.length ? `<section class="group saved"><div class="group-head"><h2>Templates</h2></div><div class="list">${app.templates.map((t) => `<div class="row"><div class="grow"><b>${esc(t.name)}</b> <span class="muted mono">${esc(t.model)}</span>${t.full ? ` <span class="tag danger">Full access</span>` : ""}<div class="muted">${esc(t.role || "No role")}${t.folder ? ` · ${esc(short(t.folder))}` : ""}</div></div><button class="btn small" data-act="use-tpl" data-id="${t.id}" ${aria(`Use ${t.name}`)}>Use</button><button class="btn small red" data-act="del-tpl" data-id="${t.id}" ${aria(`Remove ${t.name}`)}>Remove</button></div>`).join("")}</div></section>` : ""}
    ${list.length && app.teams.length ? `<section class="group ready"><div class="group-head"><h2>Teams</h2></div>${teams()}</section>` : ""}
  </div>`;
}
