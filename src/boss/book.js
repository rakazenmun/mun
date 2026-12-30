import * as store from "../store.js";
import { send } from "../bus.js";

const file = "boss.json";
const KEPT = 60;
export const book = store.load(file, { jobs: [], waits: [], told: [] });

export const open = ["later", "on", "asks", "stuck", "stopped"];
export const busy = ["later", "on"];

export const byId = (id) => book.jobs.find((j) => j.id === id);
export const jobOf = (agentId) => book.jobs.findLast((j) => j.agentId === agentId && open.includes(j.state));

const pub = ({ keyId, model, think, cap, own, where, was, ...j }) => ({ ...j, text: j.text.slice(0, 300), said: j.said?.slice(0, 1500) });
export const view = () => book.jobs.map(pub);

export function save(...jobs) {
  const old = book.jobs.filter((j) => !busy.includes(j.state) && !book.waits.some((w) => w.jobs.includes(j.id)) && !book.jobs.some((x) => x.state === "later" && x.after.includes(j.id)));
  const drop = new Set(old.slice(0, Math.max(0, book.jobs.length - KEPT)));
  if (drop.size) book.jobs = book.jobs.filter((j) => !drop.has(j));
  store.save(file, book);
  if (jobs.length) send({ op: "boss-jobs", jobs: jobs.map(pub) });
}

export function empty() {
  Object.assign(book, { jobs: [], waits: [], told: [] });
  save();
}
