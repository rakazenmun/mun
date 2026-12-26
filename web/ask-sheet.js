import { wallNotes } from "./asks.js";
import { esc, ruleText } from "./text.js";

const names = { web: "Website", command: "Command", path: "Path", open: "Sites", helper: "Covers", mcp: "Tool", text: "Tool" };
const mono = (text) => `<dd class="mono">${esc(text)}</dd>`;

export const whyField = (label) => `<label for="ask-why">${label}</label><input id="ask-why" maxlength="500" autocomplete="off" placeholder="Optional">`;

function warnings(r) {
  return wallNotes(r).map((t) => `<div class="${r.walled && !r.again ? "muted" : "warn"}">${esc(t)}</div>`).join("") + [
    r.test && r.detail && esc(r.detail),
    r.kind === "text" && "Local models can copy a tool call from a page or file they read. Check that you expected this one.",
    r.git && "Git can run code from these files the next time you use it in this folder.",
  ].filter(Boolean).map((t) => `<div class="warn">${t}</div>`).join("") + [
    r.test && `${r.race ? "" : "mun asks before each try. "}Allow Always also lets ${esc(r.agent)} run this command itself without asking.`,
    r.kind === "helper" && `The helper uses the same API key and model, so it spends from the same account. Allow Always lets ${esc(r.agent)} make more without asking.`,
    r.kind === "path" && !r.rule && `Allow always covers this path and everything inside it, for ${esc(r.agent)} only.`,
  ].filter(Boolean).map((t) => `<div class="muted">${t}</div>`).join("");
}

export function factsHtml(r, change) {
  const link = change ? ` <button class="link" data-act="ask-change">Change</button>` : "";
  return `<dl><dt>${names[r.kind] || "What"}</dt><dd class="mono">${esc(r.target)}${link}</dd>${r.kind === "web" && r.detail ? `<dt>URL</dt>${mono(r.detail)}` : ""}${["mcp", "text"].includes(r.kind) ? `<dt>Input</dt>${mono(r.detail)}` : ""}${r.kind === "open" ? `<dt>Links</dt><dd class="mono">${r.detail.split("\n").map(esc).join("<br>")}</dd>` : ""}${r.test || r.act === "setup" ? "" : `<dt>Reason</dt><dd>${esc(r.reason || "No reason given")}</dd>`}${r.rule ? `<dt>Your rule</dt><dd>Ask first: ${ruleText(r.rule)}</dd>` : ""}${r.command ? `<dt>Command</dt>${mono(r.command)}` : ""}<dt>Agent</dt><dd>${esc(r.agent)}${r.race ? ", in the race" : ""}</dd></dl>
  ${warnings(r)}`;
}

export function editAsk(el) {
  const spot = el.parentElement;
  const doc = el.ownerDocument;
  el.remove();
  const box = doc.createElement("textarea");
  box.id = "ask-edit";
  box.className = "mono";
  box.spellcheck = false;
  box.defaultValue = spot.textContent.replace(/ $/, "");
  box.rows = Math.min(12, Math.max(2, box.defaultValue.split("\n").length));
  box.setAttribute("aria-label", "Command");
  const note = doc.createElement("div");
  note.className = "muted";
  note.textContent = "Your version runs instead. Allow Always counts for your version only.";
  spot.replaceChildren(box, note);
  box.focus();
}
