import { closeAsk, openAsk } from "../ask.js";
import { app, agentById, api, short } from "../state.js";
import { esc, ruleText, aria, $ } from "../text.js";
import { sheet, main, atEnd, scrollEnd } from "../draw.js";
import { focusPage } from "../focus.js";
import { pin, up } from "../places.js";
import { openSheet, showRequest } from "../sheet.js";

const ruleIcons = {
  go: `<path d="M11 2.5L4.5 11.5H9.5L9 17.5L15.5 8.5H10.5z"/>`,
  ask: `<path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v6a2.5 2.5 0 0 1-2.5 2.5H9l-4 3v-3A2 2 0 0 1 3 12z"/><path d="M8.3 6.9a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.6-.9 1.2M10 11.6v.1"/>`,
  never: `<circle cx="10" cy="10" r="7"/><path d="M5.2 5.2l9.6 9.6"/>`,
};
const ruleIcon = (how) => `<svg class="rule-icon ${how}" viewBox="0 0 20 20" aria-hidden="true">${ruleIcons[how]}</svg>`;
const ruleShort = { go: "Usually doesn't ask", ask: "Should ask first", never: "Shouldn't do this" };

function ruleHead(how, name) {
  if (!name) return { go: "Agents usually don't ask", ask: "Agents should ask first", never: "Agents shouldn't do this" }[how];
  return `${name} ${{ go: "usually doesn't ask", ask: "should ask first", never: "shouldn't do this" }[how]}`;
}

function ruleNote({ how, kind, target, open }) {
  const t = `<span class="mono">${esc(target)}</span>`;
  if (how === "go") return `This stops questions in chat. mun still asks for permission like before${open ? `, but not ${kind === "site" ? `to reach ${t}` : `to run ${t}`}` : ""}.`;
  if (!kind) return how === "ask" ? "Told to ask you in chat, but it can forget." : "Told not to, but it can still get this wrong.";
  const does = {
    ask: { command: `mun also asks you before any command with ${t} in it.`, path: `mun also asks you before it changes ${t}.`, site: `mun also asks you each time it opens ${t}.` },
    never: { command: `mun also stops any command with ${t} in it.`, path: `mun also stops it from opening or changing ${t}.`, site: `mun also stops it from opening ${t}.` },
  }[how][kind];
  return `${does} A command written another way can still get past that.`;
}

const canOpen = (r, a) => r.how === "go" && !!a && !a.full && (r.kind === "site" || (r.kind === "command" && !app.settings.boxes));
const ruleBody = (r, name, note) => `<div class="rule-top">${ruleIcon(r.how)}<div><b>${esc(ruleHead(r.how, name))}</b><div class="rule-text">${ruleText(r.text)}</div>${note ? `<div class="muted rule-note">${note}</div>` : ""}</div></div>`;

// page
function ruleRow(r) {
  const a = agentById(r.agentId);
  return `<div class="row rule-row">${ruleBody(r, a?.name, ruleNote(r))}<button class="btn small" data-act="said-drop" data-id="${r.id}" ${aria(`Remove ${r.text}`)}>Remove</button></div>`;
}

