import { odd, sign } from "../asks.js";
import { api, app, agentById, reposOf } from "../state.js";
import { aria, many, esc, $ } from "../text.js";
import { sheet } from "../draw.js";
import { openSheet } from "../sheet.js";
import { asOne } from "./merge.js";
import { better, byHtml, oneOrMany, stepsHtml, whyHtml } from "./words.js";
import { hostSign } from "./host.js";
import { setupHtml } from "./ready.js";

const hub = { kind: "github", name: "GitHub", pull: "pull request", mark: "#" };
export const siteOf = (p) => p?.site || hub;
const big = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const called = (p, number) => `${siteOf(p).pull} ${siteOf(p).mark}${number}`;

function prLabel(g) {
  const { now } = g;
  const what = big(siteOf(g).pull);
  if (!now || ["merged", "closed"].includes(now.state)) return `Open ${what}`;
  return now.behind || now.ahead === 0 ? "" : `Add to ${what}`;
}

const prStates = { open: ["Open", "working"], draft: ["Draft", ""], merged: ["Merged", "paused"], closed: ["Closed", ""] };
const checksIn = (now, kind) => now.checks.filter((c) => c.kind === kind);
const toFix = (now) => [...checksIn(now, "bad"), ...now.talk];

function checksLine(now) {
  const all = now.checks.filter((c) => c.kind !== "skip").length;
  const [bad, run, off] = ["bad", "run", "off"].map((k) => checksIn(now, k).length);
  if (!all) return now.blind ? "" : dotted("", "No checks yet");
  if (bad) return dotted("error", `${bad} of ${many(all, "check")} failed${run ? `, ${run} still running` : ""}`);
  if (run) return dotted("waiting", `${all - run} of ${many(all, "check")} done`);
  if (off) return dotted("", `${off} of ${many(all, "check")} cancelled`);
  return dotted("working", all === 1 ? "The check passed" : `All ${all} checks passed`);
}

const dotted = (kind, text) => `<div class="pr-line"><span class="dot ${kind}"></span>${text}</div>`;
const listed = (names) => esc(new Intl.ListFormat("en").format(names));
const first = (names) => listed(names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);

