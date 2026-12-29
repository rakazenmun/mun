import { app, api, appName, short } from "../state.js";
import { $, aria, esc, many } from "../text.js";
import { main } from "../draw.js";
import { up } from "../places.js";
import { openRow, picksOf, rowHtml } from "../bring.js";
import { appKeys, familiarText } from "../input/keys.js";

const it = { got: null, out: null, id: "", busy: null };
const num = (n) => n.toLocaleString("en-US");
const day = (at) => new Date(at).toLocaleDateString();
const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);
const group = (title, html, note = "") => `<section class="group"><div class="group-head"><h2>${title}</h2></div>${note ? `<div class="muted">${note}</div>` : ""}<div class="list">${html}</div></section>`;

const page = (title, sub, html, back) => `<div class="page">
    <div class="head"><div>${back ? up("settings/import", "Import").replace("up", "up on") : up("settings", "Settings")}<h1>${title}</h1><div class="sub">${sub}</div></div></div>
    <div id="import">${html}</div>
  </div>`;

export function importPage(hash) {
  const id = hash.split("/")[2];
  if (!id) return page("Import", "Bring your chats, rules, MCP servers and shortcuts from another app. mun only reads that app's files.", `<div class="muted">Looking…</div>`);
  const name = appName(id);
  return page(`Import From ${esc(name)}`, `mun copies what you pick and changes nothing in ${esc(name)}.`, `<div class="muted">Looking…</div>`, true);
}

const paint = (html) => {
  const box = document.getElementById("import");
  if (box) box.innerHTML = html;
};

export async function loadImport(hash) {
  const [, , id, last] = hash.split("/");
  const here = () => app.view === hash;
  if (!id) {
    const { apps } = await api("GET", "/api/import");
    return here() && paint(listHtml(apps));
  }
  if (last) {
    const { apps } = await api("GET", "/api/import");
    it.out = apps.find((a) => a.id === id)?.was;
    return here() && it.out && paint(outHtml(id));
  }
  const got = await api("POST", "/api/import/look", { app: id });
  if (!here()) return;
  Object.assign(it, { got, out: null, id });
  paint(pickHtml(got));
}

// apps
const listHtml = (apps) => `<div class="list">${apps.map((a) => `<div class="row"><span class="grow"><b>${esc(a.name)}</b><br><span class="muted small">${a.was ? `Imported ${day(a.was.at)}` : a.here ? "On this computer" : "Not found on this computer"}</span></span>${a.was ? `<a class="btn small" href="#/settings/import/${a.id}/last" ${aria(`What came from ${a.name}`)}>What Came</a>` : ""}${a.here ? `<a class="btn small ${a.was ? "" : "blue"}" href="#/settings/import/${a.id}" ${aria(`${a.was ? "Import Again" : "Import"} from ${a.name}`)}>${a.was ? "Import Again" : "Import"}</a>` : ""}</div>`).join("")}</div>`;

// pick
function chatsHtml({ chats, id }) {
  if (!chats.all) return `<div class="row muted">${chats.had ? "Every chat is already in mun." : "No chats found."}</div>`;
  const all = [["all", `All ${num(chats.all)}`], ...(chats.month && chats.month < chats.all ? [["month", `The last 30 days, ${num(chats.month)}`]] : []), ["none", "None"]];
  return `<div class="row"><label class="grow" for="im-chats">${counted(chats.all, "chats")} from ${esc(appName(id))}${chats.had ? `<span class="muted"> · ${num(chats.had)} already in mun</span>` : ""}</label><select id="im-chats" name="chats">${all.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>
    <div class="row muted">They go to Old Chats, and search finds them. mun hides the keys it spots, but a chat can still have private things in it.</div>`;
}

const ruleHtml = (r) => `<div class="one"><label class="fix"><input type="checkbox" name="rule" value="${r.id}" ${r.had ? "disabled" : ""}><span class="grow"><b>${esc(r.name)}</b>${r.hid ? `<span class="warn">It had hidden letters. mun took them out.</span>` : ""}${r.more ? `<span class="muted">It's long, so mun takes the first part, shown here.</span>` : ""}</span>${r.had ? `<span class="tag">Already in mun</span>` : ""}</label><pre class="rule-full" tabindex="0" role="region" ${aria(`Text of ${r.name}`)}>${esc(r.text)}</pre></div>`;

const placeHtml = (p) => `<div class="row"><span class="grow"><span class="mono">${esc(short(p.folder))}</span><br><span class="muted small">${many(p.n, "file")}${p.loose.length ? ` · Not in git: ${p.loose.map(esc).join(", ")}` : ""}</span></span></div>`;

const counted = (n, what) => `${num(n)} ${n === 1 ? what.replace(/s$/, "") : what}`.replace(/ [A-Z](?=[a-z])/, (c) => c.toLowerCase());
const sentence = (t) => (/^mun\b/.test(t) ? t : t[0].toUpperCase() + t.slice(1)).replace(/[^.!?]$/, "$&.");
const leftHtml = (l) => `<div class="row"><span class="grow"><b>${esc(l.n ? counted(l.n, l.what) : l.what)}</b><br><span class="muted small">${esc(sentence(l.why))}</span></span>${l.add ? `<button type="button" class="btn small" data-act="add-notes" data-name="${esc(l.what)}">Add Notes</button>` : l.at ? `<a class="btn small" href="#/${esc(l.at)}" ${aria(`Open ${l.what}`)}>Open</a>` : ""}</div>`;

