export function accessHtml(p, esc) {
  const code = p.code ? "Runs its own code" : p.page ? "Runs code in mun's window" : "";
  const all = [...(code ? [`<span>${code}</span>`] : []), ...p.access.map((a) => `<span title="${esc(a.id)}">${esc(a.label)}${a.yours ? ", because you allowed it" : a.free ? ". mun can't stop that here" : ""}</span>`)];
  return `<span class="access">${all.join("") || "<span>Needs no access</span>"}</span>`;
}

export function shelfState(e, p) {
  if (!p) return "new";
  if (p.from === "built in") return "ours";
  if (p.from !== e.from) return "other";
  return p.commit === e.commit ? "same" : "update";
}

function sort(e) {
  const has = (id) => e.access.some((a) => a.id === id);
  return { code: has("code"), page: has("page"), access: e.access.filter((a) => !["code", "page"].includes(a.id)) };
}

const notes = {
  ours: () => "Came with mun.",
  other: (p, esc) => `You added this one from <span class="mono">${esc(p.from || "somewhere else")}</span>.`,
  update: () => "There's an update.",
};

function card(e, p, h) {
  const state = shelfState(e, p);
  const id = h.esc(e.id);
  const get = (word) => `<button class="btn small blue" data-act="shelf-get" data-id="${id}" ${h.aria(`${word} ${e.name}`)}>${word}</button>`;
  const on = p ? `<label class="check"><input type="checkbox" data-plug="${id}" ${h.aria(`${e.name} on`)} ${p.on ? "checked" : ""}>On</label>` : "";
  return `<div class="card shelf-card">
    <div class="top"><h2>${h.esc(e.name)}</h2><span class="right">${on}${state === "new" ? get("Add") : state === "update" ? get("Update") : ""}</span></div>
    <div class="meta"><span>by ${h.esc(e.author)}</span> · <a href="${h.esc(e.link)}" target="_blank" rel="noopener">${h.esc(e.repo.slice("https://github.com/".length))}</a></div>
    <div class="about">${h.esc(e.about)}</div>
    ${accessHtml(sort(e), h.esc)}
    ${notes[state] ? `<div class="meta">${notes[state](p, h.esc)}</div>` : ""}${p?.on && p.themes.length ? `<div class="meta">Pick it in Settings, under Appearance.</div>` : ""}${p?.error ? `<div class="danger small">${h.esc(p.error)}</div>` : ""}
  </div>`;
}

export function shelfHtml(shelf, plugins, h) {
  const cards = shelf.plugins.map((e) => card(e, plugins.find((p) => p.id === e.id), h)).join("");
  return `${shelf.old ? `<div class="hint shelf-old">Couldn't get the newest list, so new plugins and updates may be missing.</div>` : ""}
    ${cards ? `<div class="grid shelf">${cards}</div>` : `<div class="empty"><h2>No plugins yet</h2></div>`}`;
}

export function needsHtml(look, esc) {
  const tag = (n) => (n.unsaid ? `<span class="tag danger">Not in the list</span>` : n.more ? `<span class="tag">New</span>` : "");
  return `<div class="list can">${look.needs.map((n) => `<div class="row"><span class="grow">${esc(n.label)}</span>${tag(n)}</div>`).join("") || `<div class="row muted">Nothing beyond its own folder.</div>`}</div>
  ${look.differs ? `<div class="hint danger">The list says something different. This is what the plugin really asks for.</div>` : ""}`;
}