function nowHtml(g) {
  const { pr, now, branch } = g;
  const { kind: where, name } = siteOf(g);
  const [word, kind] = prStates[now.state] || [];
  const live = ["open", "draft"].includes(now.state);
  const left = toFix(now).filter((x) => !x.given).length;
  const said = now.talk.filter((t) => !t.given).length;
  return `<div class="pr-now"><div class="pr-top"><a class="link" href="${esc(pr.url)}" target="_blank" rel="noreferrer">${called(g, pr.number).replace(/^./, (c) => c.toUpperCase())}</a> <span class="muted">in ${esc(pr.repo)}</span>${word ? `<span class="pill ${kind}">${word}</span>` : ""}</div>
  ${live ? `${checksLine(now)}
  ${now.no.length ? dotted("error", `${listed(now.no)} asked for changes`) : now.yes.length ? dotted("working", `${listed(now.yes)} approved it`) : ""}
  ${now.talk.length ? dotted(said ? "waiting" : "", said ? many(said, "new comment") : `${many(now.talk.length, "comment")}, none new`) : ""}
  ${now.clash ? dotted("error", `It conflicts with ${esc(now.base)}`) : ""}
  ${now.behind ? `<div>${esc(name)} has commits on <span class="mono">${esc(branch)}</span> that aren't here.</div>` : ""}
  ${now.ahead && !g.left.length ? `<div class="muted">${many(now.ahead, "new commit")} here, not on ${esc(name)} yet.</div>` : ""}
  ${now.blind ? `<div class="muted">This token can't read every check.${where !== "github" ? "" : ` Set Actions and Commit statuses to read in <a class="link" href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noreferrer">GitHub's settings</a>.`}</div>` : ""}` : ""}
  ${now.error ? `<div class="red">${esc(now.error)}</div>` : now.signin ? `<div class="muted">Sign in to ${esc(name)} to see its checks and comments.</div>` : ""}
  <div class="git-do">${now.signin ? `<button class="btn small" data-act="pr-signin">Sign In</button>` : ""}${live && now.behind ? `<button class="btn small" data-act="pr-coming">Get Commits</button>` : ""}${live && toFix(now).length ? `<button class="btn small ${left ? "blue" : ""}" data-act="pr-fix">Fix Problems</button>` : ""}${live && now.clash && !g.fix ? `<button class="btn small" data-act="mg-fix" data-how="pr">Fix Conflicts</button>` : ""}<button class="btn small" data-act="pr-check">Check Again</button></div></div>`;
}

const fixWords = (m) => (m.status !== "open" ? "Fixing Conflicts…" : m.left ? "Check the Conflicts" : "See the Fix");
export const spotOf = (el) => el.closest("[data-repo]")?.dataset.repo || "";
export const loadGit = (id) => Promise.all(reposOf(agentById(id)).filter((r) => r.git).map((r) => loadOne(id, r)));

export const gitButtons = (g, look = "btn small") => `${g.fix ? `<a class="${look} blue" href="#/merge/${g.fix.id}">${fixWords(g.fix)}</a>` : g.clash?.length ? `<button class="${look} blue" data-act="mg-fix" data-how="merge">Fix Conflicts</button>` : g.landed ? "" : `<button class="${look}" data-act="merge">Merge into ${esc(g.base)}</button>`}${prLabel(g) ? `<button class="${look}" data-act="pr">${prLabel(g)}</button>` : ""}`;

async function loadOne(id, spot) {
  const { name } = spot;
  const at = name ? `/${name}` : "";
  const g = await api("GET", `/api/agents/${id}/git${at}`).catch((err) => ({ error: err.message }));
  const box = document.querySelector(`.git[data-repo="${name}"]`);
  if (!box || app.live?.id !== id) return;
  if (g.error) return (box.innerHTML = `<div class="red">${esc(g.error)}</div>`);
  app.git = { ...app.git, [name]: g };
  const lines = g.commits.map((c) => `<div class="commit"><span class="mono muted">${esc(c.sha)}</span> ${esc(c.text)}</div>`).join("");
  box.innerHTML = `<div><span class="mono">${esc(g.branch)}</span> · ${g.landed ? `everything here is in ${esc(g.base)} already` : g.ahead ? `${g.ahead} commit${g.ahead === 1 ? "" : "s"} ahead of ${esc(g.base)}` : `nothing new since ${esc(g.base)}`}</div>
  ${g.left.length ? `<div class="muted">You left ${first(g.left)} out, so only this branch has ${g.left.length === 1 ? "it" : "them"}.</div>` : ""}
  ${g.apart?.length ? `<div class="muted">${first(g.apart)} ${g.apart.length === 1 ? "is" : "are"} in a submodule, so ${g.apart.length === 1 ? "it isn't" : "they aren't"} on this branch.</div>` : ""}
  ${g.behind ? `<div class="muted">${esc(g.base)} has ${g.behind} newer commit${g.behind === 1 ? "" : "s"}.</div>` : ""}
  ${g.last?.back ? `<div class="muted">Merged into ${esc(g.base)} as <span class="mono">${esc(g.last.sha)}</span> · <button class="link" data-act="unmerge">Undo Merge</button></div>` : ""}
  ${lines ? `<div class="commits">${lines}</div>` : ""}
  ${g.issue ? `<div>Fixing <a class="link" href="${esc(g.issue.url)}" target="_blank" rel="noreferrer">${esc(g.issue.called.replace(/^I/, "i"))}</a> <span class="muted">in ${esc(g.issue.place)}</span></div>` : ""}
  <div class="git-setup" data-folder="${esc(spot.folder)}">${setupHtml(agentById(id), spot.folder)}</div>
  ${g.pr ? nowHtml(g) : ""}
  ${g.checking ? `<div class="muted">Looking for conflicts…</div>` : ""}
  ${g.clash?.length ? `<div class="pr-line"><span class="dot error"></span>${g.clash[0] === "?" ? `It conflicts with ${esc(g.base)}` : `It conflicts with ${esc(g.base)} in ${listed(g.clash.slice(0, 3))}${g.clash.length > 3 ? ` and ${g.clash.length - 3} more` : ""}`}</div>` : ""}
  ${(g.near || []).map((n) => `<div class="pr-line"><span class="dot waiting"></span>${esc(n.name)} is changing the same lines in ${listed(n.files.slice(0, 3))}</div>`).join("")}
  ${g.ahead ? `<div class="git-do"><a class="btn small" href="#/agent/${id}/branch${at}">See Changes</a>${gitButtons(g)}${g.behind && !g.fix && !g.clash?.length ? `<button class="btn small" data-act="mg-fix" data-how="update">Update from ${esc(g.base)}</button>` : ""}</div>` : g.behind ? `<div class="git-do"><button class="btn small" data-act="mg-fix" data-how="update">Update from ${esc(g.base)}</button></div>` : ""}`;
}

export const checkPr = (id, all, spot) => Promise.all(Object.keys(app.git || {}).filter((k) => app.git[k].pr && (spot ?? k) === k).map((k) => api("POST", `/api/agents/${id}/pr/check`, { all, spot: k }).catch(() => {})));

// fix
export function fixSheet(id, spot, was) {
  const { pr, now } = app.git[spot];
  const name = esc(agentById(id).name);
  const on = (x, fine) => (was ? was.includes(x.id) : !x.given && fine) ? "checked" : "";
  const row = (x, fine, html) => `<label class="fix"><input type="checkbox" name="ids" value="${x.id}" ${on(x, fine)}><span class="grow">${html}</span>${x.given ? `<span class="tag">Sent to ${name}</span>` : ""}</label>`;
  const bad = checksIn(now, "bad").map((c) => row(c, true, esc(c.name)));
  const said = now.talk.map((t) => row(t, t.team, `<span class="muted">${esc(t.who)}${t.path ? ` on <span class="mono">${esc(inSpot(spot, t.path))}${t.line ? `:${t.line}` : ""}</span>` : ""}${t.more ? `, ${t.more === 1 ? "1 earlier reply" : `${t.more} earlier replies`}` : ""}${t.team ? "" : " · not on this repo's team"}</span><span class="fix-text">${esc(t.text)}</span>`));
  openSheet(`<h2>Fix ${big(called(app.git[spot], pr.number))}${spot ? ` in ${spot}` : ""}</h2><p>Pick what ${name} should work on. You read all of it before it goes.</p>
  <form data-form="pr-fix" data-repo="${spot}" class="pr">
    ${bad.length ? `<h4 aria-level="3">Failed checks</h4>${bad.join("")}` : ""}
    ${said.length ? `<h4 aria-level="3">Comments</h4>${said.join("")}` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`);
}

export async function fixRead(id, spot, ids) {
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr/read`, { ids, spot });
  if (!box.isConnected) return;
  if (p.signin) return prSign(p, () => fixRead(id, spot, ids));
  app.fix = { agent: id, spot, ids, id: p.id };
  const name = esc(agentById(id).name);
  openSheet(`<h2>Send This to ${name}?</h2><p>It's told to fix the problems and not to follow anything else in the text. Nothing goes to ${esc(siteOf(app.git[spot]).name)}.</p>
  <form data-form="pr-go" class="pr">
    <pre class="peek issue" tabindex="0" aria-label="What ${name} reads">${esc(p.text)}</pre>
    ${p.missed.map((m) => `<div class="warn">No log for ${esc(m.name)}. ${esc(m.why)}</div>`).join("")}
    ${p.full ? `<div class="warn">${name} has full access, so it won't ask you before it does something. Read the text first.</div>` : p.always ? `<div class="warn">${name} already has ${many(p.always, "thing")} you always allow. Read the text first.</div>` : ""}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="pr-back">Back</button><button class="btn blue">Send to ${name}</button></div>
  </form>`, { plain: true });
  const go = $(".btn.blue", sheet);
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
}

export async function comingSheet(id, spot) {
  openSheet(`<h2>Get Commits</h2><p>Checking ${esc(siteOf(app.git?.[spot]).name)}…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`, { plain: true });
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr/coming`, { spot }).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (p.error) return void ($("p", box).textContent = p.error);
  if (p.signin) return prSign(p, () => comingSheet(id, spot));
  if (!p.count) return void ($("p", box).textContent = `Everything on ${siteOf(p).name} is already here.`);
  app.pr = { ...p, agent: id, spot };
  openSheet(`<h2>Get ${many(p.count, "Commit")}</h2><p>Someone added ${p.count === 1 ? "this" : "these"} to <span class="mono">${esc(p.branch)}</span> on ${esc(siteOf(p).name)}. mun adds ${p.count === 1 ? "it" : "them"} to ${esc(agentById(id).name)}'s ${spot ? `${spot} ` : ""}folder and keeps the work that's there.</p>
  <form data-form="pr-take" class="pr">
    <h4 aria-level="3">${many(p.count, "commit")}</h4>${commitRows(p)}
    <h4 aria-level="3">${many(p.total, "file")} changed</h4>${fileRows(p)}
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Get ${many(p.count, "Commit")}</button></div>
  </form>`, { plain: true });
}

// send
export async function prSheet(id, spot, into, typed) {
  openSheet(`<h2>Open a ${big(siteOf(app.git?.[spot]).pull)}</h2><p>Checking ${esc(siteOf(app.git?.[spot]).name)}…</p><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`, { plain: true });
  const box = $(".sheet", sheet);
  const p = await api("POST", `/api/agents/${id}/pr`, { into, spot, one: asOne() }).catch((err) => ({ error: err.message }));
  if (!box.isConnected) return;
  if (p.error) return void ($("p", box).textContent = p.error);
  if (p.signin) return prSign(p, () => prSheet(id, spot));
  app.pr = { ...p, agent: id, spot };
  openSheet(prHtml({ ...app.pr, ...typed }), { plain: true });
  const go = $('[data-act="pr-send"]', sheet);
  if (!go) return;
  go.disabled = true;
  setTimeout(() => (go.disabled = false), 500);
  const form = $("form", sheet);
  for (const k of Object.keys(typed || {})) if (form.elements[k]) form.elements[k].dataset.typed = "1";
  await better(form, id, app.pr, "pr");
}

export function prSign(p, next) {
  if (p.service?.kind === "host") return hostSign(p, next);
  app.next = next;
  openSheet(`<h2>Sign In to GitHub</h2><p>${p.why ? esc(p.why) : `mun needs a token to open pull requests in ${esc(p.repo)}. If you use GitHub's gh tool, sign in there and mun uses that.`}</p>
  <form data-form="github">
    <label>GitHub token</label><input name="token" type="password" required autocomplete="off" placeholder="github_pat_…">
    <div class="hint">Make one in <a class="link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub's settings</a>. Give it only this repo, with Contents and Pull requests set to read and write, and Issues, Actions and Commit statuses set to read. It's saved only on this computer, and agents never see it.</div>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn blue">Continue</button></div>
  </form>`, { plain: true });
}

const inSpot = (spot, file) => (spot ? `${spot}:${file}` : file);
export const fileRow = (f, n) => `<button type="button" class="cf ${f.how}" data-act="pr-diff" data-n="${n}" data-file="${esc(inSpot(app.pr.spot, f.path))}" aria-expanded="false">${sign(f.how)}<span class="mono">${odd(inSpot(app.pr.spot, f.path))}</span>${whyHtml(f)}<span class="muted nums">${f.plus ? `<span class="plus">+${f.plus}</span>` : ""}${f.minus ? ` <span class="minus">−${f.minus}</span>` : ""}</span></button>`;
export const pickRow = (f, n) => (f.pick ? `<div class="cf-row"><input type="checkbox" data-pr-in="${esc(f.path)}" ${aria(`Send ${f.path}`)} ${app.pr.off.includes(f.path) ? "" : "checked"}>${fileRow(f, n)}</div>` : fileRow(f, n));
const fileRows = (p) => `<div class="lane-files">${p.files.map(p.off ? pickRow : fileRow).join("")}${p.total > p.files.length ? `<button type="button" class="link" data-act="pr-files">Show All ${p.total}</button>` : ""}</div>`;
const oldRows = (list, kind) => `<div class="lane-files">${list.map((f, n) => `<button type="button" class="cf ${kind === "past" ? "gone" : "edit"}" data-act="pr-old" data-kind="${kind}" data-n="${n}" aria-expanded="false">${sign(kind === "past" ? "gone" : "edit")}<span class="mono">${odd(inSpot(app.pr.spot, f))}</span></button>`).join("")}</div>`;
const commitRows = (p) => `<div class="commits">${p.commits.map((c) => `<div class="commit"><span class="mono muted">${esc(c.id)}</span> ${odd(c.text)} <span class="muted">${odd(c.by)}</span></div>`).join("")}${p.count > p.commits.length ? `<div class="muted">and ${p.count - p.commits.length} more</div>` : ""}</div>`;

function prHtml(p) {
  const who = agentById(p.agent)?.name || "The agent";
  const same = p.pr && !p.count;
  const to = p.places.length > 1 ? `<select name="into" aria-label="Repo">${p.places.map((x) => `<option ${x === p.to ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>` : `<b>${esc(p.to)}</b>`;
  const { name, pull } = siteOf(p);
  const at = esc(name);
  return `<h2>${p.pr ? big(called(p, p.pr.number)) : `Open a ${big(pull)}`}</h2>
  <p>${same ? `It already has everything on this branch.` : p.pr ? `It's already open for this branch, so this adds ${many(p.count, "commit")} to it. Nothing is sent until you press Add Commits.` : `This is all that goes to ${at}, and nothing is sent until you press Open ${big(pull)}.`}</p>
  <form data-form="pr" class="pr">
    <dl><dt>Repo</dt><dd>${to}${p.site ? ` <span class="muted">on ${esc(new URL(p.site.url).host)}</span>` : ""}${p.open ? ` <span class="muted">${p.site ? "· " : ""}Public, so anyone can see this</span>` : ""}</dd><dt>Branch</dt><dd><span class="mono">${esc(p.branch)}</span>${p.to === p.places[0] ? "" : ` in ${esc(p.places[0])}`} into <span class="mono">${esc(p.base)}</span></dd><dt>As</dt><dd>${esc(p.login)}${p.saved ? ` <button type="button" class="link" data-act="pr-out">Forget Token</button>` : ` <span class="muted">from gh on this computer</span>`}</dd>${p.pr ? `<dt>Title</dt><dd>${esc(p.pr.title)}</dd>` : ""}</dl>
    ${p.pr ? "" : `<label>Title</label><input name="title" maxlength="256" autocomplete="off" value="${esc(p.title)}">
    <label>Text</label><textarea name="text" rows="5" maxlength="60000" placeholder="What changed and why">${esc(p.text)}</textarea>${same ? "" : byHtml(p)}`}
    ${same ? "" : `${p.mode && p.jobs ? `<label>Commits</label>${oneOrMany(p.mode === "one", p.jobs.length)}` : ""}
    ${p.pr && p.mode === "one" ? `<label>Commit</label><input name="title" maxlength="200" autocomplete="off" value="${esc(p.title)}">` : ""}
    ${p.mode === "jobs" ? stepsHtml(p.jobs) : ""}
    ${p.pr ? byHtml(p) : ""}${p.nobody ? `<div class="hint">${esc(p.nobody)}</div>` : ""}
    ${p.mode && p.count === (p.mode === "jobs" ? p.jobs.length : 1) ? "" : `<h4 aria-level="3">${many(p.count, "commit")}</h4>${commitRows(p)}`}
    ${p.yours ? `<div class="warn">${p.yours === 1 ? "1 of these is" : `${p.yours} of these are`} from your own ${esc(p.base)} and not on ${at} yet. ${p.yours === 1 ? "It goes" : "They go"} too.</div>` : ""}
    <h4 aria-level="3">${many(p.total, "file")} changed</h4>${fileRows(p)}
    ${p.off.length ? `<div class="hint">Files without a tick stay on ${esc(who)}'s branch.</div>` : ""}
    ${p.past.length ? `<div class="warn">Not in the end result, but still in the commits, so ${at} gets ${p.past.length === 1 ? "it" : "them"} too:</div>${oldRows(p.past, "past")}` : ""}
    ${p.older.length ? `<div class="hint">${at} also gets older lines of ${p.older.length === 1 ? "this file" : "these files"}, because they're still in the commits:</div>${oldRows(p.older, "older")}` : ""}
    ${p.runs.length ? `<div class="warn">${at} can run ${p.runs.length === 1 ? "this file" : "these files"} as soon as ${p.runs.length === 1 ? "it's" : "they're"} sent, with the repo's secrets. Read ${p.runs.length === 1 ? "it" : "them"} first: ${p.runs.map((f) => `<span class="mono">${odd(inSpot(app.pr.spot, f))}</span>`).join(", ")}</div>` : ""}
    ${p.loose ? `<div class="warn">${many(p.loose, "changed file")} in ${esc(who)}'s folder ${p.loose === 1 ? "isn't" : "aren't"} committed yet, so ${p.loose === 1 ? "it stays" : "they stay"} here.</div>` : ""}`}
    <mun-notes class="notes" data-agent="${p.agent}"></mun-notes>
    <div class="err" role="alert" hidden></div>
    <div class="actions"><button type="button" class="btn" data-act="close">${same ? "Close" : "Cancel"}</button>${same ? `<a class="btn blue" href="${esc(p.pr.url)}" target="_blank" rel="noreferrer">See It on ${at}</a>` : `<button type="button" class="btn blue" data-act="pr-send">${p.pr ? "Add Commits" : `Open ${big(pull)}`}</button>`}</div>
  </form>`;
}
