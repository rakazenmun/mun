import path from "node:path";
import { leave } from "../log.js";
import { fits, read, wrong } from "./args.js";
import { complete, completion } from "./complete.js";
import { commands, help } from "./help.js";
import { json, safe } from "./text.js";

const mine = { agents: "agents", start: "start", follow: "follow", say: "say", asks: "asks", answer: "answer", diff: "diff", merge: "merge", undo: "back", stop: "halt" };

// the wall is what keeps an agent out, this only stops one that runs without it from trying
const inside = () => !!process.env.MUN_INSIDE && path.resolve(process.env.MUN_HOME || process.env.MUN_INSIDE) === path.resolve(process.env.MUN_INSIDE);

// mun agents | head closes the pipe after a few lines, and that's no error
function ends(err) {
  if (["EPIPE", "EOF"].includes(err.code)) return;
  console.error(`Couldn't write this out: ${err.message}`);
  leave(1);
}

export async function main(argv, version) {
  process.stdout.on("error", ends);
  process.stderr.on("error", () => {});
  try {
    if (inside()) throw new Error("The mun command is for the person who runs mun, not for its agents.");
    if (argv[0] === "complete") return await complete(argv.slice(1));
    const { command, words, opts } = read(argv);
    if (opts.version || command === "version") return console.log(`mun ${version}`);
    const about = command === "help" ? words[0] : opts.help && command;
    if (about && !commands[about]) throw wrong(`mun has no command called ${about}. Run mun help to see them all.`);
    if (opts.help || command === "help") return console.log(about ? commands[about].text : help);
    if (commands[command]) fits(command, opts, commands[command].takes);
    if (command === "completion") return completion(words);
    if (command === "undo" && !words.length) return await (await import("./run.js")).undo(version);
    if (command === "stop" && !words.length) return await (await import("./stay.js")).stop(opts);
    if (mine[command]) return await (await import("./agents.js"))[mine[command]](words, opts, version);
    if (command === "run") return await (await import("./run.js")).run(words, opts, version);
    if (command === "models") return await (await import("./run.js")).models(version);
    if (command === "news") return await (await import("./run.js")).news(version, opts);
    if (command === "connect") return await (await import("./connect.js")).connect(words, version);
    if (command === "serve") return await (opts.boot ? (await import("./boot.js")).boot(opts.boot, opts) : (await import("./stay.js")).serve(version, opts));
    if (command === "link") return await (await import("./stay.js")).show();
    if (command === "reach") return await (await import("./reach.js")).reach(words, version);
    throw wrong(command ? `mun has no command called ${command}. To give an agent a job, use mun run "${argv.join(" ")}".` : "Say which command, or run mun help to see them all.");
  } catch (err) {
    if (err.syscall === "uv_cwd") err.message = "The folder you're in is gone. Go to another one and try again.";
    console.error(safe(err.message));
    if (argv.includes("--json")) console.log(json({ type: "end", state: "refused", why: err.message }));
    await (await import("./door.js")).others();
    leave(err.usage ? 2 : 1);
  }
}
