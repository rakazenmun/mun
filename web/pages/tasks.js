import { here } from "../state.js";
import { esc, md, nick, aria } from "../text.js";
import { openSheet } from "../sheet.js";

const cols = { todo: "To do", doing: "Doing", done: "Done" };

function taskHtml(t) {
  const next = t.status === "todo" ? ["doing", "Start"] : t.status === "doing" ? ["done", "Done"] : ["todo", "Reopen"];
  return `<div class="task" data-task="${t.id}">
    <div class="title" role="heading" aria-level="3">${esc(t.title)}</div>
    ${t.notes ? `<div class="task-notes md">${md(t.notes)}</div>` : ""}
    <div class="meta tags"><span class="tag">${t.to === "everyone" ? "Everyone" : t.to ? esc(nick(t.to)) : "Unassigned"}</span><span class="muted">#${t.id}${t.by === "user" ? "" : ` · from ${esc(nick(t.by))}`}</span></div>
    <div class="ctl"><button class="btn small" data-act="move-task" data-task="${t.id}" data-to="${next[0]}" ${aria(`${next[1]} ${t.title}`)}>${next[1]}</button><button class="link red" data-act="drop-task" data-task="${t.id}" ${aria(`Remove ${t.title}`)}>Remove</button></div>
  </div>`;
}

export function tasksPage() {
  return `<div class="page">
    <div class="head"><div><h1>Tasks</h1><div class="sub">${here("agents").length ? "Give work to an agent or to everyone and watch it move." : "Add an agent first, then you can give it tasks."}</div></div>
    <div class="tools"><button class="btn blue" data-act="add-task" ${here("agents").length ? "" : "disabled"}>New Task</button></div></div>
    <div class="board">${Object.entries(cols).map(([k, name]) => {
      const list = here("tasks").filter((t) => t.status === k);
      return `<div class="col"><h3 aria-level="2">${name}<span>${list.length}</span></h3>${list.map(taskHtml).join("") || `<div class="muted none">Nothing here</div>`}</div>`;
    }).join("")}</div>
  </div>`;
}

export function taskSheet() {
  openSheet(`<h2>New Task</h2><p>For everyone, the router picks who takes it. The lead takes it when it's unclear whose part it is.</p>
  <form data-form="task">
    <label>Title</label><input name="title" autocomplete="off" placeholder="Write the parser">
    <label>Notes</label><textarea name="notes" rows="3" placeholder="Anything they should know"></textarea>
    <label>Assign to</label><select name="to"><option value="">No one yet</option><option value="everyone">Everyone</option>${here("agents").map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join("")}</select>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Task</button></div>
  </form>`);
}
