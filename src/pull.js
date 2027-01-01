import * as store from "./store.js";
import * as local from "./local.js";
import { clean, send } from "./bus.js";
import { explain } from "./errors.js";
import { provider } from "./providers/index.js";

const QUIET = Number(process.env.MUN_PULL_QUIET_MS) || 20000;
const going = new Map();
const shown = new Map();

export const pulling = (id, model) => going.get(`${id} ${model}`);

// a page that opens in the middle of a download still shows it
export const pulls = () => Object.fromEntries([...shown].filter(([id]) => going.has(id)));

export function pull(id, model) {
  if (pulling(id, model)) return pulling(id, model);
  const key = store.getKey(id);
  const name = `${id} ${model}`;
  const out = (p) => {
    const now = { op: "pull", keyId: id, model, ...p };
    shown.set(name, now);
    send(now);
  };
  let last = { total: 0, done: 0 };
  let timer = null;
  let at = "";
  let quiet = false;
  // without internet ollama says nothing for minutes and the bar only stood still
  const lost = () => {
    clearTimeout(timer);
    quiet = true;
    out({ status: "lost", lost: true, ...last });
  };
  const got = (d) => {
    if (d.status === "lost") return lost();
    const here = `${d.status} ${d.completed || 0}`;
    if (here === at && quiet) return;
    if (here !== at) clearTimeout(timer);
    const now = { total: d.total || 0, done: d.completed || 0 };
    if (now.total) last = now;
    if (here !== at && !/verif|writ|remov|success/.test(d.status)) timer = setTimeout(lost, QUIET).unref();
    [at, quiet] = [here, false];
    // it reads the list again after a break, and the bar went back to the start
    out({ status: d.status, ...(d.status === "pulling manifest" ? last : now) });
  };
  out({ status: "starting", ...last });
  const done = (key.local ? local.ready({ install: true }) : Promise.resolve())
    .then(() => provider(key).pull(model, got))
    .finally(() => {
      clearTimeout(timer);
      going.delete(name);
      shown.delete(name);
    })
    .then(() => send({ op: "pull", keyId: id, model, status: "success", finished: true }))
    .catch((err) => {
      const why = explain(err, key, model);
      const error = clean(key.local && !local.info().url ? err.message : `${why.line} ${err.pulling ? why.fix.replace(", then send the message again", "") : ""}`.trim());
      send({ op: "pull", keyId: id, model, status: "failed", finished: true, error });
      throw Object.assign(new Error(error), { app: true, way: key.local ? "local" : "" });
    });
  going.set(name, done);
  return done;
}
