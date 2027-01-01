import { app } from "../state.js";
import { esc, total, money, aria } from "../text.js";
import { openSheet } from "../sheet.js";

export function projectsPage() {
  return `<div class="page">
    <div class="head"><div><h1>Projects</h1><div class="sub">Each project has its own agents, chat and tasks.</div></div>
    <div class="tools"><button class="btn blue" data-act="add-project">New Project</button></div></div>
    <div class="grid">${app.projects.map((p) => {
      const list = app.agents.filter((a) => (a.project || "main") === p.id);
      const busy = list.filter((a) => a.status === "working").length;
      return `<div class="card project ${p.id === app.project ? "on" : ""}" data-act="open-project" data-project="${p.id}">
        <div class="top"><b role="heading" aria-level="2"><button class="open" data-act="open-project" data-project="${p.id}" ${p.id === app.project ? `aria-current="true"` : ""}>${esc(p.name)}</button></b>${p.id === app.project ? `<span class="tag">Open</span>` : ""}</div>
        <div class="meta">${list.length} agent${list.length === 1 ? "" : "s"}${busy ? ` · ${busy} working` : ""}</div>
        <div class="meta">${total(p.past ? [...list, { spent: p.past }] : list, p.cap)}${p.cap ? ` of ${money(p.cap)}` : ""} spent</div>
        <div class="last">${list.map((a) => esc(a.name)).join(", ") || "No agents yet"}</div>
        <div class="ctl"><button class="btn small" data-act="rename-project" data-project="${p.id}" ${aria(`Edit ${p.name}`)}>Edit</button>${app.projects.length > 1 ? `<button class="link red" data-act="del-project" data-project="${p.id}" ${aria(`Delete ${p.name}`)}>Delete</button>` : ""}</div>
      </div>`;
    }).join("")}</div>
  </div>`;
}

export function projectSheet(p) {
  openSheet(`<h2>${p ? "Edit Project" : "New Project"}</h2><p>${p ? "" : "Agents you add here only talk to each other, and their chat and tasks stay here."}</p>
  <form data-form="project">${p ? `<input type="hidden" name="id" value="${p.id}">` : ""}
    <label>Name</label><input name="name" autocomplete="off" value="${esc(p?.name || "")}" placeholder="Website">
    <label>Budget</label><div class="money"><span>$</span><input name="cap" type="number" min="0" step="any" value="${p?.cap || ""}" placeholder="No cap"></div>
    <div class="hint">Every agent here stops when the project has spent this much in total, and you get a warning at 80%. For agents on a plan, mun counts what the tokens would cost with an API key.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">${p ? "Save" : "Make Project"}</button></div>
  </form>`);
}
