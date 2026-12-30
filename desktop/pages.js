import { app } from "electron";
import { windowFor } from "./view.js";

const lines = new Map();

app.dock?.hide();
app.on("window-all-closed", () => {});
app.on("before-quit", () => app.exit());
process.on("disconnect", () => app.exit());

const say = (m) => process.connected && process.send(m);

const acts = {
  async open({ id, to }) {
    const line = await windowFor(to);
    line.on((method, params, kid) => say({ id, method, params, kid }));
    lines.set(id, line);
  },
  send: ({ id, method, params, kid }) => lines.get(id).send(method, params, kid),
  size: ({ id, w, h }) => lines.get(id)?.size(w, h),
  close({ id }) {
    lines.get(id)?.close();
    lines.delete(id);
  },
};

process.on("message", async ({ n, act, ...m }) => {
  try {
    await app.whenReady();
    say({ n, out: await acts[act](m) });
  } catch (err) {
    say({ n, err: err.message });
  }
});