export function rulesPage() {
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>Rules</h1><div class="sub">For agents in every project. mun's own asks come first.</div></div>
    <div class="tools"><button class="btn" data-act="add-notes">Add Notes</button><button class="btn blue" data-act="add-rule">Add Rule</button></div>${pin("rules")}</div>
    <div class="list" id="said-list"></div>
    <section class="group allowed"><div class="group-head"><h2>Allowed always</h2></div><div class="muted">Things you pressed Allow Always on. mun doesn't ask about these again.</div><div class="grid" id="allowed"><span class="muted">Loading…</span></div></section>
    <section class="group allowed"><div class="group-head"><h2>Notes for every agent</h2></div><div class="muted">How you like things done, in every project. They can't get an agent past an ask or a rule.</div><div class="grid" id="yours"><span class="muted">Loading…</span></div></section>
    <section class="group allowed"><div class="group-head"><h2>Project notes</h2></div><div class="muted">AGENTS.md, CLAUDE.md and rules from Cursor, Windsurf and Copilot you answered for. Remove one and mun asks again.</div><div class="grid" id="guides"><span class="muted">Loading…</span></div></section>
    <section class="group allowed"><div class="group-head"><h2>Skills and commands</h2></div><div class="muted">Files you answered for. Remove one and mun asks again.</div><div class="grid" id="skill-list"><span class="muted">Loading…</span></div></section>
  </div>`;
}

export async function loadRules() {
  const { rules, allowed, kinds, guide, skills } = await api("GET", "/api/rules");
  app.rules = rules;
  if (app.view !== "rules") return;
  document.getElementById("said-list").innerHTML = rules.length ? rules.map(ruleRow).join("") : `<div class="row muted">No rules yet. Tell an agent something like "never touch the main branch", or add one here.</div>`;
  const [mine] = guide.filter((g) => g.yours);
  document.getElementById("yours").innerHTML = mine ? yoursHtml(mine) : `<span class="muted">Nothing yet.</span>`;
  const others = guide.filter((g) => !g.yours);
  document.getElementById("guides").innerHTML = others.length ? others.map((g) => `<div class="card"><div class="top"><b class="mono path">${esc(short(g.at))}</b>${guideSwitch(g)}</div>${guideRows(g, true)}</div>`).join("") : `<span class="muted">Nothing yet.</span>`;
  document.getElementById("skill-list").innerHTML = skills.length ? skills.map((g) => `<div class="card"><div class="top"><b class="mono path">${g.own ? "Yours" : esc(short(g.at))}</b>${skillSwitch(g)}</div>${g.off ? `<div class="muted">Off. Agents don't get these, and / doesn't show them.</div>` : g.files.map((f) => skillRow(f, g.at)).join("")}</div>`).join("") : `<span class="muted">Nothing yet.</span>`;
  const list = app.agents.filter((a) => a.full || allowed[a.id]?.length);
  const shared = [...new Set(kinds.map((k) => k.at))].map((at) => `<div class="card"><div class="top"><b class="mono path">${esc(short(at))}</b><span class="muted">Every agent</span></div>${kinds.filter((k) => k.at === at).map((k) => `<div class="rule"><div class="what"><div class="kind">${k.site ? "Site" : "Behind the wall"}</div><div class="mono">${esc(k.name)}</div></div><button class="link" data-act="drop-kind" data-id="${k.id}" ${aria(`Remove ${k.name}`)}>Remove</button></div>`).join("")}</div>`).join("");
  document.getElementById("allowed").innerHTML = shared + (list.length ? list.map((a) => `<div class="card"><div class="top"><b>${esc(a.name)}</b>${app.projects.length > 1 ? `<span class="muted">${esc(app.projects.find((p) => p.id === (a.project || "main"))?.name || "")}</span>` : ""}</div>${a.full ? `<div class="muted">Everything. This agent has full access.</div>` : rulesHtml(allowed[a.id], a.id)}</div>`).join("") : shared ? "" : `<span class="muted">Nothing yet.</span>`);
}

export function rulesHtml(rules, id = app.live?.id) {
  const kinds = { path: "Path", web: "Site", command: "Command", open: "Open links", helper: "Helpers", text: "Tool in text" };
  return rules.map((r, i) => `<div class="rule"><div class="what"><div class="kind">${kinds[r.kind] || "Tool"}${r.act ? ` · ${r.act}` : ""}${r.repo ? ` · in ${r.repo}` : ""}</div><button class="mono val" data-act="expand" aria-expanded="false" title="${esc(short(r.target))}">${esc(short(r.target))}</button></div><button class="link" data-act="drop-rule" data-id="${id}" data-i="${i}" ${aria(`Remove ${short(r.target)}`)}>Remove</button></div>`).join("");
}

const saidFor = (id) => app.rules.filter((r) => !r.agentId || r.agentId === id);

export function saidHtml(id) {
  const list = saidFor(id);
  if (!list.length) return `<div class="muted">No rules yet.</div>`;
  return list.map((r) => `<div class="said">${ruleIcon(r.how)}<div><div class="kind">${ruleShort[r.how]}</div>${ruleText(r.text)}</div></div>`).join("");
}

// sheet
export function ruleSheet() {
  openSheet(`<h2>Add a Rule</h2><p>Your agents get it in your words.</p>
  <form data-form="rule"><input type="hidden" name="how" value="go">
    <label>Kind</label><div class="seg" data-seg="how">${[["go", "Don't Ask"], ["ask", "Ask First"], ["never", "Never"]].map(([v, t]) => `<button type="button" data-v="${v}" class="${v === "go" ? "on" : ""}" aria-pressed="${v === "go"}">${t}</button>`).join("")}</div>
    <label>Rule</label><input name="text" maxlength="200" autocomplete="off" placeholder="Run the tests">
    <label>For</label><select name="agentId"><option value="">Every agent</option>${app.agents.map((a) => `<option value="${a.id}">${esc(a.name)}${app.projects.length > 1 ? ` · ${esc(app.projects.find((p) => p.id === (a.project || "main"))?.name || "")}` : ""}</option>`).join("")}</select>
    <div class="rule-part"><label></label><select name="kind"></select><input name="target" class="mono" maxlength="500" autocomplete="off" aria-label="Exact text" hidden></div>
    <div class="hint" id="rule-note"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Rule</button></div>
  </form>`);
  rulePart();
}

const partNames = { go: "Also let it do this without asking", ask: "Also have mun ask before", never: "Also have mun stop" };
const partKinds = { command: ["A command", "git push"], path: ["A file or folder", ".env"], site: ["A website", "example.com"] };

export function rulePart() {
  const form = $('form[data-form="rule"]', sheet);
  const f = form.elements;
  const how = f.how.value;
  const a = agentById(f.agentId.value);
  const list = Object.keys(partKinds).filter((kind) => how !== "go" || canOpen({ how, kind }, a));
  const was = list.includes(f.kind.value) ? f.kind.value : "";
  $(".rule-part", form).hidden = !list.length;
  $(".rule-part label", form).textContent = partNames[how];
  f.kind.innerHTML = `<option value="">Nothing exact</option>${list.map((k) => `<option value="${k}" ${k === was ? "selected" : ""}>${partKinds[k][0]}</option>`).join("")}`;
  f.target.hidden = !was;
  f.target.placeholder = was ? partKinds[was][1] : "";
  f.text.placeholder = { go: "Run the tests", ask: "Delete anything", never: "Touch the main branch" }[how];
  const target = was && f.target.value.trim();
  document.getElementById("rule-note").innerHTML = ruleNote({ how, kind: target && was, target, open: !!target });
}

// offers
export function offerHtml(o) {
  if (!o) return "";
  const a = agentById(o.agentId);
  const rule = o.state === "added" && app.rules.find((r) => r.id === o.rule);
  if (!a || (o.state !== "open" && !rule)) return "";
  const head = `<div class="rule-card" data-offer="${o.id}" data-state="${o.state}" role="group" tabindex="-1"`;
  if (rule) return `${head} aria-label="Added 1 rule"><div class="rule-done">Added 1 rule</div>${ruleBody(rule, agentById(rule.agentId)?.name)}<div class="rule-acts left"><button class="btn small" data-act="said-drop" data-id="${rule.id}" ${aria(`Remove ${rule.text}`)}>Remove</button><a class="btn small" href="#/rules">See Rules</a></div></div>`;
  return `${head} aria-label="Add this rule?"><div class="rule-ask">Add this rule?</div>${ruleBody(o, a.name)}
    <div class="rule-for"><span>For</span><select name="all" aria-label="Who the rule is for"><option value="">${esc(a.name)} only</option><option value="1">Every agent</option></select></div>
    <div class="muted rule-note">${ruleNote({ how: o.how })}</div>
    ${o.kind && o.how !== "go" ? `<label class="rule-open"><input type="checkbox" name="exact" checked><span>Also have mun ${o.how === "ask" ? "ask before" : "stop"} ${{ command: "commands with", path: "changes to", site: "visits to" }[o.kind]} <span class="mono">${esc(o.target)}</span></span></label>` : ""}
    ${canOpen(o, a) ? `<label class="rule-open"><input type="checkbox" name="open"><span>Also let ${esc(a.name)} ${o.kind === "site" ? "reach" : "run"} <span class="mono">${esc(o.target)}</span> without asking</span></label>` : ""}
    <div class="rule-acts"><button class="btn small" data-act="offer" data-id="${o.id}" ${aria(`Don't Add ${o.text}`)}>Don't Add</button><button class="btn small blue" data-act="offer" data-add="1" data-id="${o.id}" ${aria(`Add Rule ${o.text}`)}>Add Rule</button></div></div>`;
}

