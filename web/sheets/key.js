import { app, names } from "../state.js";
import { $ } from "../text.js";
import { sheet } from "../draw.js";
import { openSheet } from "../sheet.js";
import { agentSheet } from "./agent.js";
import { issueForm } from "./issue.js";
import { teamSheet } from "./team.js";

// a key added from a sheet goes back to that sheet
export function backTo() {
  const form = $('form[data-form="agent"], form[data-form="team"], form[data-form="issue-go"]', sheet);
  if (!form) return null;
  if (form.dataset.form === "team") return (keyId) => teamSheet(app.team, keyId);
  const was = Object.fromEntries(new FormData(form));
  if (form.dataset.form === "issue-go") {
    const p = app.issue;
    return (keyId) => issueForm(p, keyId ? { ...was, keyId, model: "" } : was);
  }
  for (const k of ["full", "screen", "plan", "lead"]) was[k] = form.elements[k].checked;
  was.extra = $(".extra", form).open;
  was.mcp = [...form.querySelectorAll('input[name="mcp"]:checked')].map((i) => i.value);
  return (keyId) => agentSheet(null, null, keyId ? { ...was, keyId, model: "", cheap: "" } : was);
}

export function keySheet(next) {
  app.next = next || backTo();
  const list = app.providers.filter((p) => p !== "ollama" && !app.clis[p]);
  openSheet(`<h2>Add API Key</h2><p>It's saved in a private file on this computer and never shown again in full.</p>
  <form data-form="key">
    <label>Provider</label><div class="seg many" data-seg="provider">${list.map((p, i) => `<button type="button" data-v="${p}" class="${i ? "" : "on"}" aria-pressed="${!i}">${names[p]}</button>`).join("")}</div>
    <input type="hidden" name="provider" value="${list[0]}">
    <label>Name</label><input name="label" placeholder="Personal" autocomplete="off">
    <div data-for="lmstudio custom" hidden><label>Address</label><input name="url" class="mono" autocomplete="off" spellcheck="false"></div>
    <label>API key</label><input name="secret" type="password" autocomplete="off" placeholder="Paste the key">
    <div class="hint" data-for="lmstudio" hidden>Start the server in LM Studio's Developer tab first. The key is only for a server that asks for one.</div>
    <div class="hint" data-for="custom" hidden>Any service with the same chat API as OpenAI, like Groq, DeepSeek, vLLM or llama.cpp.</div>
    <div data-for="custom" hidden><label class="check"><input type="checkbox" name="free">Free to use</label>
    <div class="hint">For a server you run yourself. Leave it off for a paid one, and mun counts a high guess toward budgets because it doesn't know the prices.</div></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Key</button></div>
  </form>`);
}

export function accountSheet() {
  openSheet(`<h2>Add Account</h2><p>Sign in to a second Claude Code or Codex account and give it to the agents you want.</p>
  <form data-form="account">
    <label>App</label><div class="seg" data-seg="provider"><button type="button" data-v="claudecode" class="on" aria-pressed="true">${names.claudecode}</button><button type="button" data-v="codex" aria-pressed="false">${names.codex}</button></div>
    <input type="hidden" name="provider" value="claudecode">
    <label>Name</label><input name="name" placeholder="Work" autocomplete="off" required>
    <label>Folder</label><div class="pick"><input name="dir" class="mono" autocomplete="off" spellcheck="false" placeholder="~/.claude-work">${window.mun ? `<button type="button" class="btn" data-act="pick-folder" data-into="dir">Choose…</button>` : ""}</div>
    <div class="hint">This account's sign-in is kept there. If you already use a second account, pick its folder. mun doesn't read or copy the sign-in.</div>
    <div class="hint">An agent stays on the account you pick. mun never moves it to another one when a limit runs out.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Account</button></div>
  </form>`);
}

export function accountFields(kind) {
  $('form[data-form="account"]', sheet).elements.dir.placeholder = kind === "codex" ? "~/.codex-work" : "~/.claude-work";
}

export function appSheet() {
  const w = app.wall;
  const can = w.on && w.status === "ready" && w.system !== "win32";
  const why = w.system === "win32" ? "mun can't put a wall around it on Windows yet." : "mun's wall is off or didn't start, see Settings.";
  openSheet(`<h2>Add an Agent App</h2><p>Any agent that speaks ACP and is already set up on this computer, like Gemini CLI or Qwen Code. Its docs say which command starts it.</p>
  <form data-form="app">
    <label>Name</label><input name="name" placeholder="Gemini CLI" autocomplete="off" required>
    <label>Command</label><input name="command" class="mono" placeholder="gemini --acp" autocomplete="off" spellcheck="false" required>
    <label class="check"><input type="checkbox" name="paid">I use it with a plan</label>
    <div class="hint">Leave it off if you pay by use. mun doesn't know its prices, so a budget goes by a high guess.</div>
    ${can ? `<label class="check"><input type="checkbox" name="wall" checked>Keep it inside mun's wall</label>
    <div data-walled><label>Settings folder</label><input name="homes" class="mono" placeholder="~/.gemini" autocomplete="off" spellcheck="false">
    <div class="hint">Where it keeps its sign-in. mun checks the usual places, so fill this in only if it doesn't start or says you aren't signed in.</div>
    <div class="hint">mun can't switch off this agent's own tools, so it says no when the agent asks to use them. If it uses one without asking, the wall keeps it out of your home folder, and mun stops it.</div>
    <div class="hint">The wall doesn't cover the internet, reading files outside your home folder, or the agent's settings folder. Only add an agent you trust.</div></div>` : ""}
    <div class="hint danger" data-loose ${can ? "hidden" : ""}>mun can't switch off this agent's own tools. It says no when the agent asks to use them, and stops the agent if it sees one used without asking, but that can be too late. ${can ? "" : `${why} `}Only add an agent you trust.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add</button></div>
  </form>`);
}

export function keyFields(kind) {
  const form = $('form[data-form="key"]', sheet);
  for (const el of form.querySelectorAll("[data-for]")) el.hidden = !el.dataset.for.split(" ").includes(kind);
  form.elements.url.placeholder = kind === "custom" ? "https://api.example.com/v1" : "http://localhost:1234";
  form.elements.label.placeholder = { openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Groq" }[kind] || "Personal";
  form.elements.secret.placeholder = ["lmstudio", "custom"].includes(kind) ? "Optional" : "Paste the key";
}
