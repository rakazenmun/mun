#!/usr/bin/env node
import fs from "node:fs";
import { exec } from "node:child_process";
import { lines, oops, other, tell } from "../src/log.js";
import { machine, recent } from "../src/machine.js";

const port = Number(process.env.PORT || 4747);

function broken(err) {
  console.error(err);
  oops("Start", err);
  const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  console.error(`\nmun couldn't start. To report it, look over the text below and paste it in a new issue at https://github.com/rakazenmun/mun/issues/new\n\n${machine(version).join("\n")}\n\nmun couldn't start\n${tell(err)}\n\n${recent(lines())}`);
  process.exit(1);
}

if (other()) {
  console.error("mun is already open. Close it first.");
  process.exit(1);
}

const { home } = await import("../src/store.js").catch(broken);
const { start } = await import("../src/server.js").catch(broken);
const server = await start({ port }).catch((err) => {
  if (err.code !== "EADDRINUSE") return broken(err);
  console.error(`Port ${port} is taken, so mun may already be running. Close it, or set PORT to another number, like ${port + 1}.`);
  process.exit(1);
});
const url = `http://localhost:${server.address().port}/?k=${server.token}`;
console.log(`mun is running at ${url}`);
console.log(`data lives in ${home}`);

if (!process.env.MUN_NO_OPEN) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
  exec(`${cmd} ${url}`, () => {});
}
