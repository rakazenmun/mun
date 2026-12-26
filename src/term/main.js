import { closed } from "../log.js";
import { read } from "./args.js";
import { boot } from "./boot.js";
import { connect } from "./connect.js";
import { reach } from "./reach.js";
import { models, news, run, undo } from "./run.js";
import { serve, show, stop } from "./stay.js";
import { json, safe } from "./text.js";

const help = `Give an agent a job in the folder you're in:

  mun run "fix the failing test"
  mun run https://github.com/owner/name/issues/42
  mun run - < job.md

It works in this folder. It asks you before it runs a command or touches
anything outside the folder. An issue gets its own branch, so run it
inside your clone.

  -t, --test "npm test"       run this after each turn, on a copy of the
                              folder, and keep going until it passes
      --tries 5               how many times it may fail
      --check name            another model reads the change and sends back
                              what's wrong before the job is done
      --rounds 2              how many times it may read it
  -m, --model name            pick a model
  -k, --key name              pick a key
  -c, --continue              go on from the last job in this folder
  -b, --budget 2              stop when the job has cost this many dollars
      --branch fix/dates      name the branch for an issue
      --old                   start an issue from an older copy of the repo

In scripts nobody can answer, so every ask is denied unless you allow it:

      --allow commands        can also be read, write, web, notes or all
      --allow-command "ls"    allow just this command
      --no-ask                deny asks in a terminal too
      --json                  print one JSON object per line

It ends with 0 when the job is done, 1 when it couldn't finish, 2 when the
command was wrong, 3 when the test or the check didn't pass and 130 when you
stopped it.

Other commands:

  mun           open mun in the browser
  mun models    list the models you can use
  mun undo      put back the files the last job here changed
  mun news      what your agents did since you were last here

mun on another computer:

  mun connect me@homepc    use the mun on that computer from here, over SSH.
                           It starts mun there if it isn't running.
                           SSH's own options go after --, like -- -p 2222
  mun serve                run mun here with no window
      --boot on            start it with this computer from now on, or off
      --at https://name    also answer at this address, behind Tailscale
                           Serve or your own https server
  mun link                 a new link to sign in a browser
  mun stop                 end the mun that runs here`;

export async function main(argv, version) {
  try {
    const { command, words, opts } = read(argv);
    if (opts.version || command === "version") return console.log(`mun ${version}`);
    if (opts.help || command === "help") return console.log(help);
    if (command === "run") return await run(words, opts, version);
    if (command === "models") return await models(version);
    if (command === "undo") return await undo(version);
    if (command === "news") return await news(version, opts);
    if (command === "connect") return await connect(words, version);
    if (command === "serve") return await (opts.boot ? boot(opts.boot, opts) : serve(version, opts));
    if (command === "link") return await show();
    if (command === "stop") return await stop(opts);
    if (command === "reach") return await reach(words, version);
    throw Object.assign(new Error(`mun has no command called ${command}. To give an agent a job, use mun run "${argv.join(" ")}".`), { usage: true });
  } catch (err) {
    console.error(safe(err.message));
    if (argv.includes("--json")) console.log(json({ type: "end", state: "refused", why: err.message }));
    closed(0);
    process.exit(err.usage ? 2 : 1);
  }
}
