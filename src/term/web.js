import { holder, lines, oops, tell } from "../log.js";
import { machine, recent } from "../machine.js";
import { open } from "../open.js";

export async function web(version) {
  const port = Number(process.env.PORT || 4747);

  const broken = (err) => {
    if (err.code === "unread") {
      console.error(err.message);
      process.exit(1);
    }
    console.error(err);
    oops("Start", err);
    console.error(`\nmun couldn't start. To report it, look over the text below and paste it in a new issue at https://github.com/rakazenmun/mun/issues/new\n\n${machine(version).join("\n")}\n\nmun couldn't start\n${tell(err)}\n\n${recent(lines())}`);
    process.exit(1);
  };

  process.on("unhandledRejection", (err) => {
    console.error(err);
    oops("Unhandled", err);
  });

  const other = holder();
  if (other) {
    console.error(other.term ? "A mun job is running in a terminal. Open mun again when it's done." : "mun is already open. Close it first.");
    process.exit(1);
  }

  const { home } = await import("../store.js").catch(broken);
  const { start } = await import("../server.js").catch(broken);
  const server = await Promise.resolve({ port }).then(start).catch((err) => {
    if (err.code !== "EADDRINUSE") return broken(err);
    console.error(`Port ${port} is taken, so mun may already be running. Close it, or set PORT to another number, like ${port + 1}.`);
    process.exit(1);
  });
  const url = `http://localhost:${server.address().port}/?k=${server.token}`;
  console.log(`mun is running at ${url}`);
  console.log(`data lives in ${home}`);

  if (!process.env.MUN_NO_OPEN) open(url);
}
