import { makeGif } from "../reel.js";
import { api, app } from "../state.js";
import { $ } from "../text.js";
import { toast, sheet } from "../draw.js";
import { openSheet, closeSheet, showErr } from "../sheet.js";
import { runOptions } from "../pages/replay.js";

export async function shareSheet(id, run, debate = false) {
  const { runs } = debate ? { runs: [] } : await api("GET", `/api/agents/${id}/runs`);
  if (!debate && !runs.length) return toast("Nothing to share yet");
  app.share = { id, n: 0, debate };
  openSheet(`<h2>${debate ? "Share the Debate" : "Share a Run"}</h2><p>One HTML file anyone can open. Keys and paths outside the folder are taken out.</p>
  <form data-form="share">
    ${debate ? "" : `<label>Run</label><select name="run">${runOptions(runs)}<option value="all">All recent runs</option></select>`}
    <label class="check"><input type="checkbox" name="thinking" checked>Thinking</label>
    <label class="check"><input type="checkbox" name="output" checked>Tool output</label>
    <label>Preview</label><iframe class="share-view" sandbox="allow-same-origin" title="Preview"></iframe>
    <div class="hint share-hid"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" disabled>Save</button></div>
  </form>`);
  const view = $(".share-view", sheet);
  view.onload = () => view.contentDocument.addEventListener("keydown", (ev) => ev.key === "Escape" && closeSheet());
  if (!debate) $('select[name="run"]', sheet).value = String(run ?? runs.length - 1);
  sharePreview();
}

export async function sharePreview() {
  const form = $('form[data-form="share"]', sheet);
  if (!form) return;
  const n = ++app.share.n;
  const save = $("button.blue", form);
  save.disabled = true;
  const run = form.elements.run?.value;
  const opts = { thinking: form.elements.thinking.checked, output: form.elements.output.checked };
  const out = app.share.debate ? await api("POST", `/api/debates/${app.share.id}/share`, opts) : await api("POST", `/api/agents/${app.share.id}/share`, { run: run === "all" ? "all" : Number(run), ...opts });
  if (n !== app.share.n || !form.isConnected) return;
  app.share.out = out;
  $(".share-view", form).srcdoc = out.html;
  const { keys, paths } = out.hidden;
  const parts = [keys && `${keys} ${keys === 1 ? "key" : "keys"}`, paths && `${paths} ${paths === 1 ? "path" : "paths"}`].filter(Boolean);
  $(".share-hid", form).textContent = parts.length ? `Taken out: ${parts.join(", ")}` : "";
  save.disabled = false;
}

export async function gifSheet(id, run) {
  const { runs } = await api("GET", `/api/agents/${id}/runs`);
  if (!runs.length) return toast("Nothing to share yet");
  app.gif = { id, n: 0 };
  openSheet(`<h2>Save as GIF</h2>
  <form data-form="gif">
    <label>Run</label><select name="run">${runOptions(runs)}</select>
    <label>Size</label><select name="size"><option value="tall">720 × 900</option><option value="square">720 × 720</option><option value="wide">960 × 540</option></select>
    <label class="check"><input type="checkbox" name="thinking" checked>Thinking</label>
    <label class="check"><input type="checkbox" name="output">Tool output</label>
    <label>Preview</label><div class="gif-view"><img alt="" hidden><span class="muted"></span></div>
    <div class="hint gif-hid"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue" disabled>Save</button></div>
  </form>`);
  $('select[name="run"]', sheet).value = String(run ?? runs.length - 1);
  gifPreview().catch((e) => showErr(e.message));
}

export async function gifPreview() {
  const form = $('form[data-form="gif"]', sheet);
  if (!form) return;
  const n = ++app.gif.n;
  const stale = () => n !== app.gif.n || !form.isConnected;
  const save = $("button.blue", form);
  const img = $(".gif-view img", form);
  const line = $(".gif-view span", form);
  save.disabled = true;
  img.hidden = true;
  line.textContent = "Making…";
  $(".gif-hid", form).textContent = "";
  const out = await api("POST", `/api/agents/${app.gif.id}/reel`, { run: Number(form.elements.run.value), thinking: form.elements.thinking.checked, output: form.elements.output.checked });
  if (stale()) return;
  const blob = await makeGif(out, { size: form.elements.size.value, stop: stale }, (p) => !stale() && (line.textContent = `Making… ${Math.round(p * 100)}%`));
  if (!blob || stale()) return;
  if (app.gif.url) URL.revokeObjectURL(app.gif.url);
  app.gif.url = URL.createObjectURL(blob);
  app.gif.out = out;
  img.src = app.gif.url;
  img.hidden = false;
  line.textContent = "";
  const { keys, paths } = out.hidden;
  const parts = [keys && `${keys} ${keys === 1 ? "key" : "keys"}`, paths && `${paths} ${paths === 1 ? "path" : "paths"}`].filter(Boolean);
  const mb = `${(blob.size / 1048576).toFixed(1)} MB`;
  $(".gif-hid", form).textContent = parts.length ? `${mb} · Taken out: ${parts.join(", ")}` : mb;
  save.disabled = false;
}
