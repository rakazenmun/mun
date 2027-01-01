import { fileAt, putFile, mentionAt, mentionList, commandAt, commandList, shade, putMention } from "./md.js";
import { app, api, here } from "./state.js";
import { aria, esc, src, bytes, $ } from "./text.js";
import { toast, main, say } from "./draw.js";
import { addFile, spot } from "./drafts.js";

export const clip = `<button type="button" class="clip" data-act="attach" title="Attach files" aria-label="Attach files"><svg viewBox="0 0 20 20"><path d="M15.5 9.5l-5.8 5.8a3.6 3.6 0 0 1-5.1-5.1l6.4-6.4a2.4 2.4 0 0 1 3.4 3.4l-6.2 6.2a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6"/></svg></button><input type="file" multiple hidden>`;
const x = (i, name) => `<button type="button" class="x" data-act="unpaste" data-i="${i}" title="Remove" ${aria(`Remove ${name}`)}>×</button>`;

export function tray() {
  return app.tray.map((t, i) => {
    if (t.kind === "paste") return `<span class="paste"><button type="button" class="link" data-act="peek" data-i="${i}">${t.name || "Pasted text"} · ${t.lines || t.text.split("\n").length} lines</button>${x(i, t.name ? "terminal text" : "pasted text")}</span>`;
    if (!t.id) return `<span class="paste muted">Adding ${esc(t.name)}…</span>`;
    if (t.image) return `<span class="thumb"><img src="${src(t.id)}" alt="${esc(t.name)}">${x(i, t.name)}</span>`;
    return `<span class="paste"><span>${esc(t.name)} <span class="muted">${bytes(t.size)}</span></span>${x(i, t.name)}</span>`;
  }).join("");
}

export async function attach(form, files) {
  const list = app.tray;
  const at = spot();
  for (const f of files) {
    const limit = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(f.type) ? 5e6 : 20e6;
    if (f.size > limit) {
      toast(`${f.name} is ${bytes(f.size)}. ${limit === 5e6 ? "Images can be up to 5 MB." : "Files can be up to 20 MB."}`);
      continue;
    }
    const t = { kind: "file", name: f.name };
    list.push(t);
    $(".tray", form).innerHTML = tray();
    try {
      const data = await new Promise((done, fail) => {
        const r = new FileReader();
        r.onload = () => done(r.result.split(",")[1]);
        r.onerror = fail;
        r.readAsDataURL(f);
      });
      Object.assign(t, await api("POST", "/api/uploads", { name: f.name, type: f.type, data }));
      say(`Added ${f.name}`);
    } catch (err) {
      if (app.tray.includes(t)) app.tray.splice(app.tray.indexOf(t), 1);
      toast(err.message);
    }
    // you can look at another agent while a big file is still coming in
    if (list !== app.tray && t.id) {
      if (at !== spot()) addFile(at, t);
      else if (!app.tray.some((x) => x.id === t.id)) app.tray.push(t);
    }
    if (at === spot()) $(".composer .tray", main).innerHTML = tray();
  }
}

export function fit(box = $(".composer textarea", main)) {
  if (!box) return;
  box.style.height = "";
  if (box.value) box.style.height = box.scrollHeight + "px";
}

// mentions
export const ment = { list: [], at: 0, start: 0, box: null };

export function showMention(box, keep) {
  const one = box.selectionStart === box.selectionEnd;
  const all = box.form.dataset.form === "boss";
  const cmd = one && !all && commandAt(box.value, box.selectionStart);
  if (cmd) return showCommands(box, cmd, keep);
  const hit = one && mentionAt(box.value, box.selectionStart);
  const list = hit ? mentionList([...new Set((all ? app.agents : here("agents")).map((a) => a.name))], hit.query) : [];
  const file = one && box.form.dataset.form === "say" && fileAt(box.value, box.selectionStart);
  if (file) return showFiles(box, file, list, keep);
  if (!list.length) return hideMention(box.form);
  const pop = popup(box, "Agents");
  ment.at = keep && ment.box === box ? Math.min(ment.at, list.length - 1) : 0;
  Object.assign(ment, { list, start: hit.start, box, whole: false });
  pop.innerHTML = list.map(whoRow).join("");
  point(pop, box);
}

const whoRow = (n, i) => row(i, `<span class="mention-dot ${shade(n)}" aria-hidden="true">${esc(n[0].toUpperCase())}</span><span>${esc(n)}</span>`);

// files of the agent you're writing to, after the agents with that name
let found = { url: "", q: null, files: [] };