export const born = new Map();
export const fresh = (id) => Date.now() - (born.get(id) || 0) < 500;

export function paintOffers(news) {
  for (const el of main.querySelectorAll("[data-offer]")) {
    const o = app.offers.find((x) => x.id === el.dataset.offer);
    const html = offerHtml(o);
    if (html && o.state === el.dataset.state) continue;
    const on = el.contains(document.activeElement);
    el.insertAdjacentHTML("afterend", html);
    const now = html && el.nextElementSibling;
    el.remove();
    if (on) now ? now.focus({ preventScroll: true }) : focusPage();
  }
  if (app.view !== "chat" || app.find) return;
  const stick = atEnd();
  for (const o of news) document.getElementById("room").insertAdjacentHTML("beforeend", offerHtml(o));
  scrollEnd(stick);
}

export async function takeOffer(el) {
  const o = app.offers.find((x) => x.id === el.dataset.id);
  const box = el.closest(".rule-card");
  const add = !!el.dataset.add;
  const all = !!$("select", box).value;
  const open = add && !all && !!$('[name="open"]', box)?.checked;
  if (open && !(await sure(agentById(o.agentId).name, o))) return;
  await api("POST", `/api/offers/${o.id}`, { add, all, open, exact: $('[name="exact"]', box)?.checked });
}

