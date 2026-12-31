import { token, lost } from "./key.js";

export { token };
export const tab = Math.random().toString(36).slice(2);

// drawing a chat of 2000 messages took over a second
export const PAGE = 300;
export const app = { rows: PAGE, providers: [], keys: [], agents: [], teams: [], chat: [], requests: [], goals: [], rules: [], offers: [], tasks: [], merges: [], lines: [], projects: [], project: "main", view: null, live: null, seen: {}, asked: new Set(), pulls: {}, routes: null, open: new Set(), tray: [], drafts: {}, archived: [], diffs: new Map(), files: new Map(), mcp: [], bridge: {}, plugins: [], editors: [], clis: {}, saves: { stuck: "", hurt: [] }, routing: new Map() };
export const names = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama", chatgpt: "ChatGPT", openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Custom", test: "Test" };

// lookups
export const appName = (id) => names[id] || { cursor: "Cursor", vscode: "VS Code" }[id] || id;
export const agentById = (id) => app.agents.find((a) => a.id === id) || (id && app.boss?.agent?.id === id ? app.boss.agent : undefined);
export const goalOf = (id) => app.goals.find((g) => g.agentId === id);
export const inHere = (x) => (x.project || "main") === app.project;
export const reposOf = (a) => a?.repos || [{ name: "", folder: a?.folder, git: a?.git }];
export const here = (list) => app[list].filter(inHere);
export const projectName = () => app.projects.find((p) => p.id === app.project)?.name || "";
export const raceNow = () => here("races").at(-1);
export const cloud = () => app.keys.filter((k) => k.provider !== "ollama" && (!k.app || app.clis[k.id]?.status === "ready"));
export const editor = () => (app.editors.find((e) => e.id === app.settings.editor) || app.editors[0])?.name || "";
const tried = (a) => a.status !== "error" || a.spent?.output > 0;
// the key a person means for a new agent: the one just added, then one that works
export function goodKey() {
  const by = (id) => app.keys.find((k) => k.id === id);
  const fits = (k) => !app.agents.some((a) => a.keyId === k.id) || app.agents.some((a) => a.keyId === k.id && tried(a));
  return by(app.fresh) || by(here("agents").findLast(tried)?.keyId) || cloud().find(fits) || app.keys[0];
}
export const short = (p) => (app.home && String(p).startsWith(app.home) && /^([\\/]|$)/.test(String(p).slice(app.home.length)) ? "~" + String(p).slice(app.home.length) : p);

// server
export const headers = () => ({ "x-mun-token": token, "x-mun-tab": tab, "content-type": "application/json", ...(app.settings && { "x-mun-project": app.project }) });

export async function api(method, url, data, { once, wait } = {}) {
  const res = await fetch(url, { method, headers: { ...headers(), ...(once && { "x-mun-once": once }) }, signal: wait && AbortSignal.timeout(wait), body: data ? JSON.stringify(data) : undefined }).catch(() => {
    throw new Error("Couldn't reach mun. Try again when it's connected.");
  });
  const out = await res.json();
  if (res.status === 401 && out.error === "Sign in again.") lost();
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}
