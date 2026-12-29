import { app } from "./state.js";
import { esc, aria } from "./text.js";
import { plug, puzzle } from "./plug.js";

const icon = {
  general: `<path d="M3 6h9M15 6h2M3 14h2M8 14h9"/><circle cx="13.5" cy="6" r="1.8"/><circle cx="6.5" cy="14" r="1.8"/>`,
  keys: `<circle cx="7" cy="10" r="3.5"/><path d="M10.5 10H17.5M15 10v2.5M17.5 10v2"/>`,
  local: `<rect x="3" y="4" width="14" height="9.5" rx="2"/><path d="M7 16.5h6M10 13.5v3"/>`,
  router: `<circle cx="10" cy="4.5" r="2"/><circle cx="4.5" cy="15.5" r="2"/><circle cx="15.5" cy="15.5" r="2"/><path d="M10 6.5v3.5M10 10l-4.5 3.5M10 10l4.5 3.5"/>`,
  rules: `<path d="M10 2.5l6 2.2v4.6c0 3.8-2.5 6.7-6 8.2-3.5-1.5-6-4.4-6-8.2V4.7z"/><path d="M7.5 10l1.8 1.8 3.4-3.6"/>`,
  walls: `<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M3 8h14M3 12.3h14M8 3.5V8M12.5 8v4.3M8 12.3v4.2"/>`,
  devices: `<rect x="2.5" y="4" width="10.5" height="8" rx="1.6"/><path d="M5 15h5"/><rect x="12" y="7.5" width="5.5" height="9" rx="1.4"/>`,
  mcp: `<rect x="3" y="3.5" width="14" height="5.5" rx="1.6"/><rect x="3" y="11" width="14" height="5.5" rx="1.6"/><path d="M6 6.3h.1M6 13.8h.1"/>`,
  plugins: puzzle,
  import: `<path d="M10 3v9M6.5 8.5L10 12l3.5-3.5"/><path d="M3.5 12.5v2A1.5 1.5 0 0 0 5 16h10a1.5 1.5 0 0 0 1.5-1.5v-2"/>`,
  debate: `<path d="M2.5 4.5A1.5 1.5 0 0 1 4 3h6a1.5 1.5 0 0 1 1.5 1.5V8A1.5 1.5 0 0 1 10 9.5H6l-3 2.5V9.2A1.5 1.5 0 0 1 2.5 8z"/><path d="M17.5 12A1.5 1.5 0 0 0 16 10.5h-6A1.5 1.5 0 0 0 8.5 12v2.5A1.5 1.5 0 0 0 10 16h4l3 2.5v-2.8a1.5 1.5 0 0 0 .5-1.2z"/>`,
  race: `<path d="M4.5 17.5v-15"/><path d="M4.5 3.5c4-2 7 2 11 0v7.5c-4 2-7-2-11 0"/>`,
  scores: `<path d="M4 16.5v-5M10 16.5v-13M16 16.5V8"/>`,
};

export const svg = (id) => `<svg viewBox="0 0 20 20" aria-hidden="true">${icon[id] || id}</svg>`;

const inSettings = [
  [["settings/general", "General", icon.general]],
  [["keys", "API Keys", icon.keys], ["local", "Local Models", icon.local], ["router", "Router", icon.router]],
  [["rules", "Rules", icon.rules], ["settings/walls", "Sandbox", icon.walls]],
  [["settings/devices", "Other Devices", icon.devices], ["settings/mcp", "MCP Servers", icon.mcp], ["plugins", "Plugins", icon.plugins], ["settings/import", "Import", icon.import]],
];
const others = [["race", "Race", icon.race, "chat"], ["debate", "Debate", icon.debate, "chat"], ["scores", "Scores", icon.scores, "dashboard"]];

const ours = () => plug.pages.map((pg) => [`p/${pg.plugin}/${pg.id}`, pg.title, pg.icon || puzzle]);
const groups = () => [...inSettings.slice(0, -1), [...inSettings.at(-1), ...ours()]];

export const places = () => [...others, ...groups().flat().map((x) => [...x, "settings"])].map(([id, title, icon, home]) => ({ id, title, icon, home }));
const placeOf = (hash) => places().find((p) => p.id === (hash === "settings" ? "settings/general" : hash?.replace(/^(settings\/\w+)\/.*/, "$1")));

// a page from a plugin you added yourself shows in the sidebar until you take it out
const built = (id) => app.plugins.find((p) => p.id === id.split("/")[1])?.from === "built in";
export const pinned = ({ id }) => app.settings?.pins?.[id] ?? (id.startsWith("p/") && !built(id));
export const isSettings = (hash) => hash === "settings" || placeOf(hash)?.home === "settings";

export function homeOf(hash) {
  if (/^old(\/|$)/.test(hash)) return "chat";
  if (/^archived(\/|$)/.test(hash)) return "agents";
  if (/^merges?(\/|$)/.test(hash)) return "agents";
  if (hash === "boxlog") return "settings";
  return placeOf(hash)?.home;
}

export const up = (hash, title) => `<a class="up" href="#/${esc(hash)}"><span aria-hidden="true">‹</span> <span class="sr">Back to </span>${esc(title)}</a>`;

export function pin(id) {
  const p = placeOf(id);
  const on = pinned(p);
  const text = on ? "Remove from the sidebar" : "Keep in the sidebar";
  return `<button class="pin" data-act="pin" data-id="${esc(p.id)}" aria-pressed="${on}" title="${text}" ${aria(`Keep ${p.title} in the sidebar`)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3h6l-.8 5.2 2.8 2.6v1.4H5v-1.4l2.8-2.6zM10 12.2V17"/></svg></button>`;
}

export function settingsNav(hash) {
  const on = placeOf(hash)?.id;
  return `<nav class="set-nav" aria-label="Settings">${hash === "settings" ? `<h1>Settings</h1>` : ""}${groups().map((g) => `<div>${g.map(([id, title, icon]) => `<a href="#/${esc(id)}" ${id === on ? `class="on" aria-current="page"` : ""}><svg viewBox="0 0 20 20" aria-hidden="true">${icon}</svg><span>${esc(title)}</span></a>`).join("")}</div>`).join("")}</nav>`;
}