async function seek(box, url, q) {
  found = { url, q, files: found.url === url ? found.files : [] };
  const { files } = await api("POST", url, { q }).catch(() => ({ files: [] }));
  if (found.url !== url || found.q !== q) return;
  found.files = files;
  if (document.activeElement === box) showMention(box, true);
}

function showFiles(box, { start, query }, names, keep) {
  const url = `/api/agents/${app.view.split("/")[1]}/find`;
  if (found.url !== url || found.q !== query) seek(box, url, query);
  const list = [...names, ...found.files.map((file) => ({ file }))];
  if (!list.length) return hideMention(box.form);
  const pop = popup(box, "Agents and files");
  ment.at = keep && ment.box === box ? Math.min(ment.at, list.length - 1) : 0;
  Object.assign(ment, { list, start, box, whole: false });
  pop.innerHTML = list.map((x, i) => (x.file ? row(i, `<span class="mono">${esc(x.file.slice(x.file.lastIndexOf("/") + 1))}</span><span class="muted mono file-dir">${esc(x.file.slice(0, x.file.lastIndexOf("/") + 1))}</span>`) : whoRow(x, i))).join("");
  point(pop, box);
}

const row = (i, html, more = "") => `<button type="button" class="mention-row ${more} ${i === ment.at ? "on" : ""}" role="option" id="mention-${i}" aria-selected="${i === ment.at}" tabindex="-1" data-mention="${i}">${html}</button>`;

function popup(box, label) {
  let pop = $(".mention", box.form);
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "mention";
    pop.id = "mention";
    box.form.append(pop);
  }
  pop.setAttribute("role", "listbox");
  pop.setAttribute("aria-label", label);
  pop.classList.toggle("wide", label !== "Agents");
  return pop;
}

function point(pop, box) {
  $(".mention-row.on", pop).scrollIntoView({ block: "nearest" });
  box.setAttribute("aria-controls", "mention");
  box.setAttribute("aria-activedescendant", `mention-${ment.at}`);
}

export function hideMention(form) {
  $(".mention", form)?.remove();
  for (const k of ["aria-activedescendant", "aria-controls"]) ment.box?.removeAttribute(k);
  ment.box = null;
}

export function pickMention(i) {
  const box = ment.box;
  const pick = ment.list[i];
  const rest = pick.name && box.value.slice(box.selectionStart).replace(/^\S*\s?/, "");
  const start = pick.name && `${box.value.slice(0, ment.start)}/${pick.name} `;
  const r = pick.name ? { text: start + rest, caret: start.length } : pick.file ? putFile(box.value, ment.start, box.selectionStart, pick.file) : putMention(box.value, ment.start, box.selectionStart, pick);
  box.value = r.text;
  box.setSelectionRange(r.caret, r.caret);
  box.focus();
  fit(box);
  hideMention(box.form);
}

// commands
let known = { url: "", list: [] };

function whose(form) {
  const to = form.elements.to && here("agents").find((a) => a.name === form.elements.to.value)?.id;
  const id = form.dataset.form === "say" ? app.view.split("/")[1] : to;
  return id ? `/api/agents/${id}/commands` : `/api/projects/${app.project}/commands`;
}

async function learn(box, url) {
  known = { url, list: known.url === url ? known.list : [], ready: known.url === url && known.ready, at: Date.now() };
  const { commands } = await api("GET", url).catch(() => ({ commands: [] }));
  if (known.url !== url) return;
  known = { ...known, list: commands, ready: true };
  if (document.activeElement === box) showMention(box, true);
}

function showCommands(box, { start, query }, keep) {
  const url = whose(box.form);
  if (known.url !== url || Date.now() - known.at > 5000) learn(box, url);
  const list = commandList(known.list, query);
  if (!list.length) {
    hideMention(box.form);
    if (query || known.list.length || !known.ready) return;
    const pop = popup(box, "Commands");
    pop.setAttribute("role", "note");
    pop.innerHTML = `<div class="muted">No commands yet. Put a file in .claude/commands or .claude/skills to make one.</div>`;
    return;
  }
  ment.at = keep && ment.box === box ? Math.min(ment.at, list.length - 1) : 0;
  Object.assign(ment, { list, start, box, whole: [list[ment.at].name, ...list[ment.at].alias].some((n) => n.toLowerCase() === query.toLowerCase()) });
  const pop = popup(box, "Commands");
  pop.innerHTML = list.map((c, i) => row(i, `<span class="cmd-top"><b>/${esc(c.name)}</b>${c.hint ? `<span>${esc(c.hint)}</span>` : ""}<span class="cmd-by">${c.own ? "Yours" : "Project"}</span></span>${c.about ? `<span class="cmd-about">${esc(c.about)}</span>` : ""}`, "cmd")).join("");
  point(pop, box);
}
