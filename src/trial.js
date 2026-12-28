import fs from "node:fs";
import path from "node:path";
import * as box from "./box.js";
import { run, looked } from "./tools.js";
import { copy, clear } from "./copies.js";
import { fork, index } from "./git.js";
import * as wall from "./wall/wall.js";
import { allowed } from "./broker.js";

const LONGEST = Number(process.env.MUN_TEST_LIMIT) || 600000;
const SPOT = "/tmp/mun-test";
let line = Promise.resolve();

const gone = (signal) => new Promise((done) => (signal.aborted ? done() : signal.addEventListener("abort", done, { once: true })));

async function inBox(agent, command, signal, go) {
  const opts = { signal, timeout: LONGEST };
  const made = await box.run(agent, `rm -rf ${SPOT} && cp -a ${box.spotIn(agent)} ${SPOT}`, opts);
  if (signal.aborted) return "stopped\n";
  if (!made.startsWith("exit code 0\n")) throw new Error(`mun couldn't copy the files inside the box. ${made}`);
  go();
  return box.run(agent, `cd ${SPOT} && export HOME=${SPOT}\n${command}`, opts).finally(() => box.tidyGit(agent));
}

async function onHost(agent, command, signal, go, to, saw, held) {
  const stop = () => signal.aborted;
  await wall.online();
  const git = fs.lstatSync(path.join(agent.folder, ".git"), { throwIfNoEntry: false });
  await clear(path.dirname(to));
  await copy(agent.folder, to, { stop });
  if (git?.isDirectory()) await copy(path.join(agent.folder, ".git"), path.join(to, ".git"), { stop });
  else if (git && agent.git && (await fork(agent.folder, to, agent))) await index(to);
  if (signal.aborted) return "stopped\n";
  go();
  const w = wall.up(agent) && !allowed(agent, "command", command, wall.LOOSE) ? wall.build(agent, to, command, { saw }) : null;
  if (held && !w && !wall.up(agent)) throw new Error("The wall went off just now, so mun didn't run it.");
  const said = await run(command, to, signal, agent.full, "", LONGEST, agent.id, w);
  if (w?.who) wall.done(w.who);
  const block = w && wall.stopped(said, w.p);
  return block && !said.startsWith("exit code 0\n") ? `${said}\n[mun] ${wall.told(block)}` : said;
}

export async function trial(agent, command, inside, to, signal, begin, saw = false, held = false) {
  if (inside) await Promise.race([box.ready(), gone(signal)]);
  const before = line;
  let free;
  const rest = (line = new Promise((done) => (free = done)));
  await Promise.race([before, gone(signal)]);
  if (signal.aborted) {
    before.then(free);
    return { state: "stopped" };
  }
  let at = Date.now();
  const go = () => {
    at = Date.now();
    begin(at);
  };
  try {
    const said = await (inside ? inBox : onHost)(agent, command, signal, go, to, saw, held);
    const [how] = said.split("\n", 1);
    const state = how === "exit code 0" ? "pass" : how.startsWith("exit code") ? "fail" : how === "stopped" ? "stopped" : "late";
    return { state, ms: Date.now() - at, how, out: said.slice(how.length + 1), rest };
  } finally {
    const tidy = async () => inside || clear(path.dirname(to));
    if (looked()) looked().then(tidy).then(free);
    else {
      await tidy();
      free();
    }
  }
}
