import * as store from "./store.js";
import * as local from "./local.js";
import { clean, send } from "./bus.js";
import { explain } from "./errors.js";
import { provider } from "./providers/index.js";

export function pull(id, model) {
  const key = store.getKey(id);
  const out = (p) => send({ op: "pull", keyId: id, model, ...p });
  return (key.local ? local.ready({ install: true }) : Promise.resolve())
    .then(() => provider(key).pull(model, (d) => out({ status: d.status, total: d.total || 0, done: d.completed || 0 })))
    .then(() => out({ status: "success", finished: true }))
    .catch((err) => {
      const error = clean(key.local && !local.info().url ? err.message : explain(err, key, model).line);
      out({ status: "failed", finished: true, error });
      throw new Error(error);
    });
}
