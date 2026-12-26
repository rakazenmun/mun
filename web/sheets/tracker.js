import { app } from "../state.js";
import { esc } from "../text.js";
import { openSheet } from "../sheet.js";

const out = (url, text) => `<a class="link" href="${url}" target="_blank" rel="noreferrer">${text}</a>`;
const kept = "It's saved only on this computer, and agents never see it.";
const secret = (label, more) => `<label>${label}</label><input name="token" type="password" autocomplete="off" ${more}>`;

const forms = {
  linear: () => `${secret("API key", `required placeholder="lin_api_…"`)}
    <div class="hint">Make one in ${out("https://linear.app/settings/account/security", "Linear's settings")}. It only needs to read. ${kept}</div>`,
  cloud: () => `<label>Email</label><input name="email" type="email" required autocomplete="off" spellcheck="false" placeholder="you@example.com">
    ${secret("API token", "required")}
    <div class="hint">Make one in ${out("https://id.atlassian.com/manage-profile/security/api-tokens", "your Atlassian account")}. If it asks for scopes, pick read:jira-work. ${kept}</div>`,
  server: (s) => `<label>Address</label><input name="address" class="mono" required autocomplete="off" spellcheck="false" placeholder="https://jira.example.com">
    <div class="hint">Type the address you open Jira at. Your token goes there and nowhere else.</div>
    ${s.open ? `<div class="warn">The link starts with http, so people on the same network could read your token.</div>` : ""}
    ${secret("Token", "")}
    <div class="hint">In Jira, open your profile, then Personal Access Tokens. Leave it empty if anyone can read this Jira. ${kept}</div>`,
};

export function trackSign({ service, why }, next, link) {
  app.next = next;
  openSheet(`<h2>Sign In to ${esc(service.name)}</h2><p>${esc(why)}</p>
  <form data-form="tracker"><input type="hidden" name="link" value="${esc(link)}">
    ${forms[service.kind === "jira" ? (service.cloud ? "cloud" : "server") : service.kind](service)}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`, { plain: true });
}
