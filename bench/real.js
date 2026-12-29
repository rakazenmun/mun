// real bugs from mun's own past, each with the test that came with its fix
// needs the whole git history, so run git fetch --unshallow after a shallow clone
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const repo = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const git = (args, opts) => execFileSync("git", args, { cwd: repo, maxBuffer: 1e9, ...opts });

export const bugs = [
  { id: "lines", fix: "971b44a", test: ["edit"], ask: "write_file says one line too many. A file with two lines that ends with a line break shows up as 3 lines." },
  { id: "restart", fix: "3d02620", test: ["restart"], ask: "After mun restarts, new events of an agent sometimes get numbers that older events already have, so they replace them." },
  { id: "twice", fix: "1fe8d1f", test: ["trigger"], ask: "When GitHub sends the same webhook again, the agent gets the job twice. The same delivery should only count once within a day." },
  { id: "helper-cap", fix: "b3566f3", test: ["budget"], ask: "I gave an agent a $2 budget, but the helper agent it made has no budget at all. A helper should get the same cap as the agent that made it." },
  { id: "answers", fix: "2c64c2e", test: ["comments"], ask: "Comments I leave on an agent's changes don't always get their answers. Some ways an agent writes its answer aren't read, and comments stay open after the chat is cleared." },
  { id: "retry", fix: "30d0cd2", test: ["history", "long"], ask: "When I press Retry on an old error after the agent has already finished its answer, the whole finished chat is sent to the model again. Retry should do nothing then." },
  { id: "dot-git", fix: "8c49714", test: ["race-attack"], ask: "In a race, a copy can still land a .git folder in my folder when its name is spelled another way, like .GIT, git~1 or .git with an invisible character in it." },
  { id: "mcp-secrets", fix: "c1cc7ab", test: ["mcp"], ask: "Tokens I put in an MCP server's env or headers show up in the chat and in shared runs. They should be hidden like API keys are." },
  { id: "plugin-secrets", fix: "f88fad5", test: ["plugins"], ask: "When I replace a plugin with one from another place that has the same id, the new one gets the secrets I saved for the old one. They should be dropped when the source changes." },
  { id: "share-keys", fix: "62ed28b", test: ["share"], ask: "A shared run still shows keys mun doesn't know about, like Hugging Face, GitLab or Stripe keys, bearer tokens, JWTs, private key blocks and FOO_API_KEY=... in a command." },
  { id: "debate-line", fix: "8a9397a", test: ["debate"], ask: "Sometimes a debate turn ends with a stray line like \"send_message to user\". That line shouldn't be part of what the agent said." },
  { id: "helper-job", fix: "e18a2a3", test: ["plan"], ask: "When an agent makes a helper without a job, the helper gets \"undefined\" as its first message. It should be refused with an error that says what's missing." },
  { id: "local-model", fix: "ac88c1c", test: ["app"], ask: "When a built-in local model isn't downloaded yet, the error tells people to run ollama pull. It should point them to Local Models instead." },
  { id: "plugin-twin", fix: "1e6995e", test: ["plugins"], ask: "When I add a plugin with the same id as one I have but from somewhere else, nothing tells me it comes from another place. The check before the install should give the old source." },
].map((b) => ready(b));

export function ready(b) {
  return { ...b, command: `node --test ${b.test.map((t) => `test/${t}.test.js`).join(" ")}`, setup: (folder) => setup(b, folder), check: (folder) => tests(b, folder) };
}

function unpack(at, folder, list = []) {
  execFileSync("tar", ["-x", "-C", folder], { input: git(["archive", "--format=tar", at, ...list]) });
}

function tests(b, folder) {
  unpack(b.fix, folder, git(["show", "--name-only", "--format=", b.fix, "--", "test"]).toString().trim().split("\n"));
}

// a link to them would point out of the folder, and mun's walls close that
function modules(from, to) {
  fs.mkdirSync(to);
  for (const it of fs.readdirSync(from, { withFileTypes: true })) {
    const [a, b] = [path.join(from, it.name), path.join(to, it.name)];
    if (it.isDirectory()) modules(a, b);
    else if (it.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), b);
    else fs.linkSync(a, b);
  }
}

// the fix can't be in reach, so the folder gets a new git history with one commit
function setup(b, folder) {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  unpack(`${b.fix}^`, folder);
  tests(b, folder);
  modules(process.env.BENCH_MODULES || path.join(repo, "node_modules"), path.join(folder, "node_modules"));
  const own = { cwd: folder, stdio: "ignore" };
  execFileSync("git", ["init", "-q"], own);
  execFileSync("git", ["add", "-A"], own);
  execFileSync("git", ["-c", "user.name=me", "-c", "user.email=me@example.com", "commit", "-qm", "start"], own);
}