// what it opens is shown in the same frame as asks so a theme or plugin style can't change it
export function sure(name, r) {
  const on = document.activeElement;
  return new Promise((done) => {
    const end = (yes) => {
      closeAsk();
      if (on.isConnected) on.focus({ preventScroll: true });
      showRequest();
      done(yes);
    };
    openAsk("sure", `<h2 id="ask-title">Let ${esc(name)} do this without asking?</h2><p>${ruleText(r.text)}</p>
    <dl><dt>${r.kind === "site" ? "Website" : "Command"}</dt><dd class="mono">${esc(r.target)}</dd><dt>Agent</dt><dd>${esc(name)}</dd></dl>
    <div class="warn">${r.kind === "site" ? `${esc(name)} can read from this site and send things to it.` : app.wall.on && app.wall.status === "ready" ? "It runs on this computer, behind the wall. If the wall is off, it runs with your access." : "It runs on this computer with your access, so it can reach outside the folder."}</div>
    <div class="actions"><button class="btn" data-c="no">Cancel</button><button class="btn blue" data-c="yes">Add Rule</button></div>`, {
      click: (ev) => ev.target.closest("[data-c]") && end(ev.target.closest("[data-c]").dataset.c === "yes"),
      keydown: (ev) => ev.key === "Escape" && end(false),
    }, true);
  });
}

// notes
const guideWords = { yes: "Agents follow it", no: "Not used", new: "Asks you first" };

const yoursHtml = (g) => `<div class="card"><div class="top"><b>Yours</b>${guideSwitch(g)}</div>${g.off ? `<div class="muted">Off. Agents don't get these.</div>` : g.files.map((f) => `<div class="rule"><details class="what"><summary>${esc(f.path)}${f.from ? ` <span class="muted">from ${esc(f.from)}</span>` : ""}</summary><pre class="rule-full" tabindex="0">${esc(f.text)}</pre></details><button class="link" data-act="guide-drop" data-dir="${esc(g.at)}" data-path="${esc(f.path)}" ${aria(`Remove ${f.path}`)}>Remove</button></div>`).join("")}</div>`;

