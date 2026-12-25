const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);
export const changerText = (names) => `${both(names)} can change the files this runs.`;
const count = (n) => `${n} server${n === 1 ? "" : "s"}`;

function factsOf(s, app) {
  return [
    s.env.length && `Sets ${s.env.join(", ")}`,
    s.headers.length && `Sends ${s.headers.join(", ")}`,
    s.cwd && `Runs in ${s.cwd}`,
    s.also.length && `Also in ${both(s.also)}`,
    s.off && `Off in ${app}`,
    s.left.length && `Not copied: ${s.left.join(", ")}`,
  ].filter(Boolean).join(" · ");
}

const askHtml = (s, a, i) => `<label for="${s.id}-${i}">${esc(a.name)}</label><input id="${s.id}-${i}" type="${a.secret ? "password" : "text"}" data-key="${esc(a.name)}" autocomplete="off" spellcheck="false" placeholder="${a.may ? "Optional" : "Type or paste it"}">`;

function rowHtml(s, app) {
  const facts = factsOf(s, app);
  return `<div class="one" data-id="${s.id}"><label class="fix"><input type="checkbox" name="pick" value="${s.id}" ${s.had ? "disabled" : ""}><span class="grow"><b>${esc(s.name)}</b><span class="mono">${esc(s.text)}</span>${facts ? `<span class="muted">${esc(facts)}</span>` : ""}${s.changers.length ? `<span class="warn">${esc(changerText(s.changers))}</span>` : ""}</span>${s.had ? `<span class="tag">Already in mun</span>` : ""}</label>${s.asks.length ? `<div class="asks" hidden>${s.asks.map((a, i) => askHtml(s, a, i)).join("")}</div>` : ""}</div>`;
}

function appHtml(a) {
  const out = a.skipped.map((s) => `<div class="fix no"><span class="grow"><b>${esc(s.name)}</b><span class="muted">${esc(s.why)}</span></span><span class="tag">Skipped</span></div>`);
  return `<h3>${esc(a.name)} <span class="mono muted">${a.files.map(esc).join(", ")}</span></h3>${a.found.map((s) => rowHtml(s, a.name)).join("")}${out.join("")}${a.bad.map((b) => `<div class="warn">${esc(b)}</div>`).join("")}${a.more ? `<div class="muted">And ${count(a.more)} more. mun shows the first 100.</div>` : ""}`;
}

export function bringHtml(apps) {
  const full = apps.filter((a) => a.found.length || a.skipped.length || a.bad.length);
  const none = apps.filter((a) => !full.includes(a)).map((a) => a.name);
  const some = apps.some((a) => a.found.some((s) => !s.had));
  return `<h2>Import MCP Servers</h2><p>${some ? "Pick the ones you want. mun copies them and doesn't change the other app." : "There's nothing new to import."}</p>
  <form data-form="bring" class="bring">
    ${full.map(appHtml).join("")}
    ${none.length ? `<div class="hint">No servers in ${both(none)}.</div>` : ""}
    <div class="hint">${some ? "A command runs on this computer, outside the box, so only pick ones you know. " : ""}Servers saved in a project folder aren't listed.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">${some ? "Cancel" : "Close"}</button>${some ? `<button class="btn blue">Add Servers</button>` : ""}</div>
  </form>`;
}

export function pickRow(box) {
  const form = box.form;
  const asks = box.closest(".one").querySelector(".asks");
  if (asks) asks.hidden = !box.checked;
  if (asks && box.checked) asks.querySelector("input").focus();
  form.querySelector(".err").hidden = true;
  const n = form.querySelectorAll('[name="pick"]:checked').length;
  form.querySelector(".btn.blue").textContent = n ? `Add ${count(n)}`.replace("server", "Server") : "Add Servers";
}

export const picksOf = (form) => [...form.querySelectorAll('[name="pick"]:checked')].map((box) => ({ id: box.value, keys: Object.fromEntries([...box.closest(".one").querySelectorAll("[data-key]")].map((i) => [i.dataset.key, i.value])) }));

export const broughtText = (n) => `Added ${count(n)}. Turn ${n === 1 ? "it" : "them"} on in an agent's Edit sheet.`;