function pickHtml(g) {
  const name = esc(g.name);
  const some = g.chats.all || g.servers.some((s) => !s.had) || g.rules.some((r) => !r.had) || (g.keys && app.settings.keys !== g.keys);
  return `<form data-form="switch" class="bring">
    ${g.chats.reads ? group("Chats", chatsHtml(g)) : ""}
    ${g.servers.length ? group("MCP servers", g.servers.map((s) => rowHtml(s, g.name)).join(""), "A command runs on this computer, outside the box, so only pick ones you know. Each tool still asks before its first use.") : ""}
    ${g.rules.length ? group("Rules for every project", g.rules.map(ruleHtml).join(""), "Read them first. Every agent follows the ones you tick, until you turn them off in Rules.") : ""}
    ${g.places.length ? group("Rules in your projects", g.places.map(placeHtml).join(""), "Nothing to import here. When an agent works in one of these folders, mun shows you its rules first, also the ones that aren't in git.") : ""}
    ${g.keys ? group("Shortcuts", `<label class="row check"><span class="grow">Use ${esc(appKeys[g.keys])}'s shortcuts too<span class="muted"> · mun's own keep working</span></span><input type="checkbox" name="keys" checked></label><div class="row"><dl class="keys">${familiarText(g.keys).map((k) => `<dt>${esc(k.text)}</dt><dd>${k.keys.map((x) => `<kbd>${esc(x)}</kbd>`).join(" ")}</dd>`).join("")}</dl></div>`) : ""}
    ${g.left.length ? group("Can't come along", g.left.map(leftHtml).join("")) : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><a class="btn" href="#/settings/import">Cancel</a>${some ? `<button class="btn blue">Import</button>` : ""}</div>
  </form>`;
}

export function pickImport(box) {
  if (box.name === "pick") openRow(box);
  $(".err", box.form).hidden = true;
}

export async function bringAll(form) {
  const f = form.elements;
  const go = $(".btn.blue", form);
  go.disabled = true;
  const data = { app: it.id, chats: f.chats?.value || "none", servers: picksOf(form), rules: [...form.querySelectorAll('[name="rule"]:checked')].map((i) => i.value), keys: !!f.keys?.checked };
  const out = await api("POST", "/api/import/bring", data).finally(() => (go.disabled = false));
  if (data.keys) app.settings.keys = it.got.keys;
  it.out = out;
  if (!form.isConnected) return;
  paint(outHtml(it.id));
  main.scrollTop = 0;
  const h = $("#import h2", main);
  h.tabIndex = -1;
  h.focus();
}

// result
const chatLine = (c) => (c.done ? `${counted(c.n, "chats")} in Old Chats` : it.busy ? `Copying chat ${num(it.busy.done)} of ${num(it.busy.total)}…` : `Copying ${counted(c.n, "chats")}…`);

function cameHtml(c, id) {
  const [title, more, to, open] = {
    chats: () => ["Chats", chatLine(c), "old", "Old Chats"],
    servers: () => {
      const off = c.names.filter((n) => !c.all.includes(n));
      return ["MCP servers", [c.all.length && `${both(c.all)} ${c.all.length === 1 ? "is" : "are"} on for every agent.`, off.length && `${both(off)} ${off.length === 1 ? "is" : "are"} added, but no agent has ${off.length === 1 ? "it" : "them"} yet.`].filter(Boolean).join(" "), "settings/mcp", "MCP Servers"];
    },
    rules: () => ["Rules", `Every agent now follows ${both(c.names)}.`, "rules", "Rules"],
    keys: () => ["Shortcuts", `${appKeys[it.got?.keys] || appName(id)}'s shortcuts are on, next to mun's own.`, "settings/general", "General"],
  }[c.what]();
  return `<div class="row"><span class="grow"><b>${title}</b><br><span class="muted small" ${c.what === "chats" ? `id="im-busy" role="status"` : ""}>${esc(more)}</span></span><a class="btn small" href="#/${to}" ${aria(`Open ${open}`)}>Open</a></div>`;
}

const outHtml = (id) => `${group("What came over", it.out.came.map((c) => cameHtml(c, id)).join(""))}${it.out.left.length ? group("What didn't", it.out.left.map(leftHtml).join("")) : ""}<div class="actions"><a class="btn blue" href="#/agents">Go to Agents</a></div>`;

export function importNews(p) {
  const c = it.out?.came.find((x) => x.what === "chats");
  it.busy = p.ended ? null : p;
  if (!c || c.done) return;
  if (p.ended) Object.assign(c, { n: p.added, done: true });
  if (p.bad) it.out.left.unshift({ what: "Chats", n: p.bad, why: p.why || "mun couldn't read them" });
  const at = document.getElementById("im-busy");
  if (at && p.bad) paint(outHtml(it.id));
  else if (at) at.textContent = chatLine(c);
}

