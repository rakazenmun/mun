import { agentById, app } from "../state.js";
import { esc, aria, ago } from "../text.js";
import { openSheet } from "../sheet.js";

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function clock(time) {
  const [h, m] = time.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function when(s) {
  if (s.repeat === "once") return new Date(s.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (s.repeat === "hour") return `Every hour at :${s.time.split(":")[1]}`;
  if (s.repeat === "day") return `Every day at ${clock(s.time)}`;
  if (s.repeat === "weekday") return `Weekdays at ${clock(s.time)}`;
  return `${dayNames[s.day]}s at ${clock(s.time)}`;
}

export function schedulesHtml(list) {
  if (!list.length) return `<div class="muted">Nothing scheduled. Add a message the agent gets on a timer, like a daily check.</div>`;
  return list.map((s) => `<div class="rule"><div><div class="kind">${esc(when(s))}</div><div class="what">${esc(s.text)}</div></div><button class="link" data-act="drop-schedule" data-id="${s.id}" ${aria(`Remove ${s.text}`)}>Remove</button></div>`).join("");
}

export function scheduleSheet() {
  openSheet(`<h2>Schedule a Message</h2><p>${esc(agentById(app.live.id).name)} gets this message on a timer and starts work. mun has to be open at that time. A run it missed happens when mun opens.</p>
  <form data-form="schedule">
    <label>Message</label><textarea name="text" rows="3" placeholder="Check the build and tell me if anything broke" required></textarea>
    <label>Repeat</label><select name="repeat"><option value="day">Every day</option><option value="weekday">Every weekday</option><option value="week">Every week</option><option value="hour">Every hour</option><option value="once">Once</option></select>
    <div class="sch sch-time"><label>Time</label><input name="time" type="time" value="09:00"></div>
    <div class="sch sch-day" hidden><label>Day</label><select name="day">${dayNames.map((d, i) => `<option value="${i}" ${i === 1 ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    <div class="sch sch-at" hidden><label>Date and time</label><input name="at" type="datetime-local"></div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Schedule</button></div>
  </form>`);
}

// triggers
export function triggersHtml(list) {
  if (!list.length) return `<div class="muted">Nothing set. A push or a new issue on GitHub, GitLab or Gitea, or a webhook from any app, can start this agent.</div>`;
  return list.map((t) => {
    if (t.source === "web") {
      const url = `${location.origin}/hook/${t.id}`;
      const example = `curl -X POST ${url} -H "x-mun-secret: ${t.secret}" -H "content-type: application/json" -d '{"note":"hello"}'`;
      return `<div class="rule"><div><div class="kind">Webhook from any app</div><div class="what">${esc(t.text)}</div><div class="kind">URL <button class="link" data-act="copy" data-text="${esc(url)}" aria-label="Copy URL">Copy</button></div><div class="mono val">${esc(url)}</div><div class="kind">Secret <button class="link" data-act="copy" data-text="${esc(t.secret)}" aria-label="Copy secret">Copy</button> · <button class="link" data-act="copy" data-text="${esc(example)}">Copy example</button></div><div class="mono val">${esc(t.secret)}</div><div class="kind">${t.last ? `Last started ${ago(t.last)}` : "Not called yet"}</div></div><button class="link" data-act="drop-trigger" data-id="${t.id}" ${aria(`Remove ${t.text}`)}>Remove</button></div>`;
    }
    const what = t.on.length === 2 ? "Pushes and new issues" : t.on[0] === "push" ? "Pushes" : "New issues";
    const how = t.how === "hook"
      ? `<div class="kind">Webhook URL</div><div class="mono val">${esc(location.origin)}/hook/${t.id}</div><div class="kind">Secret <button class="link" data-act="copy" data-text="${esc(t.secret)}" aria-label="Copy secret">Copy</button></div><div class="mono val">${esc(t.secret)}</div>`
      : `<div class="kind ${t.error ? "danger" : ""}">${t.error ? esc(t.error) : `Checks every minute${t.last ? ` · last started ${ago(t.last)}` : ""}`}</div>`;
    return `<div class="rule"><div><div class="kind">${what} on ${esc(t.repo)}${t.site ? ` in ${esc(t.site)}` : ""}${t.branch ? ` (${esc(t.branch)})` : ""}</div><div class="what">${esc(t.text)}</div>${how}</div><button class="link" data-act="drop-trigger" data-id="${t.id}" ${aria(`Remove ${t.text}`)}>Remove</button></div>`;
  }).join("");
}

export function triggerSheet() {
  openSheet(`<h2>Start From a Repo</h2><p>${esc(agentById(app.live.id).name)} gets this message, with the commits or the issue added, and starts work.</p>
  <form data-form="trigger">
    <label>Repo</label><input name="repo" placeholder="owner/name" required autocomplete="off" spellcheck="false"><div class="hint">owner/name is on GitHub. For GitLab, Gitea or Forgejo, paste the repo's address.</div>
    <label>When</label><div class="checks"><label class="check"><input type="checkbox" name="on" value="push" checked> Someone pushes</label><label class="check"><input type="checkbox" name="on" value="issue"> Someone opens an issue</label></div>
    <label>Branch</label><input name="branch" placeholder="The main branch" autocomplete="off" spellcheck="false">
    <label>Message</label><textarea name="text" rows="3" placeholder="Pull the new commits, run the tests and tell me if anything broke" required></textarea>
    <label>How mun hears about it</label><select name="how"><option value="poll">Check it every minute</option><option value="hook">Webhook (needs a tunnel to this computer)</option></select>
    <div class="trg trg-poll"><label>Token</label><input name="token" type="password" placeholder="Only for private repos" autocomplete="off"><div class="muted small">Saved only on this computer. A token with read access to the repo is enough, and it raises GitHub's limit too. For a server you already signed in to, leave it empty.</div></div>
    <div class="trg trg-hook muted small" hidden>mun gives you a URL and a secret. Point a tunnel like ngrok or Cloudflare Tunnel at mun, then add a webhook in the repo's settings with the tunnel's address plus /hook/…, content type application/json, and the secret.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Trigger</button></div>
  </form>`);
}

export function hookSheet() {
  openSheet(`<h2>Start From Any App</h2><p>mun gives ${esc(agentById(app.live.id).name)} a URL and a secret. When an app sends a POST to the URL, ${esc(agentById(app.live.id).name)} gets this message with what the app sent added, and starts work.</p>
  <form data-form="hook">
    <label>Message</label><textarea name="text" rows="3" placeholder="A new order came in. Check it and add it to orders.csv" required></textarea>
    <div class="hint">The app sends the secret in an x-mun-secret header, as a Bearer token, or as ?key= at the end of the URL. Apps on this computer can use the URL as it is. Apps on the internet need a tunnel like ngrok or Cloudflare Tunnel pointed at mun.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Add Webhook</button></div>
  </form>`);
}
