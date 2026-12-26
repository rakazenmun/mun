import { app } from "../state.js";
import { esc } from "../text.js";
import { openSheet } from "../sheet.js";

const pages = { gitlab: "/-/user_settings/personal_access_tokens", gitea: "/user/settings/applications" };
const kept = (where) => `It's saved only on this computer, goes only to ${where}, and agents never see it.`;

export function hostSign({ repo, why, service: s }, next) {
  app.next = next;
  openSheet(s.url ? known(repo, why, s) : fresh(why, s), { plain: true });
}

const known = (repo, why, s) => `<h2>Sign In to ${esc(s.name)}</h2><p>${esc(why || `mun needs a token to work with ${repo}.`)}</p>
  <form data-form="host"><input type="hidden" name="url" value="${esc(s.url)}">
    <label>${esc(s.name)} token</label><input name="token" type="password" required autocomplete="off">
    <div class="hint">Make one in <a class="link" href="${esc(s.url + pages[s.runs])}" target="_blank" rel="noreferrer">your ${esc(s.name)} settings</a>. ${esc(s.scopes)} ${kept(esc(new URL(s.url).host))}</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`;

const fresh = (why, s) => `<h2>Add a Git Server</h2><p>${esc(why || `This repo is on ${s.host}, and mun doesn't know that server yet.`)} If it's yours or your team's, type its address here. mun hasn't sent it anything.</p>
  <form data-form="host">
    <label>Address</label><input name="url" required autocomplete="off" spellcheck="false" placeholder="https://git.example.com">
    <div class="hint">The one you open in your browser. With http:// instead of https://, others on the network can read the token.</div>
    <label>It runs</label><select name="kind"><option value="gitlab" ${s.runs === "gitlab" ? "selected" : ""}>GitLab</option><option value="gitea" ${s.runs === "gitea" ? "selected" : ""}>Gitea</option><option value="forgejo">Forgejo</option></select>
    <label>Token</label><input name="token" type="password" required autocomplete="off">
    <div class="hint">For GitLab, give it the api scope. For Gitea or Forgejo, give it read and write for repository, and read for issue, organization and user. ${kept("that address")}</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Server</button></div>
  </form>`;
