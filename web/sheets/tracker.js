import { app } from "../state.js";
import { $, esc } from "../text.js";
import { openSheet } from "../sheet.js";

const out = (url, text) => `<a class="link" href="${url}" target="_blank" rel="noreferrer">${text}</a>`;
const kept = "It's saved only on this computer, and agents never see it.";
const secret = (label, more) => `<label>${label}</label><input name="token" type="password" autocomplete="off" ${more}>`;

const how = {
  jira: "In Jira, open your profile, then Personal Access Tokens. Leave it empty if anyone can read this Jira.",
  plane: "In Plane, open Profile Settings, then Personal Access Tokens.",
  youtrack: "In YouTrack, open your profile, then Account Security. Pick the YouTrack scope. Leave it empty if anyone can read this YouTrack.",
};

const cloud = {
  linear: () => `${secret("API key", `required placeholder="lin_api_…"`)}
    <div class="hint">Make one in ${out("https://linear.app/settings/account/security", "Linear's settings")}. It only needs to read. ${kept}</div>`,
  jira: () => `<label>Email</label><input name="email" type="email" required autocomplete="off" spellcheck="false" placeholder="you@example.com">
    ${secret("API token", "required")}
    <div class="hint">Make one in ${out("https://id.atlassian.com/manage-profile/security/api-tokens", "your Atlassian account")}. If it asks for scopes, pick read:jira-work. ${kept}</div>`,
  plane: () => `${secret("Token", `required placeholder="plane_api_…"`)}<div class="hint">${how.plane} ${kept}</div>`,
  youtrack: () => `${secret("Token", "required")}<div class="hint">In YouTrack, open your profile, then Account Security. Pick the YouTrack scope. ${kept}</div>`,
  azure: () => `${secret("Token", "required")}<div class="hint">In Azure DevOps, open User settings, then Personal access tokens. Pick your organization, not all of them, because Microsoft turns those tokens off on January 27, 2027. It only needs to read work items. ${kept}</div>`,
};

const own = ({ kind, name, open, either }) => `${either ? `<label>App</label><select name="app"><option value="jira">Jira</option><option value="plane">Plane</option></select>` : ""}
    <label>Address</label><input name="address" class="mono" required autocomplete="off" spellcheck="false" placeholder="https://${kind}.example.com">
    <div class="hint">Type the address you open <span data-own="name">${name}</span> at. Your token goes there and nowhere else.</div>
    ${open ? `<div class="warn">The link starts with http, so people on the same network could read your token.</div>` : ""}
    ${secret("Token", "")}
    <div class="hint"><span data-own="how">${how[kind]}</span> ${kept}</div>`;

export function ownHint({ value, form, selectedOptions: [{ text }] }) {
  $('[data-own="name"]', form).textContent = text;
  $('[data-own="how"]', form).textContent = how[value];
  form.elements.address.placeholder = `https://${value}.example.com`;
}

export function trackSign({ service, why }, next, link) {
  app.next = next;
  openSheet(`<h2>Sign In${service.either ? "" : ` to ${esc(service.name)}`}</h2><p>${esc(why)}</p>
  <form data-form="tracker"><input type="hidden" name="link" value="${esc(link)}">
    ${service.cloud === false ? own(service) : cloud[service.kind](service)}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`, { plain: true });
}
