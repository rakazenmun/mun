import { app, api, editor } from "../state.js";
import { esc, keyName, gbs, $, aria, ago } from "../text.js";
import { can, on } from "../notify.js";
import { pushHtml } from "../push.js";
import { qrSvg } from "../qr.js";
import { voiceHtml } from "../voice.js";
import { main } from "../draw.js";
import { openSheet } from "../sheet.js";
import { boxHtml, wallHtml } from "../box.js";
import { first } from "../sheets/agent.js";
import { small } from "../demo.js";
import { changerText } from "../bring.js";
import { keyHint } from "../needs.js";
import { themeHtml } from "./plugins.js";
import { pin, up } from "../places.js";
import { importPage } from "./import.js";
import { appKeys } from "../input/keys.js";

const netText = { ask: "Sites with packages and git don't ask.", any: "They can go to every site without asking.", off: "mun asks before a command goes online." };
const sounds = [["tune", "Each agent's own tune"], ["name", "Say its name"], ["off", "Off"]];

const page = (hash, title, sub, tools, html) => `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>${title}</h1><div class="sub">${sub}</div></div>${tools ? `<div class="tools">${tools}</div>` : ""}${pin(hash)}</div>
    ${html}
  </div>`;

function general() {
  const mine = window.mun ? `<label class="row check"><span class="grow">Tell me when an agent needs my OK, messages me, hits an error or reaches its budget, while mun is in the background</span><input type="checkbox" data-alerts ${app.settings.alerts === false ? "" : "checked"}></label>` : "";
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>General</h1><div class="sub">Saved on ${app.device ? esc(app.host) : "this computer"}.</div></div></div>
    <section class="group"><div class="group-head"><h2>Alerts</h2></div>
      <div class="list">${mine}
      ${pushHtml()}
      <div class="row"><span class="grow">Sound when an agent starts waiting on you</span><select data-sound aria-label="Sound when an agent starts waiting on you">${sounds.map(([v, t]) => `<option value="${v}" ${v === (app.settings.sound || "tune") ? "selected" : ""}>${t}</option>`).join("")}</select><button class="btn small" data-act="sound" aria-label="Play the sounds" ${app.settings.sound === "off" ? "disabled" : ""}>Play</button></div>
      <div class="row muted keyed">Press ${keyHint} to go to the next agent waiting on you.</div></div></section>
    ${can() ? `<section class="group"><div class="group-head"><h2>Alerts in this browser</h2></div>
      <div class="list"><label class="row check"><span class="grow">Tell me when an agent needs my OK, messages me, hits an error or reaches its budget, while this page is in the background</span><input type="checkbox" data-notify ${on() ? "checked" : ""}></label></div></section>` : ""}
    ${voiceHtml()}
    ${app.device ? "" : `<section class="group"><div class="group-head"><h2>Editor</h2></div>
      <div class="list"><div class="row"><span class="grow">Open agents' files in</span>${app.editors.length ? `<select data-editor aria-label="Editor for agents' files">${app.editors.map((e) => `<option value="${e.id}" ${e.name === editor() ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select>` : `<span class="muted">No editor found on this computer</span>`}</div></div></section>`}
    <section class="group"><div class="group-head"><h2>Commits</h2></div>
      <div class="list">${tick("Write titles and text with a model", "For merges and pull requests, once for each change, with the cheapest model of the agent's own key. Off, mun fills in a plain title.", "data-words", app.settings.words !== false)}</div></section>
    <section class="group"><div class="group-head"><h2>Shortcuts</h2><div class="tools"><button class="btn small" data-act="keys">See Them</button></div></div>
      <div class="list"><div class="row"><span class="grow">Also use the shortcuts you know from<span class="muted"> · mun's own keep working</span></span><select data-keys aria-label="Shortcuts from another app"><option value="">Nowhere</option>${Object.entries(appKeys).map(([v, t]) => `<option value="${v}" ${v === app.settings.keys ? "selected" : ""}>${t}</option>`).join("")}</select></div></div></section>
    ${commandHtml()}
    ${themeHtml()}
    <section class="group" id="developer"><div class="group-head"><h2>Developer</h2></div>
      <div class="list">${tick("Developer Mode", "Use local models for jobs they failed in our tests.", "data-developer", app.settings.developer)}</div></section>
    <div id="plug-sections"></div>
  </div>`;
}

// the switch is called by its first words, and the rest is read after it
function tick(text, more, name, on) {
  const id = `about-${name.replace(/\W+/g, "-")}`;
  return `<label class="row check"><span class="grow">${text}<span class="muted" id="${id}"> · ${more}</span></span><input type="checkbox" ${name} ${aria(text)} aria-describedby="${id}" ${on ? "checked" : ""}></label>`;
}

export function developerSheet() {
  openSheet(`<h2>Turn on Developer Mode?</h2><p>These models got jobs wrong when we tested them. They can break your code, or say they're done when they aren't. Check what they change.</p>
  <form data-form="developer">
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Turn On</button></div>
  </form>`);
}

const windows = () => app.wall.system === "win32";

const walls = () => page("settings/walls", "Sandbox", "What agents' commands can reach on this computer.", "", `<section class="group"><div class="group-head"><h2>Walls</h2></div>
      <div class="list">${tick(`Wall in commands${windows() ? "" : " and MCP servers"} that run on this computer`, `They can only change files in ${windows() ? "your agents' folders" : "the agent's folder"}, and can't read ${windows() ? "your keys or browser data" : "the rest of your home folder"}. mun asks when one needs more.`, `data-wall="walls"`, app.wall.on)}
      ${windows() ? "" : tick("Don't ask before commands the wall holds", `Rules that say ask first or never still count, and mun asks when a command needs something outside.${app.wall.net === "any" ? " They can use any site unless you change that here." : ""}`, 'data-wall="wallFree"', app.settings.wallFree)}
      ${tick("Ask before commands that only read", "Without a box, mun lets an agent run things like git diff, ls and grep in its own folder. It asks about everything else.", "data-askreads", app.settings.askReads)}
      ${app.wall.holdsNet ? `<div class="row"><span class="grow">Internet for these commands<span class="muted"> · ${netText[app.wall.net]}</span></span><select data-wall="wallNet" aria-label="Internet for these commands">${[["ask", "Ask for each site"], ["any", "Any site"], ["off", "Off"]].filter(([v]) => v !== "ask" || app.wall.sites).map(([v, t]) => `<option value="${v}" ${v === app.wall.net ? "selected" : ""}>${t}</option>`).join("")}</select></div>` : ""}
      <div class="row" id="wall">${wallHtml()}</div></div></section>
    <section class="group"><div class="group-head"><h2>Boxes</h2></div>
      <div class="list"><form class="row" data-form="box"><span class="grow">Run agent commands in a Linux box that holds only their folder</span><label class="check"><input type="checkbox" name="boxes" aria-label="On, run commands in a Linux box" ${app.settings.boxes ? "checked" : ""}>On</label><input name="boxMemory" type="number" min="0.25" max="16" step="0.25" value="${app.settings.boxMemory || 1}" class="num" aria-label="Memory for each box, GB"><span>GB each</span><button class="btn small" aria-label="Save sandbox">Save</button></form>
      ${tick("Internet in boxes", "Nothing leaves the box without your OK. Turn this on to give that OK for every box.", "data-boxnet", app.settings.boxNet !== false)}
      <div class="row" id="box">${boxHtml()}</div>
      <div class="row muted">${{ darwin: "On a Mac, mun runs one small Linux VM with Apple's virtualization (through Lima). The first setup downloads about 1 GB.", win32: "On Windows, mun uses WSL2 with Podman. The first setup may ask you to restart.", linux: "On Linux, mun uses Docker or Podman." }[app.box.system] || ""} Agents with full access still run commands on this computer.</div></div></section>`);

const devices = () => page("settings/devices", "Other Devices", "Use this mun from somewhere else.", "", `<section class="group"><div class="group-head"><h2>Other computers</h2><div class="tools"><button class="btn small" data-act="new-link">New Link</button></div></div>
      <div class="list"><div class="row"><span class="grow">Use this mun from another computer over SSH. With mun installed there, type <span class="mono">mun connect ${esc(app.user)}@${esc(app.host)}</span></span></div>
      <form class="row" data-form="at"><span class="grow">On a phone or any browser, through Tailscale or your own https address</span><input name="at" type="url" value="${esc(app.at)}" placeholder="https://homepc.example.ts.net" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Address for other browsers"><button class="btn small" aria-label="Save address">Save</button></form>
      ${app.at ? `<div class="row muted">mun itself stays on this computer. Send ${esc(new URL(app.at).host)} to http://127.0.0.1:4747. With Tailscale: tailscale serve --bg 4747. Then press New Link.</div>` : ""}
      ${viewedFar() ? "" : tick("Let them open terminals too", "Anyone signed in there could then type commands on this computer as you.", "data-farshell", app.settings.farShell)}
      <div id="devices">${devicesHtml()}</div></div></section>
    <section class="group"><div class="group-head"><h2>Phone</h2></div><div id="bridge">${bridgeHtml()}</div></section>`);

const servers = () => page("settings/mcp", "MCP Servers", "They give agents more tools, like GitHub, a database or a browser.", `<button class="btn" data-act="bring-mcp" aria-label="Import MCP servers from other apps">Import</button><button class="btn blue" data-act="add-mcp">Add Server</button>`, `<div class="list"><div id="mcp">${mcpHtml()}</div>
      <div class="row muted">A command runs on this computer, outside the box${windows() ? "" : " but behind the wall"}. Turn a server on for every agent here, or for one in its Edit sheet. Each tool asks before its first use.</div></div>`);

const pages = { settings: general, "settings/general": general, "settings/walls": walls, "settings/devices": devices, "settings/mcp": servers };
export const settingsPage = (hash) => (/^settings\/import/.test(hash) ? importPage(hash) : (pages[hash] || general)());

export function capHtml() {
  return `<section class="group cap"><div class="group-head"><h2>Memory cap</h2></div>
      <div class="list"><form class="row" data-form="cap"><span class="grow">Ollama models, boxes and mun together stay under</span><input name="cap" type="number" min="1" max="1024" step="1" value="${app.settings.cap}" class="num" aria-label="Memory cap, GB"><span>GB</span><button class="btn small" aria-label="Save memory cap">Save</button></form>
      <div class="row" id="memory"><span class="muted">Checking…</span></div>
      <div class="row muted">This computer has ${Math.round(app.memory / 2 ** 30)} GB of memory. mun runs one big Ollama model at a time and won't load one that goes over the cap.</div></div></section>`;
}

export function routerForm() {
  return `<div class="list"><form class="row" data-form="router"><span class="grow">Model that decides who steps in</span><select name="keyId" aria-label="Router API key"><option value="">Automatic</option>${app.keys.map((k) => `<option value="${k.id}" ${k.id === app.settings.router?.keyId ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select><select name="model" aria-label="Router model" hidden></select><input name="typed" aria-label="Router model" placeholder="Type a model name" autocomplete="off" hidden><button class="btn small" aria-label="Save router">Save</button></form>
      <div class="row muted" id="router-note">Automatic uses Qwen Small once it's downloaded in Local Models, otherwise the lead's own model.</div></div>`;
}

const viewedFar = () => !!app.at && location.origin === app.at;

function commandHtml() {
  const c = app.command;
  if (!c) return "";
  if (c.code) return `<section class="group"><div class="group-head"><h2>Terminal</h2></div>
      <div class="list"><div class="row"><span class="grow">Use your agents from any terminal with <span class="mono">mun</span>${c.on ? `. See what it does with <span class="mono">mun help</span>` : `. This copy runs from its code, so run <span class="mono">npm link</span> in its folder to get it`}.</span>${c.on ? `<span class="muted">On</span>` : ""}</div></div></section>`;
  const button = !c.on ? `<button class="btn small" data-act="command" data-on="1" aria-label="Turn on the terminal command">Turn On</button>` : c.own ? `<button class="btn small" data-act="command" aria-label="Turn off the terminal command">Turn Off</button>` : `<span class="muted">On</span>`;
  return `<section class="group"><div class="group-head"><h2>Terminal</h2></div>
      <div class="list"><div class="row"><span class="grow">Start, answer and merge your agents from any terminal with <span class="mono">mun</span>${c.on ? `. See what it does with <span class="mono">mun help</span>.` : ""}</span>${button}</div>
      ${c.hidden ? `<div class="row"><span class="grow">If your terminal can't find it, sign out and in again, or add this line to your shell's settings:<br><span class="mono">export PATH="$HOME/.local/bin:$PATH"</span></span></div>` : ""}
      ${c.error ? `<div class="row danger">${esc(c.error)}</div>` : ""}</div></section>`;
}

export async function routerModels(keyId) {
  const pick = $('form[data-form="router"] select[name="model"]', main);
  if (!pick) return;
  const typed = pick.form.elements.typed;
  pick.hidden = !keyId;
  typed.hidden = true;
  if (!keyId) return;
  pick.innerHTML = `<option value="">Loading…</option>`;
  const key = app.keys.find((k) => k.id === keyId);
  const { models } = await api("GET", `/api/keys/${keyId}/models`).catch(() => ({ models: [] }));
  if (pick.form.elements.keyId.value !== keyId) return;
  const list = models.length ? models : first(key).slice();
  const r = app.settings.router;
  if (!list.length && key.provider === "custom") {
    pick.hidden = true;
    pick.innerHTML = "";
    typed.hidden = false;
    typed.value = r?.keyId === keyId ? r.model : "";
    return;
  }
  if (r?.keyId === keyId && r.model && !list.includes(r.model)) list.unshift(r.model);
  const want = r?.keyId === keyId ? r.model : list.find((m) => m === small().tag) || list[0];
  pick.innerHTML = list.length ? list.map((m) => `<option ${m === want ? "selected" : ""}>${esc(m)}</option>`).join("") : `<option value="">No models yet</option>`;
}

export async function loadMemory() {
  const m = await api("GET", "/api/memory");
  const box = document.getElementById("memory");
  if (!box) return;
  const boxes = m.boxes.reduce((t, x) => t + x.size, 0);
  const used = m.mun + m.models.reduce((t, x) => t + x.size, 0) + m.vm + boxes;
  box.innerHTML = `<div class="grow"><div class="meter ${used > m.cap ? "over" : ""}"><span style="width:${Math.min(100, (used / m.cap) * 100)}%"></span></div><div class="muted">${gbs(used)} of ${gbs(m.cap)} · mun ${gbs(m.mun)}${m.vm ? ` · Linux VM ${gbs(m.vm)}` : ""}${m.boxes.length ? ` · ${m.boxes.length} box${m.boxes.length === 1 ? "" : "es"} ${gbs(boxes)}` : ""}${m.models.map((x) => ` · ${esc(x.name)} ${gbs(x.size)}`).join("")}</div></div>`;
}

setInterval(() => app.view === "local" && !document.hidden && loadMemory().catch(() => {}), 5000);

// mcp
const whyFull = { browser: ", because it opens a browser", hands: ", because it works in your other apps and files", old: ", because it didn't start behind the wall", docker: ", because of what its Docker command opens" };
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

function canText(a) {
  if (!a) return "";
  if (a.how === "full") return `Runs with your full access${whyFull[a.why] || ""}.`;
  const of = (act) => a.can.filter((x) => (x.act === "write") === act).map((x) => x.name);
  const files = [of(true).length && `Can change ${list(of(true))}.`, of(false).length && `Can read ${list(of(false))}.`].filter(Boolean).join(" ");
  if (a.how === "docker") return `Runs in its own Docker container. ${files}`;
  return `${files || "Can't see your files."} ${{ any: "Can go to any site.", some: `Can only go to sites with packages and git${a.sites.length ? `, and ${list(a.sites)}` : ""}.`, off: "Has no internet." }[a.net]}`;
}

const accessHtml = (s) => (s.access ? `<br><span class="small ${s.access.how === "full" && s.access.why !== "none" ? "warnish" : "muted"}">${esc(canText(s.access))}${s.access.tried ? ` It tried to reach ${esc(list(s.access.tried))}.` : ""}</span>` : "");

export function mcpAccessSheet(s) {
  const a = s.access;
  const walled = a.how === "wall";
  openSheet(`<h2>What ${esc(s.name)} can reach</h2><p>${esc(canText(a))}</p>
  <form data-form="mcp-access" data-id="${s.id}">
    <label class="check"><input type="checkbox" name="walled" ${walled ? "checked" : ""}>Keep it behind the wall</label>
    ${walled ? `${a.can.length ? `<label>Your files</label><div class="checks">${a.can.map((x) => `<label class="check"><input type="checkbox" name="keep" value="${esc(x.path)}" checked><span><span class="mono">${esc(x.name)}</span> <span class="muted">${x.act === "write" ? "Change" : "Read"}</span></span></label>`).join("")}</div>` : ""}
    <label>Add a file or folder</label><div class="pick"><input name="add" class="mono" autocomplete="off" spellcheck="false" placeholder="~/Documents">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="add">Choose…</button>` : ""}<select name="act" aria-label="What it can do there"><option value="read">Read</option><option value="write">Change</option></select></div>
    <label>Internet</label><select name="net">${[["any", "Any site"], ["some", "Only packages, git and the sites below"], ["off", "Off"]].filter(([v]) => v !== "some" || app.wall.sites).map(([v, t]) => `<option value="${v}" ${v === a.net ? "selected" : ""}>${t}</option>`).join("")}</select>
    ${app.wall.sites ? `<textarea name="sites" rows="2" class="mono" aria-label="Sites" placeholder="api.example.com" ${a.net === "some" ? "" : "hidden"}>${esc(a.sites.join("\n"))}</textarea>` : ""}` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Save</button></div>
  </form>`);
}

export function mcpHtml() {
  if (!app.mcp.length) return `<div class="row muted">No servers yet.</div>`;
  return app.mcp.map((s) => {
    const state = s.status === "on" ? `<span class="dot on"></span>${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}${s.weight ? `, about ${s.weight.toLocaleString("en-US")} tokens in each message` : ""}` : s.status === "error" ? `<span class="dot err"></span><span class="red">${esc(s.error)}</span>` : s.status === "signin" ? `<span class="dot waiting"></span>Sign in to connect` : `<span class="dot"></span>Connecting…`;
    return `<div class="row"><span class="grow"><b>${esc(s.name)}</b> <span class="mono muted">${esc(s.url || s.command)}</span><br><span class="muted small">${state}${s.env.length ? ` · sets ${esc(s.env.join(", "))}` : ""}${s.headers?.length ? ` · sends ${esc(s.headers.join(", "))}` : ""}${s.cwd ? ` · runs in ${esc(s.cwd)}` : ""}</span>${s.changers.length ? `<br><span class="red small">${esc(changerText(s.changers))}</span>` : ""}${accessHtml(s)}<label class="check small"><input type="checkbox" data-mcp-all="${s.id}" ${s.all ? "checked" : ""} ${aria(`${s.name} on for every agent`)}>On for every agent</label></span>${s.access && !["none"].includes(s.access.why) && s.access.how !== "docker" ? `<button class="btn small" data-act="mcp-access" data-id="${s.id}" ${aria(`Access of ${s.name}`)}>Access</button>` : ""}${s.status === "signin" ? `<button class="btn small blue" data-act="signin-mcp" data-id="${s.id}" data-url="${esc(s.signin)}" ${aria(`Sign In to ${s.name}`)}>Sign In</button>` : ""}<button class="btn small" data-act="retry-mcp" data-id="${s.id}" ${aria(`Reconnect ${s.name}`)}>Reconnect</button><button class="btn small" data-act="drop-mcp" data-id="${s.id}" ${aria(`Remove ${s.name}`)}>Remove</button></div>`;
  }).join("");
}

export function signIn(s) {
  if (s?.status === "signin") window.open(s.signin);
}

export function mcpSheet() {
  openSheet(`<h2>Add an MCP Server</h2><p>Give the command that starts the server, or its URL. If a URL server needs you to sign in, mun opens your browser.</p>
  <form data-form="mcp">
    <label>Name</label><input name="name" placeholder="github" autocomplete="off" required>
    <label>Command or URL</label><input name="where" class="mono" placeholder="npx -y @modelcontextprotocol/server-github" autocomplete="off" required>
    <label>Settings</label><textarea name="env" rows="2" class="mono" placeholder="GITHUB_TOKEN=..."></textarea>
    <div class="hint">One NAME=value per line, passed to a command as environment variables. They stay on this computer in ~/.mun.</div>
    <label>Headers</label><textarea name="headers" rows="2" class="mono" placeholder="Authorization: Bearer ..."></textarea>
    <div class="hint">One Name: value per line, sent with every request to a URL server. Use this for servers that take an API key.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Server</button></div>
  </form>`);
}

// other computers
export function devicesHtml() {
  return app.devices.map((d) => `<div class="row"><span class="grow"><b>${esc(d.name)}</b> <span class="muted">${d.id === app.device ? "This browser" : d.on ? "Open now" : `Last used ${ago(d.seen)}`}${d.by ? ` · Let in from ${esc(d.by)}` : ""}</span></span><button class="btn small red" data-act="drop-device" data-id="${d.id}" ${aria(`Sign out ${d.name}`)}>Sign Out</button></div>`).join("");
}

export function linkSheet({ code, minutes, at }) {
  const link = `${at || location.origin}/#in=${code}`;
  openSheet(`<h2>Sign in another browser</h2><p>This link works once, for ${minutes} minutes. Whoever opens it can do everything you can do in mun, and run commands on ${esc(app.host)}.</p>
  ${at ? qrSvg(link) : `<p>It only opens on this computer. For a phone, add an address under Other computers first.</p>`}
  <div class="mono val">${esc(link)}</div><button class="link" data-act="copy" data-text="${esc(link)}">Copy</button>
  <div class="actions"><button class="btn blue" data-act="close">Done</button></div>`);
}

// phone
export function bridgeHtml() {
  const row = (kind, name, how) => {
    const b = app.bridge[kind];
    if (!b) return `<div class="row"><span class="grow"><b>${name}</b> <span class="muted">${how}</span></span><button class="btn small" data-act="bridge" data-kind="${kind}" ${aria(`Connect ${name}`)}>Connect</button></div>`;
    const line = b.error ? `<span class="danger">${esc(b.error)}</span>` : b.paired ? `Talking to ${esc(b.owner)} through ${esc(b.bot)}` : b.locked ? `<span class="danger">Too many wrong codes. Disconnect and connect again for a new code.</span>` : `Send <b class="mono">/start ${esc(b.code)}</b> to ${esc(b.bot)} from your phone to pair it`;
    return `<div class="row"><span class="grow"><b>${name}</b> <span class="muted">${line}</span></span><button class="btn small red" data-act="unbridge" data-kind="${kind}" ${aria(`Disconnect ${name}`)}>Disconnect</button></div>`;
  };
  return `<div class="list">${row("telegram", "Telegram", "Use your own bot from BotFather")}${row("discord", "Discord", "Use your own bot from the Developer Portal")}
  <div class="row muted">Message your agents and answer their asks from your phone. Only your own account can use the bot. Start a message with @Name to send it to one agent.</div></div>`;
}

export function bridgeSheet(kind) {
  const tg = kind === "telegram";
  openSheet(`<h2>Connect ${tg ? "Telegram" : "Discord"}</h2>
  <p>${tg ? "In Telegram, message @BotFather, send /newbot and copy the token it gives you. After you save, mun shows a code to send to your bot so it knows it's you." : "In the Discord Developer Portal, make an application, add a bot and copy its token. Invite it to a server you're in so it can DM you. Turn on Developer Mode in Discord's settings, then right-click your name and Copy User ID."}</p>
  <form data-form="bridge" data-kind="${kind}">
    <label>Bot token</label><input name="token" type="password" required autocomplete="off">
    ${tg ? "" : `<label>Your user ID</label><input name="owner" inputmode="numeric" required autocomplete="off" placeholder="123456789012345678">`}
    <div class="muted small">The token is saved only on this computer. Anyone else who messages the bot is ignored.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Connect</button></div>
  </form>`);
}
