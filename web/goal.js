import { esc, odd, sign } from "./asks.js";

const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const icon = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.2 8.2A6.6 6.6 0 1 0 16.6 10"/><path d="M7.2 9.8l2.2 2.2 7-7.2"/></svg>`;

export const testOn = (g) => ["line", "running", "wait"].includes(g?.state);
export const checkOn = (g) => g?.state === "check";

// form
export const goalButton = `<button type="button" class="clip until-open" data-act="until" title="Work until a test passes" aria-label="Work until a test passes" aria-expanded="false" aria-controls="until">${icon}</button>`;

export const goalLine = ({ command = "", tries = 5, repo, repos = [] } = {}, need) => `<div class="until-line"><span>Work until</span><input name="command" class="mono" aria-label="Test command" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1000" placeholder="npm test" value="${esc(command)}" ${need ? "required" : ""}>${repos.length ? `<span>in</span><select name="repo" aria-label="Folder for the test">${repos.map((n) => `<option ${n === repo ? "selected" : ""}>${n}</option>`).join("")}</select>` : ""}<span>passes, up to</span><input name="tries" type="number" aria-label="Tries" min="1" max="30" value="${esc(tries)}" ${need ? "required" : ""}><span>tries</span></div>`;

// feed
const how = { running: "running", waiting: "waiting on you", stopped: "stopped" };
export const testNote = (e) => `${e.note || how[e.status] || e.status} · ${e.mid ? "after a change" : e.early ? "at the start" : e.name === "check" ? `round ${e.try} of ${e.most}` : `try ${e.try} of ${e.most}`}`;

function filesHtml(files = [], packs = []) {
  const [old, fresh, bent, more] = [files, packs].flatMap((l) => [l.filter((f) => f.how !== "add"), l.filter((f) => f.how === "add")]);
  const rows = (l) => l.slice(0, 5).map((f) => `<div class="cf ${f.how}">${sign(f.how)}<span class="mono">${odd(f.path)}</span></div>`).join("") + (l.length > 5 ? `<div class="muted">and ${l.length - 5} more</div>` : "");
  return `${old.length ? `<div class="warn">It changed ${many(old.length, "test file")}. Check ${old.length === 1 ? "it" : "them"} before you trust this.</div>${rows(old)}` : ""}${bent.length ? `<div class="warn">It changed ${many(bent.length, "installed package")}. Install ${bent.length === 1 ? "it" : "them"} again before you trust this.</div>${rows(bent)}` : ""}${fresh.length ? `<div class="muted">It added ${many(fresh.length, "test file")}.</div>${rows(fresh)}` : ""}${more.length ? `<div class="muted">It added ${many(more.length, "package")}.</div>${rows(more)}` : ""}`;
}

function problemsHtml(list = []) {
  return list.map((p) => `<div class="goal-problem"><div class="mono">${odd(p.file)}:${p.at} <span class="muted">${odd(p.line)}</span></div><div>${esc(p.why)}</div>${p.say ? `<div class="muted">${p.ok ? "Fixed" : "Not changed"}: ${esc(p.say)}</div>` : ""}</div>`).join("");
}

export function goalEvent(e) {
  return `<div class="ev-goal ${e.passed ? "pass" : "fail"}" data-n="${e.n}"><b>${esc(e.text)}</b>${e.files?.length || e.packs?.length ? `<div class="goal-files">${filesHtml(e.files, e.packs)}</div>` : ""}${problemsHtml(e.problems)}<div class="ctl">${e.files?.length || e.problems ? `<a class="btn small" href="#/agent/${e.agentId}/changes">See Changes</a>` : ""}${e.passed ? "" : `<button class="btn small again" data-act="goal-again" data-id="${e.agentId}">Keep Going</button>`}</div></div>`;
}

// side panel
export function goalBox(g, span) {
  const time = g.state === "running" ? ` <span data-since="${g.since}">${span(Date.now() - g.since)}</span>` : "";
  const at = g.command ? `Try ${Math.min(g.try + 1, g.most)} of ${g.most}` : `Round ${g.round + 1} of ${g.rounds}`;
  const line = {
    work: `${at} · Working on it`,
    wait: `${at} · Waiting for another agent`,
    ask: `${at} · Waiting for your OK`,
    line: `${at} · Getting ready`,
    running: `${at} · Running${time}`,
    hold: `On hold · ${esc(g.why)}`,
    pass: [g.command && `Passed on try ${g.try} of ${g.most}`, g.round && "No problems found"].filter(Boolean).join(" · "),
    check: `Round ${g.round + 1} of ${g.rounds} · Reading the change <span data-since="${g.since}">${span(Date.now() - g.since)}</span>`,
    stop: g.ok ? esc(g.why) : `Hasn't passed · ${esc(g.why)}`,
  }[g.state];
  const by = g.checker && (g.state === "check" || g.round) ? `<div class="mono goal-cmd" title="${esc(g.checker)}">${esc(g.checker)}</div>` : "";
  return `${g.command ? `<div class="mono goal-cmd" title="${esc(g.command)}">${esc(g.command)}</div>${g.repo ? `<div class="muted">in ${g.repo}</div>` : ""}` : ""}${by}<div class="goal-state ${g.state}">${line}</div>${["hold", "stop"].includes(g.state) ? `<button class="btn small" data-act="goal-again" data-id="${g.agentId}">Keep Going</button>` : ""}`;
}

export const goalNote = (command) => `<div class="goal-note">Until <span class="mono">${esc(command)}</span> passes</div>`;
