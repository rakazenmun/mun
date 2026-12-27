import { agentById, api, app } from "../state.js";
import { esc, nick, found } from "../text.js";
import { up } from "../places.js";
import { verb } from "../events.js";

export function logPage(id) {
  const a = agentById(id);
  if (!a) return `<div class="page"><div class="empty"><h2>That agent is gone</h2></div></div>`;
  return `<div class="page">
    <div class="head"><div>${up(`agent/${a.id}`, a.name)}<h1>${esc(a.name)} Log</h1><div class="sub mono" id="log-file">Everything ${esc(a.name)} did</div></div>
    <div class="tools"><input class="search" type="search" data-search="log" placeholder="Search" aria-label="Search"></div></div>
    <div class="log" id="log"><div class="muted">Loading…</div></div>
  </div>`;
}

const asks = { path: "path", web: "site", command: "command", open: "open links" };

export function logHtml(e) {
  const t = new Date(e.at);
  const when = `${t.toLocaleDateString()} ${t.toLocaleTimeString()}`;
  let kind = e.kind;
  let what = e.text || "";
  let r = "";
  if (e.kind === "tool") [kind, what, r] = [verb(e.tool), e.target, e.status];
  if (e.kind === "ask") [kind, what, r] = [`asked: ${asks[e.what] || e.what}`, e.target, e.answer];
  if (e.kind === "msg") kind = e.dir === "out" ? `to ${nick(e.to)}` : `from ${nick(e.from)}`;
  if (e.kind === "skip") kind = "stayed quiet";
  if (e.kind === "join") kind = "stepped in";
  if (e.kind === "file") kind = "attachment";
  const row = `<span class="when">${esc(when)}</span><span class="kind">${esc(kind)}</span><span class="what ${e.kind === "tool" || e.kind === "ask" ? "mono" : ""}">${esc(what)}</span><span class="r">${esc(r)}</span>`;
  const more = [e.was && `You changed it from: ${e.was}`, e.reason && `Reason: ${e.reason}`, e.why && `Denied because: ${e.why}`].filter(Boolean).join("\n") || e.output;
  return more ? `<details class="logrow k-${e.kind} ${esc(e.status || "")}"><summary>${row}</summary><pre>${esc(more)}</pre></details>` : `<div class="logrow k-${e.kind}">${row}</div>`;
}

export async function loadLog(id) {
  const data = await api("GET", `/api/agents/${id}/log`);
  if (app.view !== `agent/${id}/log`) return;
  document.getElementById("log-file").textContent = data.file;
  app.logs = data.log;
  showLog();
}

export function showLog() {
  const q = app.find;
  const list = app.logs.filter((e) => found(e, q));
  document.getElementById("log").innerHTML = list.length ? list.map(logHtml).reverse().join("") : `<div class="muted">${q ? "Nothing matches." : "Nothing yet."}</div>`;
}
