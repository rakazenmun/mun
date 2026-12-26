import * as store from "./store.js";
import * as local from "./local.js";
import { clean, send } from "./bus.js";
import { explain } from "./errors.js";
import { provider } from "./providers/index.js";

const going = new Map();

export const pulling = (id, model) => going.get(`${id} ${model}`);

export function pull(id, model) {
  if (pulling(id, model)) return pulling(id, model);
  const key = store.getKey(id);
  const out = (p) => send({ op: "pull", keyId: id, model, ...p });
  const done = (key.local ? local.ready({ install: true }) : Promise.resolve())
    .then(() => provider(key).pull(model, (d) => out({ status: d.status, total: d.total || 0, done: d.completed || 0 })))
    .finally(() => going.delete(`${id} ${model}`))
    .then(() => out({ status: "success", finished: true }))
    .catch((err) => {
      const error = clean(key.local && !local.info().url ? err.message : explain(err, key, model).line);
      out({ status: "failed", finished: true, error });
      throw Object.assign(new Error(error), { app: true, way: key.local ? "local" : "" });
    });
  going.set(`${id} ${model}`, done);
  return done;
}
