import { askHtml, odd } from "./asks.js";
import * as lines from "./lines.js";
import { testNote, goalNote, goalEvent } from "./goal.js";
import { agentById, app, here, short } from "./state.js";
import { absent, more, why } from "./why.js";
import { ago, aria, md, nick, esc, tint, bubble, filesOf, left } from "./text.js";
import { setting, boxBar } from "./box.js";
import { when } from "./left.js";
import { offerHtml } from "./pages/rules.js";
import { nextHtml, swapHtml } from "./free.js";
import { endCard, jobCard } from "./pages/boss.js";

// a quick command would only flash open and shut
export function liveOutput(box, p) {
  const el = box?.querySelector(`.ev-tool.running[data-n="${p.n}"]`);
  if (!el) return;
  if (!el.querySelector("pre")) el.insertAdjacentHTML("beforeend", "<pre></pre>");
  const pre = el.querySelector("pre");
  if (!("live" in el.dataset)) {
    el.dataset.live = "";
    el.addEventListener("click", () => (el.dataset.mine = ""), { once: true });
    setTimeout(() => {
      if (!el.isConnected || "mine" in el.dataset || el.open) return;
      el.dataset.auto = "";
      const { bottom } = el.getBoundingClientRect();
      const seen = bottom > 0 && bottom < innerHeight;
      el.open = true;
      pre.scrollTop = pre.scrollHeight;
      if (seen) el.scrollIntoView({ block: "nearest" });
    }, 2000);
  }
  const low = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
  pre.textContent = p.text;
  if (low) pre.scrollTop = pre.scrollHeight;
}

export const wasOpen = (el) => el.open && (!("auto" in el.dataset) || "mine" in el.dataset);

export const steps = ["thinking", "text", "tool"];
export const verb = (name) => verbs[name] || (/^mcp_/.test(name) ? "tool" : name);
const verbs = { list_files: "list", read_file: "read", search_files: "search", write_file: "write", edit_file: "edit", delete_file: "delete", move_file: "move", run_command: "run", fetch_url: "fetch", web_search: "search", use_skill: "use", make_agent: "make", start_agent: "start", tell_agent: "tell", stop_agent: "stop", read_agent: "read", wake_me: "wait", open_url: "open", view_page: "view", use_site: "browse", send_message: "message", remember: "remember", forget: "forget", show_plan: "plan" };
const copyButton = `<button class="link edit" data-act="copy-msg">Copy</button>`;
const idOf = (name) => here("agents").find((a) => a.name === name)?.id || "";
const goBack = (e) => (agentById(e.agentId)?.race || agentById(e.agentId)?.boss ? "" : ` <button class="link edit back" data-act="go-back" data-n="${e.n}">Go Back</button>`);
const results = { running: "running", waiting: "waiting on you", done: "done", failed: "failed", denied: "denied" };

