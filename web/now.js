import { app, goalOf, names, short } from "./state.js";
import { esc, doing, left, span } from "./text.js";
import { odd } from "./asks.js";
import { verb } from "./events.js";

const acts = { list_files: "Looking in", read_file: "Reading", search_files: "Searching for", write_file: "Writing", edit_file: "Editing", delete_file: "Deleting", run_command: "Running", fetch_url: "Opening", web_search: "Searching the web for", view_page: "Looking at", use_site: "Browsing", make_agent: "Making", computer: "Using the screen:" };

export const time = (at) => (at ? ` · <span class="time" data-since="${at}"></span>` : "");
const mono = (s) => `<span class="mono">${odd(short(String(s)))}</span>`;

function act(n) {
  if (n.name === "list_files" && (!n.label || n.label === ".")) return "Looking in its folder";
  return n.label ? `${acts[n.name] || `Using ${esc(verb(n.name))}:`} ${mono(n.label)}` : `Using ${esc(verb(n.name))}`;
}

const lines = {
  start: () => "Getting ready",
  line: () => "Waiting for its turn, another agent is using the local model",
  model: (n) => `Waiting for ${mono(n.model)} to ${n.cold ? "load and answer" : "answer"}`,
  answer: (n) => `${mono(n.model)} is answering`,
  tool: act,
  nap: (n) => `Trying again in ${left(n.until)}`,
  sum: () => "Shortening the older part of this chat",
  budget: () => "Waiting for another answer to finish, to stay under the budget",
  app: (n, a) => `${esc(names[a.provider] || "It")} is working`,
};

export function nowLine(a) {
  const s = doing(a);
  if (s === "testing") return `Running the test${time(goalOf(a.id)?.since)}`;
  if (s === "waiting" && app.live?.id === a.id && app.live.site?.yours && !app.requests.some((r) => r.agentId === a.id)) return `Waiting for you to hand back the browser${time(a.since)}`;
  if (s === "waiting") return `Waiting for your answer${time(a.since)}`;
  const n = a.now;
  if (s !== "working" || !lines[n?.kind]) return "";
  return `${lines[n.kind](n, a)}${n.kind === "nap" ? "" : time(n.at)}`;
}

export const slow = (a) => doing(a) === "working" && a.now?.kind === "model" && a.now.near;
export const slowLine = "Free models run on this computer, so the first words can take a few minutes.";
export const failLine = (a) => (doing(a) === "working" && a.fail ? `The last step failed: ${esc(verb(a.fail.name))} ${mono(a.fail.label)}${a.fail.why ? `, ${esc(a.fail.why)}` : ""}` : "");

const drawn = new WeakMap();

// the clock changes the page every second, so what was drawn is kept here to compare
export function put(box, html) {
  if (drawn.get(box) === html) return false;
  drawn.set(box, html);
  box.innerHTML = html;
  box.hidden = !html;
  tick(box);
  return true;
}

export function tick(root = document) {
  for (const el of root.querySelectorAll("[data-since]")) el.textContent = span(Date.now() - el.dataset.since);
}