export function notesSheet(name = "") {
  openSheet(`<h2>Add Notes for Every Agent</h2><p>Agents in every project follow these.</p>
  <form data-form="notes">
    <label>Name</label><input name="name" maxlength="80" autocomplete="off" value="${esc(name)}" placeholder="How I like code">
    <label>Notes</label><textarea name="text" rows="8" placeholder="Use tabs. Write a test for each fix. Answer in short sentences."></textarea>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Notes</button></div>
  </form>`);
}

function guideRows({ at, off, files, yours }, drop) {
  if (off) return `<div class="muted">Off. Agents don't get this project's notes.</div>`;
  if (!files.length) return `<div class="muted">No AGENTS.md, CLAUDE.md or other rules here yet.</div>`;
  return files.map((f) => `<div class="rule"><div class="what"><div class="kind">${yours ? "In every project" : guideWords[f.state]}${!yours && f.far ? " · Not in git" : ""}</div><button class="mono val" data-act="expand" aria-expanded="false" title="${esc(f.path)}">${esc(f.path)}</button></div>${drop ? `<button class="link" data-act="guide-drop" data-dir="${esc(at)}" data-path="${esc(f.path)}" ${aria(`Remove ${f.path}`)}>Remove</button>` : ""}</div>`).join("");
}

const guideSwitch = (g) => `<button class="link" data-act="guide-turn" data-dir="${esc(g.at)}" data-off="${g.off ? "" : 1}" aria-label="Turn ${g.off ? "On" : "Off"} ${g.yours ? "your notes" : "project notes"}">Turn ${g.off ? "On" : "Off"}</button>`;

export function showGuide(g) {
  const box = document.getElementById("guide");
  if (!box) return;
  const all = [g, ...(g.more || [])].filter((x) => x.off || x.files.length);
  box.hidden = !all.length;
  box.innerHTML = all.map((x) => `<h3 aria-level="2">${x.yours ? `Your notes<a class="link" href="#/rules">See Them</a>` : `Project notes${x.name ? ` in ${x.name}` : ""}${guideSwitch(x)}`}</h3>${guideRows(x)}`).join("");
}

export const loadGuide = (id) => api("GET", `/api/agents/${id}/guide`).then((g) => app.live?.id === id && showGuide(g));

// skills
const skillWords = { yes: "Allowed", listed: "Asks before the first use", typed: "Only when you type it", no: "Not used", new: "Asks you first" };
const skillRow = (f, at) => `<div class="rule"><div class="what"><div class="kind">${skillWords[f.state]}</div>${f.name ? `<div class="mono" title="${esc(f.path)}">/${esc(f.name)}</div>` : `<button class="mono val" data-act="expand" aria-expanded="false" title="${esc(f.path)}">${esc(f.path)}</button>`}</div>${at ? `<button class="link" data-act="skill-drop" data-dir="${esc(at)}" data-path="${esc(f.path)}" ${aria(`Remove ${f.path}`)}>Remove</button>` : ""}</div>`;
const skillSwitch = (g) => `<button class="link" data-act="skill-turn" data-dir="${esc(g.at)}" data-off="${g.off ? "" : 1}" ${aria(`Turn ${g.off ? "On" : "Off"} ${g.own ? "your skills" : "this project's skills"}`)}>Turn ${g.off ? "On" : "Off"}</button>`;

export function showSkills({ off, list }) {
  const box = document.getElementById("skills");
  if (!box) return;
  box.hidden = !off.length && !list.length;
  const [top, more] = [list.slice(0, 6), list.slice(6)];
  box.innerHTML = `<h3 aria-level="2" aria-label="Skills">Skills<a class="link" href="#/rules" aria-label="See All skills">See All</a></h3>${off.map((g) => `<div class="rule"><div class="what">${g.own ? "Yours" : "This project's"} are off</div>${skillSwitch({ ...g, off: true })}</div>`).join("")}${top.map((f) => skillRow(f)).join("")}${more.length ? `<details><summary>${more.length} more</summary>${more.map((f) => skillRow(f)).join("")}</details>` : ""}`;
}

export const loadSkills = (id) => api("GET", `/api/agents/${id}/skills`).then((s) => app.live?.id === id && showSkills(s));