export function eventHtml(e, me = agentById(app.live?.id)?.name || "") {
  if (e.type === "thinking") {
    const secs = e.end ? Math.max(1, Math.round((e.end - e.at) / 1000)) : 0;
    return `<details class="ev-think ${e.end ? "" : "live"}" data-n="${e.n}"><summary>${e.cut ? "Stopped thinking" : e.end ? `Thought for ${secs}s` : "Thinking"}</summary><div class="body md">${md(e.text)}</div></details>`;
  }
  if (e.type === "text") return `<div class="ev-text" data-n="${e.n}"><div class="body md">${md(e.text)}</div><div class="who">${ago(e.at)} ${copyButton}</div></div>`;
  if (e.type === "ask") return askHtml(e, nick(me));
  if (e.type === "rule") return offerHtml(app.offers.find((o) => o.id === e.offer));
  if (e.type === "crew") return endCard(e);
  if (e.type === "tool") {
    if (e.crew && e.status !== "failed" && e.status !== "denied") return jobCard(e);
    const r = e.try || e.early ? testNote(e) : e.status === "done" && e.note ? absent(e.output) || e.note : (e.status === "failed" && why(e.name, e.output) && `failed, ${why(e.name, e.output)}`) || results[e.status] || e.status;
    const tell = e.status === "failed" ? more(e, short) : "";
    const shows = e.change && e.status === "done" ? ` data-change="${e.change}" data-agent="${e.agentId}"` : "";
    const wait = e.status === "running" && ["computer", "run_command", "setup"].includes(e.name) && app.settings.boxes ? `<div class="box-wait">${setting(app.box) ? boxBar(app.box) : ""}</div>` : "";
    return `<details class="ev-tool ${e.status}${/^exit code [1-9]/.test(e.note) ? " bad" : ""}" data-n="${e.n}"${shows}${e.try || e.early ? " data-test" : ""}${e.why || e.rule ? " open" : ""}><summary><span class="k">${esc(verb(e.name))}</span><span class="what mono">${odd(e.label)}</span><span class="r">${esc(r)}</span></summary>${tell ? `<p class="tell">${esc(tell)}</p>` : ""}${e.output ? `<pre>${esc(e.output)}${e.rule ? `\n${esc(e.rule)}` : ""}</pre>` : ""}</details>${wait}`;
  }
  if (e.type === "msg") {
    const mine = e.dir !== "out" && e.from === "user";
    const by = e.dir === "out" ? me : e.from;
    const to = e.dir === "out" ? e.to : e.to === "everyone" ? "everyone" : me;
    const when = ` · ${ago(e.at)}${e.text && !e.marks ? ` ${copyButton}` : ""}`;
    return `<div class="ev-msg ${mine ? "mine" : e.dir === "out" ? "self" : ""}" data-n="${e.n}"${e.dir !== "out" && !mine ? ` data-of="${idOf(e.from)}"` : ""}><div class="who" role="heading" aria-level="2" ${aria(mine ? (e.debate ? "Debate" : "You") : `${nick(by)} to ${nick(to)}`)}>${mine && e.debate ? `Debate${when}` : mine ? `You${to === "everyone" ? " to everyone" : ""}${e.via ? ", through the boss" : ""}${when}${e.msg && !e.marks && !agentById(e.agentId)?.boss ? ` <button class="link edit" data-act="edit-msg" data-n="${e.n}" data-text="${esc(e.text)}">Edit</button>` : ""}${e.msg ? goBack(e) : ""}` : `<b class="${tint(by)}">${esc(nick(by))}</b> to ${esc(nick(to))}${when}${e.msg || e.dir === "out" ? goBack(e) : ""}`}</div>${e.marks ? lines.marksHtml(e.marks) : e.text ? bubble(e.text, `${e.agentId}:${e.n}`) : ""}${filesOf(e.files)}${e.test ? goalNote(e.test) : ""}</div>`;
  }
  if (e.type === "goal") return goalEvent(e);
  if (e.type === "error") {
    const wait = e.until > Date.now() ? `<div class="fix">Waiting ${left(e.until)}${e.until - Date.now() > 36e5 ? `, until ${when(e.until)}` : ""}, then it tries again.${e.fix ? ` ${esc(e.fix)}` : ""}</div>` : e.fix ? `<div class="fix md">${md(e.fix)}</div>` : "";
    return `<div class="ev-error" data-n="${e.n}"><b>${esc(e.text)}</b>${wait}${e.raw ? `<details><summary>Details</summary><pre>${esc(e.raw)}</pre></details>` : ""}${e.until > Date.now() ? "" : `<button class="btn small retry" data-act="retry">Retry</button>${e.odd ? ` <button class="btn small retry" data-report>Report a Problem</button>` : ""}${nextHtml(e.way, e.agentId)}${swapHtml(e.swap, e.agentId)}`}</div>`;
  }
  return `<div class="ev-note" data-n="${e.n}">${esc(e.text)}${e.stopped ? `<span class="go"> Send a message to go on, or <button class="link retry" data-act="retry">try again</button>.</span>` : e.cut ? `<span class="go"> Send a message to go on, or <button class="link retry" data-act="retry">resume</button>.</span>` : ""}${e.back ? ` <button class="link" data-act="undo-back" data-back="${e.back}">Undo</button>` : ""}${swapHtml(e.swap, e.agentId)}</div>`;
}

export let missed = null;

export async function catchUp(get) {
  const list = (missed = []);
  const data = await get.finally(() => missed === list && (missed = null));
  return [data, list];
}
