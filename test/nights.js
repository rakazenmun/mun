import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HOUR = 36e5;
const id = () => crypto.randomBytes(6).toString("hex");
const put = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};

// a mun folder as it looks after a night, so a window can open on it
export function night(home, { agents, hours = 8, projects = [], keys = [{ id: "k", provider: "anthropic", label: "Mock", secret: "mock-key-1" }], cost = 0, chat = [] }) {
  const to = Date.now() - 60000;
  const from = to - hours * HOUR;
  const at = (h) => Math.round(from + h * HOUR);
  const list = [];
  const goals = {};
  const said = [...chat];
  for (const a of agents) {
    const me = { id: id(), keyId: "k", name: a.name, model: "claude-opus-5-5", cheap: "", role: a.role || "", folder: path.join(home, "sandboxes", a.name.toLowerCase()), full: false, think: "off", cap: a.cap || 0, project: a.project || "main", added: 1 };
    const dir = path.join(home, "agents", me.id);
    fs.mkdirSync(me.folder, { recursive: true });
    const events = a.events.map(({ h, ...e }, i) => ({ ...(e.type === "msg" && { from: e.dir === "in" ? "user" : a.name, to: e.dir === "in" ? a.name : "user" }), ...e, n: i + 1, at: at(h), agentId: me.id }));
    for (const e of events) if (e.type === "msg" && e.dir === "out") said.push({ id: id(), from: a.name, to: e.to, text: e.text, hop: 1, at: e.at, room: false, project: me.project });
    put(path.join(dir, "events.jsonl"), events.map((e) => `${JSON.stringify(e)}\n`).join(""));
    const spent = { input: 1000, cached: 0, written: 0, output: 500, cost: a.cost || 0, priced: true, saved: 0, cheap: 0 };
    if (a.events.length) put(path.join(dir, "spend.json"), { total: spent, runs: [] });
    if (a.files) put(path.join(dir, "undo", "changes.json"), a.files.map((f) => ({ id: id(), at: at(f.h ?? 1), tool: "write_file", label: f.path, files: [{ path: path.join(me.folder, f.path), show: f.path, before: f.before ?? null, after: "after".padEnd(64, "0") }] })));
    if (a.budget) put(path.join(dir, "rest.json"), { status: "budget", until: 0, again: true, reply: {} });
    if (a.limit) put(path.join(dir, "rest.json"), { status: "limit", until: Date.now() + a.limit * HOUR, again: true, reply: {} });
    if (a.closed) put(path.join(dir, "working"), "");
    if (a.goal) goals[me.id] = { id: id(), agentId: me.id, command: "npm test", most: 5, try: 5, state: "stop", why: "", at: from, start: 0, round: 0, problems: [], files: [], packs: [], base: {}, deps: {}, last: null, seen: {}, ...a.goal };
    list.push(me);
  }
  for (const w of agents.flatMap((a) => a.warn || [])) said.push({ id: id(), from: "mun", to: "user", hop: 0, room: false, project: "main", ...w, at: at(w.h) });
  put(path.join(home, "agents.json"), list);
  put(path.join(home, "goals.json"), goals);
  put(path.join(home, "keys.json"), keys);
  put(path.join(home, "projects.json"), [{ id: "main", name: "Main", added: 0 }, ...projects]);
  put(path.join(home, "usage.json"), { k: { input: 9e5, cached: 0, output: 4e4, cost, requests: 80 } });
  put(path.join(home, "chat.json"), said.sort((a, b) => a.at - b.at));
  put(path.join(home, "settings.json"), { skipGranite: true });
  put(path.join(home, "catchup.json"), { mark: { from, use: { k: { cost: 0, tokens: 0 } }, who: {} } });
  return { ids: Object.fromEntries(list.map((a) => [a.name, a.id])), from, to };
}

// events
export const you = (h, text, more) => ({ h, type: "msg", dir: "in", text, ...more });
export const says = (h, text, more) => ({ h, type: "msg", dir: "out", text, ...more });
export const ran = (h, command, note = "exit code 0") => ({ h, type: "tool", name: "run_command", label: command, status: "done", note, output: "" });
export const wrote = (h, file) => ({ h, type: "tool", name: "write_file", label: file, status: "done", output: "" });
export const goal = (h, passed, text, more = {}) => ({ h, type: "goal", passed, text, files: [], packs: [], ...more });
export const error = (h, text, more) => ({ h, type: "error", text, ...more });
export const note = (h, text) => ({ h, type: "note", text });

