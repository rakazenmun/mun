import net from "node:net";
import { guard } from "../who.js";

export function relay({ port, to, onmiss = () => {} }) {
  const all = new Set();
  const server = net.createServer((a) => {
    const spot = a.stranger ? null : to();
    if (!spot) return a.destroy(), a.stranger || onmiss();
    const b = net.connect(spot);
    for (const [x, y] of [[a, b], [b, a]]) {
      all.add(x);
      x.setNoDelay(true).pipe(y);
      x.on("error", () => y.destroy()).on("close", () => (all.delete(x), y.destroy()));
    }
  });
  return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => {
    guard(server);
    done({ port: server.address().port, drop: () => all.forEach((s) => s.destroy()), close: () => server.close() });
  }));
}
