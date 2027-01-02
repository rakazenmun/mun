import * as store from "../store.js";
import * as agents from "../agent.js";
import * as git from "../git.js";
import * as fix from "./fix.js";
import { warn } from "../agent/router.js";
import { bus, send } from "../bus.js";
import { eachRepo } from "../roots.js";

const told = new Set(store.load("near.json", []));
const timers = new Map();

const branches = () => store.live().filter((a) => !a.race).flatMap((a) => eachRepo(a).filter((x) => x.git).map((x) => ({ id: a.id, name: a.name, project: a.project, spot: x.spot || "", ...x.git })));

// two branches that change the same lines, before one of them is merged
export async function near(id, spot = "") {
  const all = branches();
  const me = all.find((b) => b.id === id && b.spot === spot);
  const others = me ? all.filter((b) => b !== me && b.repo === me.repo && b.base === me.base) : [];
  const mine = others.length && new Set(await git.touched(me));
  if (!mine?.size) return [];
  const out = [];
  for (const b of others) {
    const both = (await git.touched(b)).filter((f) => mine.has(f));
    if (!both.length) continue;
    const { clash } = await fix.meets(me.repo, me.branch, b.branch);
    if (clash.length) out.push({ id: b.id, name: b.name, files: clash[0] === "?" ? both : clash });
  }
  return out;
}

const seen = async (id, spot, g) => ({ ...(await fix.state(id, spot, g.ahead && g.behind)), near: g.ahead ? await near(id, spot) : [] });

const late = new Map();
let turn = 0;

// a big repo with many branches takes a while, and the page gets the rest when it's there
export async function clashes(id, spot = "", g) {
  const key = `${id}/${spot}/${g.ahead}/${g.behind}/${g.commits[0]?.sha}`;
  const had = late.get(key);
  late.delete(key);
  // the late answer can be from before you pressed Fix Conflicts, or from a fix that's gone
  const on = fix.forAgent(id, spot);
  if (had && on) return { fix: fix.view(on), near: had.near };
  if (had && !had.fix) return had;
  const all = seen(id, spot, g).catch(() => ({}));
  const got = await Promise.race([all, new Promise((done) => setTimeout(done, 1000))]);
  if (got) return got;
  // an answer from before another agent's commit said nothing clashed
  const from = turn;
  all.then((x) => (from === turn && late.set(key, x), send({ op: "clash", agentId: id })));
  return { checking: true };
}

const listed = (l) => new Intl.ListFormat("en").format(l.length > 3 ? [...l.slice(0, 3), `${l.length - 3} more`] : l);

async function look(id) {
  const a = agents.get(id);
  if (!a || a.data.race) return;
  for (const x of eachRepo(a.data).filter((x) => x.git)) {
    for (const b of await near(id, x.spot || "")) {
      const key = [x.git.repo, ...[id, b.id].sort()].join(" ");
      if (told.has(key)) continue;
      told.add(key);
      store.save("near.json", [...told].slice(-200));
      warn(a.data.project || "main", `${a.data.name} and ${b.name} are changing the same lines in ${listed(b.files)}. The one you merge second will have conflicts to fix.`, { about: id });
    }
  }
}

bus.on("out", (p) => {
  if (p.op !== "git" || !p.agentId) return;
  turn++;
  late.clear();
  clearTimeout(timers.get(p.agentId));
  timers.set(p.agentId, setTimeout(() => (timers.delete(p.agentId), look(p.agentId).catch(() => {})), 1500).unref());
});
