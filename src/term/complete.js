import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { flagNames, wrong } from "./args.js";
import { call } from "./door.js";
import { commands } from "./help.js";
import { holder } from "../log.js";

const home = process.env.MUN_HOME || path.join(os.homedir(), ".mun");
const takesName = ["follow", "say", "answer", "diff", "undo", "merge", "stop"];
// some shells run what a completion prints
const plain = /^\w[\w.-]*$/;

function names() {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "agents.json"), "utf8")).map((a) => a.name);
  } catch {
    return [];
  }
}

async function ids() {
  const x = holder();
  if (!x?.port || x.away) return [];
  return (await call(x, "GET", "/api/term/agents").catch(() => ({ asks: [] }))).asks.map((q) => q.id);
}

async function list(words) {
  const now = words.at(-1) || "";
  const [command, ...rest] = words;
  if (words.length < 2) return [...Object.keys(commands), "help"];
  if (command === "help") return rest.length < 2 ? Object.keys(commands) : [];
  if (now.startsWith("-")) return commands[command] ? flagNames(commands[command].takes) : [];
  if (command === "completion") return ["bash", "zsh", "fish", "powershell"];
  if (command === "answer" && rest.length === 2) return ["allow", "always", "deny"];
  if (!takesName.includes(command) || rest.length > 1) return [];
  return [...names(), ...(command === "answer" ? await ids() : [])];
}

export async function complete(words) {
  const now = (words.at(-1) || "").toLowerCase();
  const all = await list(words).catch(() => []);
  for (const w of new Set(all)) if ((plain.test(w) || w.startsWith("--")) && w.toLowerCase().startsWith(now)) console.log(w);
  process.exit(0);
}

const scripts = {
  bash: `_mun() {
  local word
  COMPREPLY=()
  while IFS= read -r word; do COMPREPLY+=("$word"); done < <(mun complete "\${COMP_WORDS[@]:1:COMP_CWORD}" 2>/dev/null)
}
complete -o default -F _mun mun`,
  zsh: `(( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }
_mun() {
  local -a found
  found=("\${(@f)$(mun complete "\${(@)words[2,CURRENT]}" 2>/dev/null)}")
  found=(\${found:#})
  (( $#found )) && compadd -M 'm:{a-zA-Z}={A-Za-z}' -a found || _files
}
compdef _mun mun`,
  fish: `complete -c mun -f -a '(mun complete (commandline -opc)[2..-1] (commandline -ct) 2>/dev/null)'`,
  powershell: `Register-ArgumentCompleter -Native -CommandName mun, mun.cmd -ScriptBlock {
  param($word, $ast, $at)
  $said = @($ast.CommandElements | Select-Object -Skip 1 | ForEach-Object { "$_" })
  if (-not $word) { $said += '""' }
  mun complete @said 2>$null | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
}`,
};

export function completion([shell]) {
  if (!scripts[shell]) throw wrong("Say which shell: mun completion bash, zsh, fish or powershell.");
  console.log(scripts[shell]);
}
