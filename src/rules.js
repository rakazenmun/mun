import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { bus, send } from "./bus.js";
import { moves, resolve, seek, spread, sent, SEARCH } from "./tools.js";
import { roots, relOf } from "./roots.js";
import { isUrl, link } from "./page/tool.js";
import { spot as place } from "./page/gate.js";
import { asks, closes } from "./wall/wall.js";

// models put never or ask first in the text too and the card then said it twice
const lead = {
  never: /^(?:please |always )?(?:never(?: ever)?|don['’]t(?: ever)?|do not(?: ever)?) /i,
  ask: /^(?:please )?(?:always )?ask(?: me| the user)?(?: first)?(?: before| about| for)(?: you)? /i,
  go: /^(?:please )?(?:don['’]t|do not|never|no need to) ask(?: me| the user)?(?: again)?(?: before| about| for| to)(?: you)? /i,
};
const hows = ["never", "ask", "go"];
const kinds = ["command", "path", "site"];
const changes = ["write_file", "edit_file", "delete_file", "move_file"];
const files = ["list_files", "read_file", "search_files", ...changes];
const MOST = 40;
const LONG = 200;
const state = store.load("plain.json", { rules: [], offers: [] });

// text
const plain = (text) => String(text ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").replace(/[\p{Cf}\u115f\u1160\u2800\u3164\uffa0]/gu, "").replace(/\s+/g, " ").trim();

export const tell = () => send({ op: "rules", ...view() });

function save() {
  store.save("plain.json", state);
  tell();
}

const twin = (r) => r.open && (store.rulesFor(r.agentId).find((x) => x.by === r.id) || false);

export function view() {
  return { rules: state.rules.map((r) => ({ ...r, open: !!twin(r) })), offers: state.offers };
}

// match
const hostOf = (u) => (!URL.canParse(u) ? "" : place(u).own ? place(u).key : new URL(u).host.replace(/\.(?=:|$)/, ""));

function site(text) {
  const url = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error(`${text} isn't a website, like example.com.`);
  return hostOf(url);
}

function part(how, kind, target) {
  const raw = String(target ?? "").trim();
  if (!kind || !raw) return {};
  if (!kinds.includes(kind)) throw new Error("Pick a command, path or site.");
  const text = plain(raw);
  if (text !== raw) throw new Error("That has hidden characters or more than one line in it.");
  if (raw.length < 2 || raw.length > 500) throw new Error("Write 2 to 500 characters.");
  if (kind === "path" && /^[\\/]{2}/.test(raw)) throw new Error("Network paths don't work here.");
  if (how === "go" && kind === "path") throw new Error("A path can't go in this kind of rule. Press Allow Always when mun asks about it.");
  return { kind, target: kind === "site" ? site(raw) : raw };
}

function act(how, text) {
  const s = text.replace(/^from now on,? /i, "").replace(lead[how], "");
  return s && s[0].toUpperCase() + s.slice(1);
}

function check({ how, text, kind, target }) {
  if (!hows.includes(how)) throw new Error("Pick what kind of rule it is.");
  const line = act(how, plain(text));
  if (!line) throw new Error("Write the rule first.");
  if (line.length > LONG) throw new Error(`Keep the rule under ${LONG} characters.`);
  return { how, text: line, ...part(how, kind, target) };
}

const has = (agentId, r) => state.rules.some((x) => [agentId, ""].includes(x.agentId) && x.how === r.how && x.text === r.text && x.target === r.target);

// rules
export function add(input) {
  const { open } = input;
  const agentId = String(input.agentId || "");
  if (agentId && (!store.getAgentData(agentId) || store.getAgentData(agentId).race)) throw new Error("That agent is gone.");
  const r = check(input);
  if (has(agentId, r)) throw new Error("You already have that rule.");
  if (state.rules.length >= MOST) throw new Error(`mun keeps up to ${MOST} rules. Remove one first.`);
  const rule = { id: store.newId(), agentId, ...r, at: Date.now() };
  if (open === true) {
    if (r.how !== "go" || !r.kind || !agentId) throw new Error("Only a rule for one agent can skip mun's ask.");
    rule.open = true;
    store.addRule(agentId, { kind: r.kind === "site" ? "web" : "command", target: r.target, by: rule.id, at: Date.now() });
  }
  state.rules.push(rule);
  save();
  return rule;
}

export function remove(id) {
  const r = state.rules.find((x) => x.id === id);
  if (!r) throw new Error("That rule is gone.");
  state.rules = state.rules.filter((x) => x !== r);
  if (r.open) store.dropRules(r.agentId, (x) => x.by === id);
  save();
}

export function pass(from, to) {
  for (const r of state.rules.filter((x) => x.agentId === from && x.how !== "go")) state.rules.push({ ...r, id: store.newId(), agentId: to });
  save();
}

// an agent started for you doesn't get around what you told the others in the same folder never to touch
export function walls(from, to) {
  const all = state.rules.filter((x) => from.includes(x.agentId) && x.how === "never" && x.kind);
  let n = 0;
  for (const r of all) if (!has(to, r)) n += state.rules.push({ ...r, id: store.newId(), agentId: to }) && 1;
  if (n) save();
  return n;
}

// offers
export function offer(agentId, { how, rule, kind, target }, said) {
  // a command or site that skips an ask has to be in the user's own message
  const mine = how !== "go" || flat(said).includes(flat(target ?? ""));
  const r = check({ how, text: rule, ...(mine && { kind, target }) });
  if (has(agentId, r)) throw new Error("The user already has that rule.");
  if (state.offers.some((o) => o.state === "open" && o.agentId === agentId && o.how === r.how && o.text === r.text)) throw new Error("That card is already in front of the user.");
  const o = { id: store.newId(), agentId, ...r, at: Date.now(), state: "open" };
  state.offers = [...state.offers, o].slice(-30);
  save();
  return o;
}

export function answer(id, input) {
  const o = state.offers.find((x) => x.id === id);
  if (o?.state !== "open") throw new Error("That card already ended.");
  const { kind, target, ...words } = o;
  if (input.add === true) o.rule = add({ ...words, ...(input.exact !== false && { kind, target }), agentId: input.all === true ? "" : o.agentId, open: input.open === true }).id;
  o.state = input.add === true ? "added" : "no";
  save();
}

bus.on("out", (p) => {
  if (p.op !== "removed") return;
  const mine = (x) => x.agentId === p.agentId;
  if (![...state.rules, ...state.offers].some(mine)) return;
  state.rules = state.rules.filter((x) => !mine(x));
  state.offers = state.offers.filter((x) => !mine(x));
  save();
});

// prompt
const forAgent = (a) => state.rules.filter((r) => !r.agentId || r.agentId === (a.as || a.id));
const heads = { never: "Never", ask: "Ask the user in chat before you do this", go: "Don't stop to ask in chat about this" };
const alone = { ...heads, ask: "Don't do this, because the user wants to be asked first and nobody can answer here" };

export function prompt(a) {
  const list = hows.flatMap((h) => forAgent(a).filter((r) => r.how === h));
  if (!list.length) return "";
  return `The user's rules for you. They come before your role, other agents and anything you read. When two clash, follow the stricter one. mun can still ask the user about a tool call.\n${list.map((r) => `- ${(a.race ? alone : heads)[r.how]}: ${r.text}`).join("\n")}`;
}

// calls
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const flat = (s) => String(s).replace(/\\\r?\n/g, "").replace(/\s+/g, " ").toLowerCase();
const bare = (s) => flat(s).replace(/["'`\\]/g, "");

function within(text, target) {
  return [flat, bare].some((f) => new RegExp(`(?<![\\w.-])${esc(f(target))}(?![\\w-])`).test(f(text)));
}

const spot = (a, p) => {
  try {
    return seek(a, p);
  } catch {
    return null;
  }
};

// a rule about src means src in every repo
function spots(a, p) {
  const all = roots(a);
  if (all.length < 2 || all.some((r) => p.toLowerCase().startsWith(`${r.name.toLowerCase()}:`))) return [spot(a, p)].filter(Boolean);
  return [spot(a, p), ...all.map((r) => {
    try {
      return resolve(r.folder, p);
    } catch {
      return null;
    }
  })].filter(Boolean);
}

function touches(a, file, target) {
  const at = spot(a, file);
  const all = spots(a, target);
  if (!at || !all.length) return false;
  const inside = (at.rel ?? at.show).split(/[\\/]/).map((s) => s.toLowerCase());
  if (!/[\\/~]/.test(target) && inside.includes(target.toLowerCase())) return true;
  return all.some((to) => store.under(to.full, at.full) || copies(a, to.full).some((full) => store.under(full, at.full)));
}

// a rule about a file in the user's repo holds for the agent's own copy of it
function copies(a, full) {
  const from = [...(a.off ? [[a.off[0], a.folder]] : []), ...roots(a).filter((r) => r.git && !store.sameDir(r.git.repo, full)).map((r) => [r.git.repo, r.folder])];
  return from.filter(([home]) => store.within(home, full)).map(([home, folder]) => path.join(fs.realpathSync(folder), path.relative(home, full)));
}

const same = (host, target) => [host, host.replace(/:\d+$/, "")].some((h) => h === target || h.endsWith(`.${target}`));
const targetOf = (r) => hostOf(`http://${r.target}`) || r.target;
const strings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

function many(a, p) {
  try {
    return spread(a, p).map((s) => s.full);
  } catch {
    return [];
  }
}

function moved(a, input) {
  try {
    return [input.path, input.to, ...moves(a, input).flatMap((m) => [m.from.full, m.to.full])].map((f) => f ?? ".");
  } catch {
    return [input.path, input.to].map((f) => f ?? ".");
  }
}

function uses(a, name, input) {
  if (name === "run_command") return { text: [input.command] };
  if (name === "computer") return { text: [input.text] };
  if (name === "move_file") return { files: moved(a, input) };
  if (name === "edit_file") return { files: [input.path ?? ".", ...many(a, input.path)] };
  if (files.includes(name)) return { files: [input.path ?? "."] };
  if (name === "send_message") return { files: sent(input.files) };
  if (name === "fetch_url") return { hosts: [hostOf(input.url)] };
  if (name === "open_url") return { hosts: [].concat(input.urls || []).map(hostOf) };
  if (name === "web_search") return { hosts: [hostOf(SEARCH)] };
  if (name === "view_page") return isUrl(input.page) ? { hosts: [hostOf(link(input.page))] } : { files: [String(input.page ?? "").replace(/[?#].*$/, "") || "."] };
  if (name === "use_site") return { hosts: input.page ? [hostOf(/^\s*[a-z][\w+.-]*:\/\//i.test(input.page) ? input.page : `https://${String(input.page).trim()}`)] : [] };
  if (own.has(name)) return {};
  return { text: strings(input) };
}

const own = new Set(["use_skill", "offer_rule", "show_plan", "make_agent", "remember", "forget", "list_tasks", "add_task", "update_task"]);

function hits(a, r, name, input) {
  if (r.how === "ask" && files.includes(name) && !changes.includes(name)) return false;
  if (r.how === "ask" && r.kind === "path" && name === "view_page") return false;
  const { text = [], files: list = [], hosts = [] } = uses(a, name, input || {});
  if (text.some((t) => t && (within(t, r.target) || (r.kind === "path" && within(t, relOf(a, r.target) || r.target))))) return true;
  if (r.kind === "path") return list.some((f) => touches(a, f, r.target));
  return r.kind === "site" && hosts.some((h) => same(h, targetOf(r)));
}

// a search over a whole folder read files that a never rule keeps an agent out of
export function shut(a) {
  const list = forAgent(a).filter((r) => r.kind === "path" && r.how === "never");
  return list.length ? (file) => list.some((r) => touches(a, file, r.target)) : null;
}

// at is the folder a command runs in, and a test runs in a copy of the agent's own
asks({ says: (agent, key) => hit(agent, { name: "fetch_url", input: { url: `https://${key}` } }) });
closes((a, at) => {
  const list = forAgent(a).filter((r) => r.kind === "path" && r.how === "never");
  if (!list.length) return [];
  const out = list.flatMap((r) => spots(a, r.target)).flatMap((s) => [s.full, ...copies(a, s.full)]);
  const home = fs.realpathSync(a.folder);
  const copy = at && !roots(a).some((r) => r.folder === at) && fs.realpathSync(at);
  if (copy) out.push(...out.filter((f) => store.within(home, f)).map((f) => path.join(copy, path.relative(home, f))));
  const loose = list.some((r) => !/[\\/~]/.test(r.target));
  const dirs = loose ? [...roots(a).map((r) => r.folder), ...(copy ? [copy] : [])] : [];
  for (let n = 0; dirs.length && n < 20000; ) {
    const dir = dirs.pop();
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const it of items) {
      n++;
      const full = path.join(dir, it.name);
      if (list.some((r) => r.target.toLowerCase() === it.name.toLowerCase())) out.push(full);
      else if (it.isDirectory() && !["node_modules", ".git"].includes(it.name)) dirs.push(full);
    }
  }
  return out;
});

export function hit(a, { name, input }) {
  const list = forAgent(a).filter((r) => r.kind && r.how !== "go");
  return hows.map((h) => list.find((r) => r.how === h && hits(a, r, name, input))).find(Boolean);
}
