export const token = document.querySelector('meta[name="mun-token"]').content;
try {
  if (!window.mun) localStorage.setItem("mun-key", token);
} catch {}

// drawing a chat of 2000 messages took over a second
export const PAGE = 300;
export const app = { rows: PAGE, providers: [], keys: [], agents: [], teams: [], chat: [], requests: [], goals: [], rules: [], offers: [], tasks: [], projects: [], project: "main", view: null, live: null, seen: {}, asked: new Set(), pulls: {}, routes: null, open: new Set(), tray: [], diffs: new Map(), files: new Map(), mcp: [], bridge: {}, plugins: [], clis: {}, routing: new Set() };
export const names = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama", chatgpt: "ChatGPT", claudecode: "Claude Code", codex: "Codex", openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Custom", test: "Test" };

// lookups
export const agentById = (id) => app.agents.find((a) => a.id === id);
export const goalOf = (id) => app.goals.find((g) => g.agentId === id);
export const inHere = (x) => (x.project || "main") === app.project;
export const reposOf = (a) => a?.repos || [{ name: "", folder: a?.folder, git: a?.git }];
export const here = (list) => app[list].filter(inHere);
export const projectName = () => app.projects.find((p) => p.id === app.project)?.name || "";
export const raceNow = () => here("races").at(-1);
export const cloud = () => app.keys.filter((k) => k.provider !== "ollama" && (!k.app || app.clis[k.id]?.status === "ready"));
export const short = (p) => (app.home && String(p).startsWith(app.home) ? "~" + String(p).slice(app.home.length) : p);

// server
export async function api(method, url, data) {
  const res = await fetch(url, {
    method,
    headers: { "x-mun-token": token, "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}
