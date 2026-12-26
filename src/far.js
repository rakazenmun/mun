import http from "node:http";

const PORT = Number(process.env.MUN_OUT_PORT) || 4747;

export function read(at) {
  const url = URL.canParse(at) ? new URL(at) : null;
  if (!url || url.pathname !== "/" || url.search || url.hash || url.username) throw new Error("Give the address you open mun with, like https://homepc.example.ts.net.");
  if (url.protocol !== "https:") throw new Error("That needs an https address. Without it, anyone on the way could read your sign-in and run commands on this computer.");
  return { host: url.host, origin: url.origin };
}

let side = null;

// the app picks a new port each time and https in front of it needs one that stays
export async function front(at, server) {
  side?.close();
  side?.closeAllConnections();
  side = null;
  if (!at || server.address().port === PORT) return null;
  const next = http.createServer(server.listeners("request")[0]);
  next.keepAliveTimeout = server.keepAliveTimeout;
  await new Promise((done, fail) => next.once("error", (err) => fail(err.code === "EADDRINUSE" ? new Error(`Another program uses port ${PORT}, which mun needs for this. Close it and try again.`) : err)).listen(PORT, "127.0.0.1", done));
  server.once("close", () => next.close());
  return (side = next);
}
