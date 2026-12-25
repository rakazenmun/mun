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

export function keySheet() {
  app.next = backTo();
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

export function keyFields(kind) {
  const form = $('form[data-form="key"]', sheet);
  for (const el of form.querySelectorAll("[data-for]")) el.hidden = !el.dataset.for.split(" ").includes(kind);
  form.elements.url.placeholder = kind === "custom" ? "https://api.example.com/v1" : "http://localhost:1234";
  form.elements.label.placeholder = { openrouter: "OpenRouter", lmstudio: "LM Studio", custom: "Groq" }[kind] || "Personal";
  form.elements.secret.placeholder = ["lmstudio", "custom"].includes(kind) ? "Optional" : "Paste the key";
}
