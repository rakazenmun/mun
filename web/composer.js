import { mentionAt, mentionList, shade, putMention } from "./md.js";
import { app, api, here } from "./state.js";
import { aria, esc, src, bytes, $ } from "./text.js";
import { toast, main, say } from "./draw.js";

export const clip = `<button type="button" class="clip" data-act="attach" title="Attach files" aria-label="Attach files"><svg viewBox="0 0 20 20"><path d="M15.5 9.5l-5.8 5.8a3.6 3.6 0 0 1-5.1-5.1l6.4-6.4a2.4 2.4 0 0 1 3.4 3.4l-6.2 6.2a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6"/></svg></button><input type="file" multiple hidden>`;
const x = (i, name) => `<button type="button" class="x" data-act="unpaste" data-i="${i}" title="Remove" ${aria(`Remove ${name}`)}>×</button>`;

export function tray() {
  return app.tray.map((t, i) => {
    if (t.kind === "paste") return `<span class="paste"><button type="button" class="link" data-act="peek" data-i="${i}">Pasted text · ${t.text.split("\n").length} lines</button>${x(i, "pasted text")}</span>`;
    if (!t.id) return `<span class="paste muted">Adding ${esc(t.name)}…</span>`;
    if (t.image) return `<span class="thumb"><img src="${src(t.id)}" alt="${esc(t.name)}">${x(i, t.name)}</span>`;
    return `<span class="paste"><span>${esc(t.name)} <span class="muted">${bytes(t.size)}</span></span>${x(i, t.name)}</span>`;
  }).join("");
}

export async function attach(form, files) {
  for (const f of files) {
    const limit = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(f.type) ? 5e6 : 20e6;
    if (f.size > limit) {
      toast(`${f.name} is ${bytes(f.size)}. ${limit === 5e6 ? "Images can be up to 5 MB." : "Files can be up to 20 MB."}`);
      continue;
    }
    const t = { kind: "file", name: f.name };
    const list = app.tray;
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
    if (list === app.tray) $(".composer .tray", main).innerHTML = tray();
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
  const hit = box.selectionStart === box.selectionEnd && mentionAt(box.value, box.selectionStart);
  const list = hit ? mentionList(here("agents").map((a) => a.name), hit.query) : [];
  if (!list.length) return hideMention(box.form);
  let pop = $(".mention", box.form);
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "mention";
    pop.id = "mention";
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", "Agents");
    box.form.append(pop);
  }
  ment.at = keep && ment.box === box ? Math.min(ment.at, list.length - 1) : 0;
  Object.assign(ment, { list, start: hit.start, box });
  pop.innerHTML = list.map((n, i) => `<button type="button" class="mention-row ${i === ment.at ? "on" : ""}" role="option" id="mention-${i}" aria-selected="${i === ment.at}" tabindex="-1" data-mention="${i}"><span class="mention-dot ${shade(n)}" aria-hidden="true">${esc(n[0].toUpperCase())}</span><span>${esc(n)}</span></button>`).join("");
  $(".mention-row.on", pop).scrollIntoView({ block: "nearest" });
  box.setAttribute("aria-controls", "mention");
  box.setAttribute("aria-activedescendant", `mention-${ment.at}`);
}

export function hideMention(form) {
  $(".mention", form)?.remove();
  ment.box?.removeAttribute("aria-activedescendant");
  ment.box = null;
}

export function pickMention(i) {
  const box = ment.box;
  const r = putMention(box.value, ment.start, box.selectionStart, ment.list[i]);
  box.value = r.text;
  box.setSelectionRange(r.caret, r.caret);
  box.focus();
  fit(box);
  hideMention(box.form);
}
