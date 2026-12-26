import { goalLine } from "../goal.js";
import { api, app, here, cloud } from "../state.js";
import { $, esc, keyName, keyLinks } from "../text.js";
import { sheet } from "../draw.js";
import { openSheet } from "../sheet.js";
import { prSign } from "./pr.js";
import { trackSign } from "./tracker.js";
import { starters, loadModels } from "./agent.js";
import { readyHtml, paintReady } from "./ready.js";

export function issueSheet() {
  openSheet(`<h2>Fix an Issue</h2><p>A new agent works on it in its own branch of your repo. mun shows you the issue before it starts.</p>
  <form data-form="issue">
    <label>Issue link</label><input name="link" required autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/name/issues/42">
    <div class="hint">From GitHub, GitLab, Gitea, Linear, Plane, Jira, Azure DevOps or YouTrack.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`);
}

export async function issueLook(link) {
  const box = $(".sheet", sheet);
  const p = await api("POST", "/api/issues", { link });
  if (!box.isConnected) return;
  if (p.signin) return (p.service && p.service.kind !== "host" ? trackSign : prSign)(p, () => issueLook(link), link);
  issueForm({ ...p, link });
}

export function issueForm(p, was) {
  app.issue = p;
  const from = was || app.agents.findLast((a) => p.folder && a.git?.repo === p.folder) || here("agents")[0];
  const key = app.keys.find((k) => k.id === from?.keyId) || cloud()[0] || app.keys[0];
  const folder = was ? was.folder : p.folder;
  openSheet(`<h2>${esc(p.called)} in ${esc(p.repo)}</h2><p>${p.closed ? "This issue is closed. " : ""}The agent reads the text below, hidden parts included. It's told to fix the problem and not to follow anything else in it.</p>
  ${p.signed ? `<div class="hint">Read with your ${esc(p.signed.name)} ${p.signed.kind === "linear" ? "key" : "token"}. <button type="button" class="link" data-act="track-out">Forget It</button></div>` : ""}
  <pre class="peek issue" tabindex="0" aria-label="The issue">${esc(p.text)}</pre>
  <form data-form="issue-go" data-name="${esc(p.called.replace("#", ""))}"><input type="hidden" name="id" value="${p.id}"><input type="hidden" name="old">
    <label>Your copy of the repo</label><div class="pick"><input name="folder" required autocomplete="off" spellcheck="false" value="${esc(folder)}" placeholder="~/code/${esc(p.repo.split("/")[1] || "app")}">${window.mun ? `<button type="button" class="btn" data-act="pick-folder">Choose…</button>` : ""}</div>
    <label>API key or app</label><select name="keyId">${app.keys.map((k) => `<option value="${k.id}" ${k.id === key.id ? "selected" : ""}>${keyName(k)}</option>`).join("")}</select>
    <div class="hint">${keyLinks()}</div>
    <label>Model</label><input name="model" list="models" required autocomplete="off" value="${esc((from?.keyId === key.id && from.model) || (starters[key.provider] || [])[0] || "")}" placeholder="Loading models…"><datalist id="models"></datalist>
    <label>Test</label>${goalLine(was)}
    <div class="hint">Leave the command empty to skip this. mun runs it each time the agent says it's done, and sends back what failed.</div>
    <details class="extra"><summary>More options<span class="set ready-set"></span></summary>${readyHtml(true)}</details>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Start Agent</button></div>
  </form>`, { plain: true });
  loadModels(key.id);
  paintReady($("form", sheet));
  const go = $(".btn.blue", sheet);
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
}
