import { asking } from "../ask.js";
import { api, app, agentById, here, inHere, reposOf } from "../state.js";
import { esc, $ } from "../text.js";
import { later, main, sheet, toast } from "../draw.js";
import { leaveAsk, openSheet } from "../sheet.js";
import { agentSheet } from "../sheets/agent.js";
import { mergeSheet } from "../sheets/merge.js";
import { prSheet } from "../sheets/pr.js";
import { fit } from "../composer.js";
import { openFind } from "../find.js";
import { openFiles, openPalette } from "./palette.js";
import { near as local } from "./menu.js";
import { putAway } from "../pages/archive.js";
import { canTerm, pressTerm } from "../terminal.js";
import { canTalk, talk } from "../voice.js";

const mac = /^Mac/.test(navigator.platform);
const say = (keys) => keys.map((k) => (mac ? { Mod: "⌘", Shift: "⇧", Ctrl: "⌃" }[k] || k : { Mod: "Ctrl" }[k] || k)).join(mac ? "" : "+");
const near = 2000;
let pressed = 0;

export const agentHere = () => (/^agent\//.test(app.view || "") ? agentById(app.view.split("/")[1]) : null);
const branches = (a) => (a ? reposOf(a).filter((r) => r.git) : []);
const box = () => $(".composer textarea:not(:disabled)", main);

function changes(a) {
  const at = branches(a).length ? "branch" : "changes";
  location.hash = app.view === `agent/${a.id}` ? `#/agent/${a.id}/${at}` : `#/agent/${a.id}`;
}

const terminal = (a) => api("POST", `/api/agents/${a.id}/terminal`);

const all = [
  { id: "new", keys: ["Mod", "N"], text: "New agent", run: () => agentSheet() },
  { id: "jump", keys: ["Mod", "1"], to: "9", text: "Go to agent 1 to 9" },
  { id: "write", keys: ["Mod", "L"], text: "Go to the message box", run: () => box()?.focus(), when: () => box() },
  { id: "voice", keys: ["Mod", "Shift", "L"], text: "Type by voice, and stop", run: () => talk(), when: () => canTalk() },
  { id: "changes", keys: ["Mod", "Shift", "D"], text: "See changes, and back", run: () => changes(agentHere()), when: agentHere },
  { id: "merge", keys: ["Mod", "Shift", "M"], text: "Merge", run: () => mergeSheet(agentHere().id, branches(agentHere())[0].name), when: () => branches(agentHere()).length },
  { id: "archive", keys: ["Mod", "Shift", "E"], text: "Archive the agent", run: () => putAway(agentHere().id), when: agentHere },
  { id: "shell", keys: ["Ctrl", "`"], text: "Terminal", run: () => pressTerm(agentHere().id), when: () => canTerm() && agentHere() },
  { id: "term", keys: ["Ctrl", "Shift", "`"], text: "Open its folder in your own terminal app", run: () => terminal(agentHere()), when: () => local() && agentHere() },
  { id: "file", keys: ["Mod", "P"], text: "Find a file of the agent", run: () => openFiles(), when: agentHere },
  { keys: ["Esc"], text: "Leave the changes, back to the agent", plain: true },
  { keys: mac ? ["Mod", "["] : ["Alt", "←"], text: "Go back" },
  { keys: ["Mod", "K"], text: "Search chats, agents and actions" },
  { id: "find", keys: ["Mod", "F"], text: "Find on this page", run: openFind, when: () => window.mun },
  { keys: ["Mod", "J"], text: "Next agent waiting on you" },
  { id: "all", keys: ["Mod", "Shift", "P"], text: "All actions", run: () => openPalette() },
  { keys: ["↑"], text: "Your last message, in an empty box" },
  { keys: ["Esc", "Esc"], text: "Stop the agent", plain: true },
  { keys: ["Mod", "⏎"], text: "Allow once, on an ask" },
  { keys: ["Mod", "Shift", "⏎"], text: "Allow always, on an ask" },
  { keys: ["Mod", "⌫"], text: "Deny, on an ask" },
  { keys: ["Esc"], text: "Answer an ask later", plain: true },
  { id: "keys", keys: ["Mod", "/"], text: "This list", run: () => keysSheet() },
];

// from other apps
const go = (hash) => () => (location.hash = hash);
const write = () => (box() ? box().focus() : agentSheet());
const busyHere = () => ["working", "waiting"].includes(agentHere()?.status);

function step(by) {
  const list = here("agents");
  const at = list.indexOf(agentHere());
  if (list.length) location.hash = `#/agent/${list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length].id}`;
}

const search = { keys: ["Mod", "P"], code: "KeyP", text: "Search", run: () => openPalette() };
const settings = { keys: ["Mod", ","], code: "Comma", text: "Settings", run: go("#/settings") };
const familiar = {
  cursor: [
    { keys: ["Mod", "L"], code: "KeyL", text: "Message box, or a new agent", run: write },
    { keys: ["Mod", "I"], code: "KeyI", text: "Message box, or a new agent", run: write },
    { keys: ["Mod", "Shift", "⌫"], code: "Backspace", text: "Stop the agent", run: () => api("POST", `/api/agents/${agentHere().id}/stop`), when: busyHere },
    { keys: ["Mod", "T"], code: "KeyT", text: "New agent", run: () => agentSheet() },
    // on a Mac this key goes back a page
    ...(mac ? [] : [
      { keys: ["Mod", "["], code: "BracketLeft", text: "Previous agent", run: () => step(-1) },
      { keys: ["Mod", "]"], code: "BracketRight", text: "Next agent", run: () => step(1) },
    ]),
    { keys: ["Mod", "E"], code: "KeyE", text: "All agents", run: go("#/agents") },
    search,
    settings,
    { ...settings, keys: ["Mod", "Shift", "J"], code: "KeyJ" },
  ],
  vscode: [{ keys: mac ? ["Ctrl", "Mod", "I"] : ["Mod", "Alt", "I"], code: "KeyI", text: "Message box, or a new agent", run: write }, search, settings],
};
export const appKeys = { cursor: "Cursor", vscode: "VS Code" };
const mods = (keys) => ["Ctrl", "Alt", "Shift", "Meta"].filter((m) => keys.includes(m) || (keys.includes("Mod") && m === (mac ? "Meta" : "Ctrl"))).join();
const held = (ev) => ["Ctrl", "Alt", "Shift", "Meta"].filter((m) => ev[`${m.toLowerCase()}Key`]).join();
export function familiarText(id) {
  const all = new Map();
  for (const k of familiar[id] || []) all.set(k.text, [...(all.get(k.text) || []), say(k.keys)]);
  return [...all].map(([text, keys]) => ({ text, keys }));
}

function fromApp(ev) {
  if (!sheet.hidden || asking() || ev.target.matches?.(".screen.held") || ev.getModifierState?.("AltGraph")) return false;
  const k = (familiar[app.settings.keys] || []).find((x) => x.code === ev.code && mods(x.keys) === held(ev));
  if (!k || (k.when && !k.when())) return false;
  if (!ev.repeat) Promise.resolve(k.run()).catch((err) => toast(err.message));
  return true;
}

const shown = (k) => (["shell", "term"].includes(k.id) ? k.keys.join("+") : k.plain ? k.keys.join(" ") : `${say(k.keys)}${k.to ? ` to ${k.to}` : ""}`);
export const hint = (id) => shown(all.find((k) => k.id === id));

export function keysSheet() {
  openSheet(`<h2>Keyboard Shortcuts</h2><dl class="keys">${all.map((k) => `<dt>${esc(k.text)}</dt><dd><kbd>${esc(shown(k))}</kbd></dd>`).join("")}</dl>${appKeys[app.settings.keys] ? `<h3>From ${appKeys[app.settings.keys]}</h3><dl class="keys">${familiarText(app.settings.keys).map((k) => `<dt>${esc(k.text)}</dt><dd>${k.keys.map((x) => `<kbd>${esc(x)}</kbd>`).join(" ")}</dd>`).join("")}</dl>` : ""}<div class="actions"><button class="btn" data-act="close">Close</button></div>`);
}

function shortcut(ev) {
  const term = ev.ctrlKey && ev.code === "Backquote" && !ev.metaKey && (ev.shiftKey ? "term" : "shell");
  if ((!term && !(mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey)) || ev.altKey) return false;
  // the last one can still be starting, and the next task went into its chat
  const sent = !sheet.hidden && !!$("form[data-sent]", sheet);
  if ((!sheet.hidden && !sent) || asking() === "sure") return false;
  if (!sent && !ev.shiftKey && /^Digit[1-9]$/.test(ev.code)) {
    const a = here("agents")[ev.code.at(-1) - 1];
    if (!a) return false;
    leaveAsk();
    location.hash = `#/agent/${a.id}`;
    return true;
  }
  const k = term ? all.find((x) => x.id === term) : all.find((x) => x.run && !["shell", "term"].includes(x.id) && x.keys.at(-1).toLowerCase() === ev.key.toLowerCase() && x.keys.includes("Shift") === ev.shiftKey);
  if (!k || (k.when && !k.when()) || (sent && k.id !== "new")) return false;
  if (ev.repeat) return true;
  leaveAsk();
  Promise.resolve(k.run()).catch((err) => toast(err.message));
  return true;
}

later({ shortcut });

export function backKey(ev) {
  const back = mac ? ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key === "[" : ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.key === "ArrowLeft";
  if (!back || ev.shiftKey || ev.repeat || !sheet.hidden || asking()) return false;
  ev.preventDefault();
  history.back();
  return true;
}

export function leaveKey(ev) {
  if (ev.key !== "Escape" || ev.repeat || !sheet.hidden || asking() || !/^agent\/\w+\/(branch|changes)(\/|$)/.test(app.view || "") || ev.target.matches?.("input:not([type=checkbox]), textarea, select")) return false;
  location.hash = `#/agent/${app.view.split("/")[1]}`;
  return true;
}

// the first press only says so, because Esc also closes things
export function stopKey(ev) {
  if (ev.key !== "Escape" || ev.repeat || !sheet.hidden || asking() || ev.target.closest?.("#until, .screen, .panel")) return false;
  const a = [`agent/${app.live?.id}`, "boss"].includes(app.view) && agentById(app.live?.id);
  if (!a || !["working", "waiting"].includes(a.status)) return false;
  if (Date.now() - pressed > near) {
    pressed = Date.now();
    toast(`Press Esc again to stop ${a.name}`);
    return true;
  }
  pressed = 0;
  api("POST", `/api/agents/${a.id}/stop`).catch((err) => toast(err.message));
  return true;
}

// said before
const past = { at: 0, text: "" };

function recall(ev) {
  const el = ev.target;
  if (!["ArrowUp", "ArrowDown"].includes(ev.key) || ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return false;
  const boss = el.matches('[data-form="boss"] textarea');
  if ((!boss && !el.matches('[data-form="say"] textarea')) || (el.value && el.value !== past.text)) return false;
  const a = agentHere();
  const mine = boss ? app.live.events.filter((e) => e.type === "msg" && e.dir === "in" && e.from === "user" && e.text) : app.chat.filter((m) => m.typed && m.text && m.at >= a.added && (m.to === a.name || m.to === "everyone") && inHere(m));
  const said = [...new Set(mine.map((m) => m.text).reverse())];
  const at = (el.value ? past.at : -1) + (ev.key === "ArrowUp" ? 1 : -1);
  if (at < -1 || at >= said.length || (!el.value && ev.key === "ArrowDown")) return false;
  Object.assign(past, { at, text: said[at] || "" });
  el.value = past.text;
  fit(el);
  el.setSelectionRange(el.value.length, el.value.length);
  return true;
}

export function keyPress(ev) {
  if (!shortcut(ev) && !fromApp(ev) && !recall(ev)) return false;
  ev.preventDefault();
  return true;
}

export function actions() {
  const a = agentHere();
  const out = [];
  if (a) {
    out.push({ label: `See ${a.name}'s Changes`, hint: hint("changes"), run: () => changes(a) });
    for (const r of branches(a)) {
      const at = r.name ? ` in ${r.name}` : "";
      out.push({ label: `Merge ${a.name}'s Branch${at}`, hint: r.name ? "Action" : hint("merge"), run: () => mergeSheet(a.id, r.name) });
      out.push({ label: `Open a Pull Request${at}`, hint: "Action", run: () => prSheet(a.id, r.name) });
    }
    out.push({ label: `Archive ${a.name}`, hint: hint("archive"), run: () => putAway(a.id) });
    out.push({ label: `Find a File of ${a.name}`, hint: hint("file"), more: "open quick", run: () => openFiles() });
    if (canTerm()) out.push({ label: `${a.name}'s Terminal`, hint: hint("shell"), more: "shell console run", run: () => pressTerm(a.id) });
    if (local()) out.push({ label: `Open ${a.name}'s Folder in Your Terminal App`, hint: hint("term"), more: "shell console", run: () => terminal(a) });
    if (["working", "waiting"].includes(a.status)) out.push({ label: `Stop ${a.name}`, hint: "Esc Esc", run: () => api("POST", `/api/agents/${a.id}/stop`) });
  }
  return out;
}
