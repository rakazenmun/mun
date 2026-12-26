#!/usr/bin/env node
import fs from "node:fs";

if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error(`mun needs Node 20 or newer and this is ${process.versions.node}. Get it at https://nodejs.org, then run npm install again.`);
  process.exit(1);
}

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const args = process.argv.slice(2);
delete process.env.ELECTRON_RUN_AS_NODE;
if (process.env.APPDIR) await (await import("../desktop/path.js")).fixPath();

if (args.length && args[0] !== "web") await (await import("../src/term/main.js")).main(args, version);
else await (await import("../src/term/web.js")).web(version);
