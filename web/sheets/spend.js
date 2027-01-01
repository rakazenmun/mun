import { api } from "../state.js";
import { isFree, planned, spentText, worth, money, kilo, esc } from "../text.js";
import { openSheet } from "../sheet.js";

export function showSpend(a, spend) {
  const box = document.getElementById("spend");
  if (!box) return;
  const free = isFree(a);
  const price = (x) => (planned(a, spend.total) ? "Plan" : free ? "Free" : spentText(x));
  const t = spend.total;
  if (!t.input && !t.output) return (box.innerHTML = `<div class="muted">Nothing spent yet.${free ? " This model is free." : ""}</div>`);
  const runs = spend.runs.slice(-5).reverse();
  const capped = a.cap && planned(a, t);
  box.innerHTML = `<div class="spend-total"><b>${capped ? worth(t) : price(t)}</b> <span class="muted">${a.cap ? `of ${money(a.cap)} budget` : "in total"}</span></div>
    ${capped ? `<div class="muted">You're on a plan, so this is what the tokens would cost with an API key.</div>` : ""}
    ${t.priced === false && t.cost >= 0.01 ? `<div class="muted">~ is a high guess, for calls mun has no price for.</div>` : ""}
    <div class="muted">${kilo(t.input)} in${t.cached ? `, ${kilo(t.cached)} from cache` : ""} · ${kilo(t.output)} out</div>
    ${t.cheap ? `<div class="saved">${t.saved ? `Saved ${money(t.saved)}` : "Used"} with ${esc(a.cheap || "the cheap model")} on ${t.cheap} step${t.cheap === 1 ? "" : "s"}</div>` : ""}
    <div class="runs">${runs.map((r) => `<div class="run"><span>${r.end ? new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Now"}</span><span class="muted">${r.steps} step${r.steps === 1 ? "" : "s"} · ${kilo(r.input + r.output)}</span><b>${price(r)}</b></div>`).join("")}</div>
    <button class="link" data-act="calls">What each call sends</button>`;
}

const parts = {
  system: ["System prompt", "The role, notes, memory and rules go with every call."],
  tools: ["Tool list", "Every tool goes with every call. Turn off MCP servers or plugins this agent doesn't need to make it shorter."],
  chat: ["Chat", "The whole chat is sent again on every call. Clear the chat when the task changes."],
  results: ["Tool results", "File reads and command output stay in the chat and go with every later call."],
  shots: ["Screenshots and files", "mun keeps only the last two screenshots in the chat, so this comes from screen steps and attached files."],
  past: ["Old thinking sent back", "Thinking from earlier steps that the model needs to see again."],
  think: ["Thinking", "Lower Thinking in this agent's settings to cut this."],
  reply: ["Reply and tool calls", "What the agent writes and the tools it calls."],
};
const kinds = { step: "Step", router: "Router", summary: "Summary", check: "Check", words: "Commit text" };

function callBar(p) {
  const all = Object.values(p).reduce((a, b) => a + b, 0) || 1;
  return `<div class="cbar">${Object.keys(parts).filter((k) => p[k]).map((k) => `<span class="c-${k}" style="width:${(p[k] / all) * 100}%" title="${parts[k][0]}"></span>`).join("")}</div>`;
}

export async function callsSheet(a) {
  const { calls } = await api("GET", `/api/agents/${a.id}/calls`);
  if (!calls.length) return openSheet(`<h2>What Each Call Sends</h2><p>${esc(a.name)} hasn't called its model yet.</p><div class="actions"><button class="btn" data-act="close">Done</button></div>`);
  const free = isFree(a) || planned(a, a.spent);
  const show = (x) => (free || x === null ? "" : money(x));
  const sum = {};
  const spent = {};
  for (const c of calls) for (const k of Object.keys(parts)) {
    sum[k] = (sum[k] || 0) + (c.parts[k] || 0);
    spent[k] = c.costs?.[k] === null || spent[k] === null ? null : (spent[k] || 0) + (c.costs?.[k] || 0);
  }
  const all = Object.values(sum).reduce((x, y) => x + y, 0) || 1;
  const order = Object.keys(parts).filter((k) => sum[k]).sort((x, y) => sum[y] - sum[x]);
  const top = order[0];
  const rows = order.map((k) => `<div class="crow"><span class="dot c-${k}"></span><span class="grow">${parts[k][0]}</span><span class="muted">${kilo(sum[k])} · ${Math.round((sum[k] / all) * 100)}%</span><b>${show(spent[k])}</b></div>`).join("");
  const list = calls.slice(-50).reverse().map((c) => {
    const t = c.input + c.output;
    const lines = Object.keys(parts).filter((k) => c.parts[k]).map((k) => `<div class="crow"><span class="dot c-${k}"></span><span class="grow">${parts[k][0]}</span><span class="muted">${kilo(c.parts[k])}</span><b>${show(c.costs?.[k] ?? null)}</b></div>`).join("");
    return `<details class="call"><summary><span>${new Date(c.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span><span class="grow">${kinds[c.kind] || c.kind} · <span class="mono">${esc(c.model)}</span></span><span class="muted">${kilo(t)}${c.cached ? `, ${kilo(c.cached)} cached` : ""}</span><b>${c.guess && c.cost >= 0.01 && !free ? "~" : ""}${show(c.cost)}</b></summary>${callBar(c.parts)}${lines}</details>`;
  }).join("");
  openSheet(`<h2>What Each Call Sends</h2>
    <p>The last ${calls.length} call${calls.length === 1 ? "" : "s"} ${esc(a.name)} made to its model. Each part is an estimate from its size, scaled to the real token count.</p>
    ${callBar(sum)}<div class="list">${rows}</div>
    <div class="hint"><b>${parts[top][0]}</b> is ${Math.round((sum[top] / all) * 100)}% of it. ${parts[top][1]}</div>
    <h3>Each Call</h3><div class="calls">${list}</div>
    <div class="actions"><button class="btn" data-act="close">Done</button></div>`);
}
