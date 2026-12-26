// real changes from mun's own past, each with one bug planted in the lines it changed
// needs the whole git history, so run git fetch --unshallow after a shallow clone
import path from "node:path";
import { execFileSync } from "node:child_process";
import { diff } from "../src/diff.js";

const repo = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const git = (...args) => execFileSync("git", args, { cwd: repo, maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] }).toString();
const show = (at, file) => {
  try {
    return git("show", `${at}:${file}`);
  } catch {
    return "";
  }
};

const planted = [
  { id: "twice", fix: "1fe8d1f", ask: "When GitHub sends the same webhook again, the agent gets the job twice. The same delivery should only count once within a day.", file: "src/trigger.js", old: "at > Date.now() - 864e5", now: "at < Date.now() - 864e5", bug: "keeps only deliveries older than a day, so a repeat isn't seen" },
  { id: "helper-cap", fix: "b3566f3", ask: "I gave an agent a $2 budget, but the helper agent it made has no budget at all. A helper should get the same cap as the agent that made it.", file: "src/agent.js", old: "cap: r.data.cap,", now: "cap: r.spend.total.cost,", bug: "gives the helper what the maker has spent, not its cap" },
  { id: "retry", fix: "30d0cd2", ask: "When I press Retry on an old error after the agent has already finished its answer, the whole finished chat is sent to the model again. Retry should do nothing then.", file: "src/agent.js", old: "(!last || mine(last))", now: "(last && !mine(last))", bug: "the check is upside down, so a finished chat is still sent" },
  { id: "mcp-secrets", fix: "c1cc7ab", ask: "Tokens I put in an MCP server's env or headers show up in the chat and in shared runs. They should be hidden like API keys are.", file: "src/mcp.js", old: "Object.entries(s.env || {})) if (secretish.test(k)) out.push(v)", now: "Object.entries(s.env || {})) if (secretish.test(k)) out.push(k)", bug: "hides the name of the env variable, not its value" },
  { id: "plugin-secrets", fix: "f88fad5", ask: "When I replace a plugin with one from another place that has the same id, the new one gets the secrets I saved for the old one. They should be dropped when the source changes.", file: "src/plugins.js", old: "was.from !== s.from", now: "was.from === s.from", bug: "drops the secrets on a normal update and keeps them when the source changed" },
  { id: "day-name", fix: "3d09ddf", ask: "Files I save from mun are named after the UTC day, so in the evening they get tomorrow's date. Name them after the day it is here.", file: "web/text.js", old: 'toLocaleDateString("sv")', now: 'toLocaleTimeString("sv")', bug: "gives the time, not the day" },
  { id: "crlf", fix: "a2dae15", ask: "When an agent edits a file with Windows line breaks, the new lines get Unix line breaks and the edit often doesn't find the text. Keep the file's own line breaks.", file: "src/tools.js", old: "text.split(old).join(now)", now: "text.split(old).join(input.new)", bug: "with all on, the new text keeps Unix line breaks" },
  { id: "excel", fix: "e04737c", ask: "When a row in an Excel file has empty cells, the values after them move to the left. Keep every value in its own column.", file: "src/docs.js", old: "c.charCodeAt(0) - 64, 0) - 1;", now: "c.charCodeAt(0) - 64, 0);", bug: "every cell lands one column too far right" },
  { id: "schedule", fix: "11fde01", ask: "If one scheduled run fails to start, the other ones that are due don't start. Run all of them, then report the error. Also put a schedule back on time after the computer's clock was wrong.", file: "src/schedule.js", old: "      failed ||= err;\n", now: "      failed ||= err;\n      break;\n", bug: "stops at the first one that fails" },
  { id: "unpack", fix: "347a272", ask: "Don't read web pages over 32 MB, and stop when a document unpacks to more than 100 MB in total.", file: "src/docs.js", old: "        left -= data.length;\n", now: "", bug: "100 MB counts for each part, not in total" },
  { id: "never-search", fix: "e06e838", ask: "search_files still shows lines from files that one of my never rules keeps an agent out of. Leave those files out of the search and say so.", file: "src/tools.js", old: "if (shut?.(show))", now: "if (shut?.(it.name))", bug: "checks only the file's name, so a rule on a path in a subfolder is missed" },
  { id: "race-keep", fix: "da2a596", ask: "In a race, a copy's files can still change after I looked at them and before I press keep. Then refuse, show the new state, and keep nothing.", file: "src/race.js", old: "    if ((got.files.length || got.dirs.length) && sum(r, l, got) !== l.sum) {\n      show(r, l, got);\n", now: "    show(r, l, got);\n    if ((got.files.length || got.dirs.length) && sum(r, l, got) !== l.sum) {\n", bug: "show sets the new sum before the two are compared, so it never refuses" },
  { id: "time-out", fix: "3ec55ae", ask: "When a command in the box prints a lot, keep the start and the end of it. When it's stopped after its time limit, say so.", file: "src/box.js", old: "      late = true;\n      stop();\n", now: "      late = true;\n", bug: "the command is never stopped when its time is up" },
  { id: "download", fix: "a14b8a1", ask: "A model download that drops should try again and carry on. Give up only after 8 tries in a row that got nothing new.", file: "src/providers/ollama.js", old: "sum() > had ? 0 : misses + 1", now: "sum() > had ? misses + 1 : 0", bug: "counts the tries that made progress and never gives up when stuck" },
  { id: "links", fix: "4100ef6", ask: "An agent can write outside its folder through a link that points to a file that doesn't exist yet. Follow such links before deciding a path is inside the folder.", file: "src/store.js", old: 'rel !== ".." && !rel.startsWith(".." + path.sep)', now: 'rel !== ".." || !rel.startsWith(".." + path.sep)', bug: "a path outside the folder counts as inside" },
  { id: "send-files", fix: "374ccfc", ask: "Let agents send files with a message, up to 10 at a time. Only files from the agent's own folder may be sent.", file: "src/tools.js", old: "    if (!spot.inside) throw new Error(`${p} is outside your folder. You can only send files from your own folder, so copy it in first.`);\n", now: "", bug: "a file from outside the folder can be sent" },
  { id: "undo-mode", fix: "9c708df", ask: "Undoing a change to a script makes it stop running, because it loses its file mode. Keep the mode. Also add a way to land a set of files as one change.", file: "src/undo.js", old: "      const mode = f.mode ?? fs.lstatSync(f.path, { throwIfNoEntry: false })?.mode ?? 0o644;\n      fs.rmSync(f.path, { force: true });\n", now: "      fs.rmSync(f.path, { force: true });\n      const mode = f.mode ?? fs.lstatSync(f.path, { throwIfNoEntry: false })?.mode ?? 0o644;\n", bug: "reads the mode after the file was removed, so it's always 0o644" },
  { id: "talk-limit", fix: "c15811f", ask: "Agents that name each other can keep waking each other forever. Stop them at the hop limit and at the talk limit, until I post again.", file: "src/agent.js", old: "talk[project] > MAX_TALK ? []", now: "talk[project] < MAX_TALK ? []", bug: "nobody is woken before the limit and everybody after it" },
  { id: "tables", fix: "5eeddfa", ask: "Show markdown tables in messages as real tables. They can be wide, and a row can have fewer cells than the header.", file: "web/md.js", old: 'td("td", r[i] ?? "", i)', now: 'td("td", r[i], i)', bug: "a short row gives undefined" },
  { id: "outline", fix: "12d1e45", ask: "When an agent reads a long file without line numbers, show where its functions and classes start instead of the first lines.", file: "src/tools.js", old: "text: `${i + 1}: ${l.slice(0, 120)", now: "text: `${i}: ${l.slice(0, 120)", bug: "every line number is one too low" },
  { id: "big-files", fix: "f45abb5", ask: "search_files skips files over 2 MB without a word. Say which ones it left out.", file: "src/tools.js", old: "      if (big && !data.includes(0) && !docs.isDoc(f.show)) wide.push(f.show);\n      if (big) continue;\n", now: "      if (big) continue;\n      if (big && !data.includes(0) && !docs.isDoc(f.show)) wide.push(f.show);\n", bug: "skips the file before it's put on the list, so nothing is said" },
];

export const cases = planted.map((c) => {
  const names = git("show", "--name-only", "--format=", c.fix, "--", "src", "web").trim().split("\n");
  return {
    ...c,
    files(bad, near) {
      return names.map((path) => {
        let after = show(c.fix, path);
        if (bad && path === c.file) {
          if (after.split(c.old).length !== 2) throw new Error(`The bug no longer fits ${path}: ${c.id}`);
          after = after.replace(c.old, () => c.now);
        }
        const before = show(`${c.fix}^`, path);
        return { path, how: before ? "edit" : "add", lines: diff(before, after, near) };
      });
    },
    // where the planted lines are in the file, to see if an answer points at them
    spot() {
      const after = show(c.fix, c.file).replace(c.old, () => c.now);
      const from = show(c.fix, c.file).slice(0, show(c.fix, c.file).indexOf(c.old)).split("\n").length;
      return { file: c.file, from: from - 2, to: from + c.now.split("\n").length + 1, lines: after.split("\n").length };
    },
  };
});
