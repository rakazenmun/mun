import { closed, holder, leave as go, lines, oops, tell } from "../log.js";
import { machine, recent } from "../machine.js";
import { claim, wait } from "./door.js";
import { keep } from "./install.js";
import { open } from "../open.js";
import { need, short } from "../parts.js";
import { through, trust } from "../proxy.js";

export async function web(version, { stay = false, at = null } = {}) {
  if (short()) {
    console.error(need);
    process.exit(1);
  }
  const port = Number(process.env.PORT || 4747);

  const broken = (err) => {
    if (err.code === "unread") {
      console.error(err.message);
      process.exit(1);
    }
    console.error(err);
    oops("Start", err);
    closed(0);
    console.error(`\nmun couldn't start. To report it, look over the text below and paste it in a new issue at https://github.com/rakazenmun/mun/issues/new\n\n${machine(version).join("\n")}\n\nmun couldn't start\n${tell(err)}\n\n${recent(lines())}`);
    process.exit(1);
  };

  process.on("unhandledRejection", (err) => {
    console.error(err);
    oops("Unhandled", err);
  });

  let other = null;
  while (!(await claim())) {
    other = holder();
    if (other && !(stay && other.term)) break;
    other = null;
    await wait(1000);
  }
  if (other?.away) {
    console.error(`mun is open on ${other.away} with this same folder. Close it there first.`);
    process.exit(1);
  }
  if (other && stay) {
    console.log("mun is already running here. To end it: mun stop");
    process.exit(0);
  }
  if (other) {
    console.error(other.term ? "A mun job is running in a terminal. Open mun again when it's done." : "mun is already open. Close it first, or type mun link for a link to it.");
    process.exit(1);
  }

  trust();
  through();
  const { home } = await import("../store.js").catch(broken);
  const { start } = await import("../server.js").catch(broken);
  const { leave } = await import("../leave.js").catch(broken);
  const server = await Promise.resolve({ port, at }).then(start).catch((err) => {
    if (err.code !== "EADDRINUSE") return broken(err);
    if (stay && !at && !process.env.PORT) return start({ port: 0 });
    closed(0);
    console.error(`Port ${port} is taken, so mun may already be running. Close it, or set PORT to another number, like ${port + 1}.`);
    process.exit(1);
  });
  for (const s of ["SIGINT", "SIGTERM"]) {
    process.removeAllListeners(s);
    process.once(s, () => leave().finally(() => go(0)));
  }
  keep();
  if (stay) return server;
  const url = `http://localhost:${server.address().port}/?k=${server.token}`;
  console.log(`mun is running at ${url}`);
  console.log(`data lives in ${home}`);

  if (!process.env.MUN_NO_OPEN) open(url);
}
