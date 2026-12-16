#!/usr/bin/env node
import { exec } from "node:child_process";
import { start } from "../src/server.js";
import { home } from "../src/store.js";

const port = Number(process.env.PORT || 4747);
const server = await start({ port }).catch((err) => {
  if (err.code !== "EADDRINUSE") throw err;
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
