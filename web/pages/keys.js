import { app, names } from "../state.js";
import { pin, up } from "../places.js";
import { kilo, isFree, planned, spentText, esc, aria, spentLine, dotOf, wordOf } from "../text.js";

export function usageLine(k) {
  const tokens = `${kilo(k.usage.input + k.usage.output)} tokens`;
  if (isFree(k)) return `Free · ${tokens}`;
  if (planned(k, k.usage)) return `${k.usage.today.toLocaleString()} request${k.usage.today === 1 ? "" : "s"} today · ${tokens} · In your plan`;
  return `${k.usage.today.toLocaleString()} request${k.usage.today === 1 ? "" : "s"} today · ${tokens} · ${spentText(k.usage)}`;
}

function keyGroup(k) {
  const mine = app.agents.filter((a) => a.keyId === k.id);
  return `<section class="group"><div class="group-head"><h2>${esc(k.label)} <span class="tag">${names[k.provider]}</span> <span class="muted mono">${esc(k.url ? k.url : k.provider === "chatgpt" ? (k.plan ? "Uses your ChatGPT plan" : "Plan usage not shared") : k.hint)}</span></h2>
    <div class="tools"><span class="muted" data-usage="${k.id}">${usageLine(k)}</span>${k.provider === "chatgpt" ? `<button class="btn small" data-act="chatgpt" data-key="${k.id}" ${aria(`Sign In Again to ${k.label}`)}>Sign In Again</button>` : ""}<button class="btn small" data-act="add-agent" data-key="${k.id}" ${aria(`Add Agent on ${k.label}`)}>Add Agent</button><button class="btn small red" data-act="del-key" data-key="${k.id}" ${aria(`Remove ${k.label}`)}>Remove</button></div></div>
    ${k.provider === "chatgpt" && !k.plan ? `<div class="hint danger">This sign-in didn't share plan usage, so its agents can't run. Sign in again and allow it. Plan usage works with ChatGPT Plus and Pro.</div>` : ""}
    <div data-left="${k.id}"></div>
    <div class="list">${mine.length ? mine.map((a) => `<a class="row mate" href="#/agent/${a.id}"><span class="dot ${dotOf(a)}"></span><span class="grow"><b>${esc(a.name)}</b> <span class="muted mono">${esc(a.model)}</span></span><span class="muted">${spentLine(a)}</span><span class="pill">${wordOf(a)}</span><span class="chev" aria-hidden="true">›</span></a>`).join("") : `<div class="row muted">No agents on this key yet.</div>`}</div>
    ${k.provider === "ollama" ? `<div class="list models" data-models="${k.id}"><div class="row muted">Loading models…</div></div>` : ""}</section>`;
}

export const source = (c) => (c.many ? "the accounts and keys you set up in it" : c.plan === false ? "its own API key" : "its own sign-in and plan");

export function appLine(id) {
  const c = app.clis[id] || {};
  const key = app.keys.find((k) => k.id === id);
  const name = names[key.provider];
  const line = {
    unknown: "Checking…",
    ready: c.other ? (c.walled ? "Ready. Runs inside mun's wall." : "Ready. mun can't turn off its own tools.") : `Ready. Uses ${source(c)}.`,
    missing: `${name} isn't on this computer. Install it, then press Check Again.`,
    signedout: c.run ? "Not signed in yet. Run this in a terminal, sign in with this account, then press Check Again." : `${name} isn't signed in. Run ${c.login} in a terminal, sign in there${c.type ? ` with ${c.type}` : ""}, then press Check Again.`,
    old: `This ${name} is too old for mun. Update it, then press Check Again.`,
    failed: c.error,
  }[c.status] || "";
  return c.walled && ["signedout", "failed"].includes(c.status) ? `${line} If it works in a terminal, remove it and add it again with its settings folder.` : line;
}

export const signIn = (id) => {
  const { run, status } = app.clis[id] || {};
  return run && status === "signedout" ? `<div class="signin"><code>${esc(run)}</code> <button type="button" class="link" data-act="copy" data-text="${esc(run)}" ${aria("Copy the command")}>Copy</button></div>` : "";
};

const appRow = (k) => {
  const c = app.clis[k.id] || {};
  return `<div class="row"><div class="grow"><b>${esc(k.label)}</b> <span class="muted mono">${esc(c.version || "")}</span><div class="${c.status === "failed" ? "bad" : "muted"}">${esc(appLine(k.id))}</div>${signIn(k.id)}${k.dir && c.status !== "signedout" ? `<div class="muted mono">${esc(k.dir)}</div>` : ""}<div data-left="${k.id}"></div></div><span class="muted" data-usage="${k.id}">${k.usage.today ? usageLine(k) : ""}</span><button class="btn small" data-act="add-agent" data-key="${k.id}" ${aria(`Add Agent on ${k.label}`)}>Add Agent</button>${k.dir ? `<button class="btn small red" data-act="del-key" data-key="${k.id}" ${aria(`Remove ${k.label}`)}>Remove</button>` : ""}${k.other ? `<button class="btn small red" data-act="del-app" data-key="${k.id}" ${aria(`Remove ${k.label}`)}>Remove</button>` : ""}</div>`;
};

function appsGroup() {
  return `<section class="group"><div class="group-head"><h2>Apps on This Computer</h2><div class="tools"><button class="btn small" data-act="check-apps">Check Again</button><button class="btn small" data-act="add-account">Add Account</button><button class="btn small" data-act="add-app">Add App</button></div></div>
    <div class="list">${app.keys.filter((k) => k.app).map(appRow).join("")}
    <div class="row muted">They run as agents with mun's tools in place of their own, so they stay in their folder and ask you like any other agent.${app.keys.some((k) => k.other) ? " The ones you added yourself still have their own tools too." : ""}</div></div></section>`;
}

export function keysPage() {
  const mine = app.keys.filter((k) => !k.local && !k.app);
  return `<div class="page">
    <div class="head"><div>${up("settings", "Settings")}<h1>API Keys</h1><div class="sub">Keys are saved only on this computer. Each key can run many agents.</div></div>
    <div class="tools"><button class="btn" data-act="chatgpt">Sign in with ChatGPT</button><button class="btn blue" data-act="add-key">Add API Key</button></div>${pin("keys")}</div>
    ${mine.length ? mine.map(keyGroup).join("") : `<div class="empty"><h2>No keys yet</h2><div>Add an API key, or sign in with ChatGPT to use your Plus or Pro plan. LM Studio and other services that work like OpenAI go here too. Free models that run on this computer are in Local Models.</div><button class="btn blue" data-act="add-key">Add API Key</button></div>`}
    ${appsGroup()}
  </div>`;
}
