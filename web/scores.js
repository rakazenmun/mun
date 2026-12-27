const many = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const of = (n, all, word) => `${word ? `${word} ` : ""}${n} of ${all}`;

export function nameOf(provider, model) {
  const m = String(model).replace(/[-@]20\d\d-?\d\d-?\d\d$/, "");
  return provider === "ollama" ? m.replace(/:latest$/, "") : m;
}

export function find(rows, key, model, helper) {
  const at = (r) => r.provider === key.provider && r.model === nameOf(key.provider, model) && r.helper === (helper ? nameOf(key.provider, helper) : "") && (!r.host || r.host === new URL(key.url).host);
  return rows.find(at);
}

const facts = (r) => [r.judged && of(r.kept, r.judged, "kept"), r.tested && `${of(r.passed, r.tested, "passed")} tests`, r.raced && `${of(r.won, r.raced, "won")} races`].filter(Boolean);
const high = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);

function costText(r, h) {
  if (r.pay === "paid") return r.cost ? h.money(r.cost) : "Free";
  return { unknown: "Price unknown", plan: "In your plan", free: "Free" }[r.pay];
}

const perJob = (r, h) => (r.pay === "paid" && r.cost ? `${h.money(r.cost)} a job` : costText(r, h).toLowerCase());

export function shortScore(r, h, few) {
  if (!r) return "";
  const said = [...facts(r), perJob(r, h)].join(", ");
  return `${r.jobs < few ? `Only ${many(r.jobs, "job")} so far` : `On your ${many(r.jobs, "job")}`}: ${said}.`;
}

function pageParts(s, h) {
  const service = (r) => r.host || h.names[r.provider] || r.provider;
  const label = (r) => {
    const twin = s.rows.some((x) => x !== r && x.model === r.model && x.helper === r.helper);
    return `${r.model}${r.helper ? ` with ${r.helper}` : ""}${twin ? ` on ${service(r)}` : ""}`;
  };
  const by = (key) => s.rows.find((r) => r.key === key);
  const mono = (r) => `<span class="mono">${h.esc(label(r))}</span>`;
  const rate = (n, all, none) => (all ? `<b>${n}</b> of ${all}<span class="score-bar" aria-hidden="true"><i style="width:${(n / all) * 100}%"></i></span>` : `<span class="muted">${none}</span>`);

  function note(r) {
    if (r.best) return `<span class="tag good">Doing best</span>`;
    if (!r.over) return "";
    const o = mono(by(r.over.key));
    if (r.over.worse) return `<div class="score-note">Costs more than ${o} and does worse.</div>`;
    return `<div class="score-note">${r.over.times ? `Costs about ${Math.round(r.over.times)} times as much as ${o} and isn't clearly better.` : `${o} is free, and this isn't clearly better.`}</div>`;
  }

  function row(r) {
    const cell = (name, html) => `<td role="cell" data-label="${name}">${html}</td>`;
    const kept = rate(r.kept, r.judged, r.waiting ? "" : "None yet") + (r.waiting ? `<span class="muted">${r.waiting} not merged yet</span>` : "");
    return `<tr role="row"><th role="rowheader" scope="row"><span class="mono">${h.esc(r.model)}</span><div class="muted">${h.esc(service(r))}${r.helper ? `, with <span class="mono">${h.esc(r.helper)}</span> for easy steps` : ""}</div>${note(r)}</th>
      ${cell("Jobs", `<b>${r.jobs}</b>`)}${cell("Kept", kept)}${cell("Tests passed", rate(r.passed, r.tested, "None run"))}${cell("Races won", rate(r.won, r.raced, "None yet"))}
      ${cell("Cost a job", h.esc(costText(r, h)))}${cell("Tokens a job", r.tokens === null ? `<span class="muted">Not known</span>` : h.kilo(Math.round(r.tokens)))}${cell("Time a job", r.ms === null ? `<span class="muted">Not known</span>` : h.span(r.ms))}</tr>`;
  }

  function headline() {
    const card = (title, text) => `<div class="score-top"><h2>${title}</h2><div>${text}</div></div>`;
    if (s.best) return card(`${mono(by(s.best))} is doing best on your jobs`, `${high(facts(by(s.best)).join(", "))}.`);
    if (!s.top.length) return card("Too early to pick one", `mun compares models once two of them have ${s.few} jobs each.`);
    const top = s.top.map(by);
    const paid = top.filter((r) => r.pay === "free" || (r.pay === "paid" && r.cost !== null)).sort((a, b) => (a.cost || 0) - (b.cost || 0));
    const cheap = top.length > 1 && paid.length === top.length && (paid[0].cost || 0) < (paid[1].cost || 0) ? ` ${mono(paid[0])} ${paid[0].cost ? "costs the least" : "is free"}.` : "";
    return card("No clear best yet", top.length > 1 && top.length < 4 ? `${both(top.map(mono))} are too close to call.${cheap}` : `They're too close to call.${cheap}`);
  }
  return { row, headline };
}

const rules = (few) => [
  ["Job", "One time an agent worked, from your message until it stopped. It counts if files changed, or if it had a race or a test to finish."],
  ["Kept", "You didn't undo any of it. On a git branch, you merged it or sent a pull request. mun can't see edits you make by hand."],
  ["Stopped", "A job you stopped, or that hit an error, only counts if you undid it."],
  ["Tests passed", "Your test command, run by mun once the agent was done. When an agent works until a test passes, a pass isn't counted if it edited the tests."],
  ["Races won", "You kept that copy. Races aren't part of Kept, because only one copy can win."],
  ["Cost, tokens and time", "The average for one job. Time leaves out waiting for you."],
  ["Doing best", `Needs ${few} jobs each, and a gap that's unlikely to be luck.`],
  ["Harder jobs", "A model you give the hard jobs will look worse here. A race gives every model the same job."],
];

export function scoresHtml(s, h) {
  if (!s.rows.length) return `<div class="empty"><h2>No jobs yet</h2><div>Give an agent a job that changes files, or start a race. The results show up here.</div></div>${skipped(s)}`;
  const { row, headline } = pageParts(s, h);
  const [ready, few] = [s.rows.filter((r) => r.jobs >= s.few), s.rows.filter((r) => r.jobs < s.few)];
  const heads = ["Model", "Jobs", "Kept", "Tests passed", "Races won", "Cost a job", "Tokens a job", "Time a job"];
  return `${headline()}
    <table class="scores" role="table" aria-label="Scores"><thead role="rowgroup"><tr role="row">${heads.map((t) => `<th role="columnheader" scope="col">${t}</th>`).join("")}</tr></thead>
    ${ready.length ? `<tbody role="rowgroup">${ready.map(row).join("")}</tbody>` : ""}
    ${few.length ? `<tbody role="rowgroup" class="few">${ready.length ? `<tr role="row" class="split-row"><td role="cell" colspan="${heads.length}">Under ${s.few} jobs, too few to judge</td></tr>` : ""}${few.map(row).join("")}</tbody>` : ""}</table>
    ${skipped(s)}
    <section class="group score-how"><div class="group-head"><h2>How mun counts</h2></div><dl>${rules(s.few).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl></section>`;
}

export function lineHtml(s, h) {
  if (!s.rows.length) return "No jobs yet";
  const best = s.rows.find((r) => r.key === s.best);
  return best ? `<span class="mono">${h.esc(best.model)}</span> is doing best on your jobs` : s.top.length ? "No clear best yet" : "Too early to pick one";
}

const skipped = (s) => (s.mixed ? `<div class="muted score-skip">Left out: ${many(s.mixed, "job")} where the agent switched models partway.</div>` : "");