// nights
export const quiet = {
  agents: [
    { name: "Rex", cost: 0.42, files: [{ path: "src/dates.js", before: "b".padEnd(64, "0") }, { path: "test/dates.test.js" }], events: [you(-0.5, "Fix the date bug, daysBetween is off by a lot"), wrote(0.4, "src/dates.js"), says(0.6, "Fixed. It divided by an hour instead of a day."), goal(0.7, true, "npm test passed on try 2 of 5.")] },
    { name: "Mia", cost: 0.1, files: [{ path: "docs/dates.md" }], events: [you(-0.4, "Write a short page about the date functions"), wrote(0.9, "docs/dates.md"), says(1, "I wrote docs/dates.md with both functions and an example for each.")] },
  ],
  cost: 0.52,
};

export const wrong = {
  agents: [
    { name: "Kit", cost: 1.9, files: [{ path: "src/slug.js", before: "b".padEnd(64, "0") }], events: [you(-0.2, "Make slug change every space, not only the first one"), wrote(1, "src/slug.js"), says(2, "Done!"), goal(2.1, false, "npm test hasn't passed. It still fails after 5 tries.")], goal: { state: "stop", why: "It still fails after 5 tries." }, warn: [{ h: 2.1, text: "Kit: npm test hasn't passed. It still fails after 5 tries." }] },
    { name: "Lou", cost: 2, cap: 2, budget: true, files: [{ path: "src/cart.js", before: "b".padEnd(64, "0") }], events: [you(-0.1, "Move the cart to the new price list"), wrote(1.5, "src/cart.js"), note(3, "Stopped: Lou has spent $2.00 of its $2.00 budget. Raise the budget to keep going.")] },
    { name: "Sam", closed: true, events: [you(-0.1, "Update every page to the new header"), ran(4, "npm run build")] },
    { name: "Ivy", cost: 0.3, events: [you(-0.1, "Find out why the shop is slow on phones"), error(0.5, "Anthropic doesn't take this key anymore.", { fix: "Make a new key." })], warn: [{ h: 0.5, text: "Ivy stopped. Anthropic doesn't take this key anymore. Make a new key." }] },
    { name: "Zed", cost: 0.2, files: [{ path: "migrate.sql" }], events: [you(-0.1, "Get the orders table ready for refunds"), wrote(1, "migrate.sql"), says(1.2, "The migration is ready in migrate.sql. The old rows have no refund date. Should I set it to the order date or leave it empty?")] },
    { name: "Rex", cost: 0.4, files: [{ path: "src/dates.js", before: "b".padEnd(64, "0") }], events: [you(-0.5, "Fix the date bug"), says(0.6, "Fixed."), goal(0.7, true, "npm test passed on try 1 of 5.")] },
    { name: "Uma", events: [you(-0.4, "Fix the typo on the about page"), says(0.2, "I fixed the typo on the about page.")] },
    { name: "Ned", events: [] },
  ],
  cost: 4.8,
};

const names = "Ada Bo Cy Dee Eli Fay Gus Hal Ida Jo Kai Lea Max Nia Oz Pam Quin Ray Sue Tom Una Vic Wes Xan Yui Zoe Abe Bea Cal Dot Eve Fin Gia Hank Ines Jax".split(" ");
const jobs = ["Fix the login page on phones", "Write tests for the cart", "Clean up the old payment code", "Translate the help page to Spanish", "Make search ignore accents", "Update the packages and fix what breaks"];

export const busy = {
  hours: 11,
  projects: [{ id: "site", name: "Website", added: 1 }],
  agents: names.map((name, i) => {
    const talk = Array.from({ length: 24 }, (_, k) => (k % 2 ? says(1 + k * 0.3, `Part ${k} is in, over to you.`, { to: names[(i + 1) % names.length] }) : you(0.9 + k * 0.3, `Can you look at part ${k}?`, { from: names[(i + 5) % names.length] })));
    const helper = i % 3 === 2;
    const start = helper ? [] : [you(-0.5, jobs[i % jobs.length]), says(0.4, "Started, more soon.")];
    const files = Array.from({ length: 1 + (i % 9) }, (_, k) => ({ path: `src/${name.toLowerCase()}/part-${k}.js`, h: 1 + k / 10 }));
    const last = helper ? [] : i % 12 === 0 ? [you(9, jobs[i % jobs.length]), says(10, "Half of it works."), goal(10.1, false, "npm test hasn't passed. It failed the same way 3 times.")] : i % 11 === 1 ? [you(9, jobs[i % jobs.length]), says(10, "The page has two designs. Which one do you want?")] : i % 4 === 0 ? [you(9, jobs[i % jobs.length]), says(10, "All of it works now."), goal(10.2, true, "npm test passed on try 1 of 5.")] : [you(9, jobs[i % jobs.length]), says(10, "It's in. I kept the old names, so nothing else had to change.")];
    return { name, project: i % 5 === 4 ? "site" : "main", cost: 0.2 + (i % 7) / 5, files, events: [...start, ...talk, ...last].sort((a, b) => a.h - b.h) };
  }),
  cost: 31.4,
};
