// more real bugs from mun's own past, small ones with one file to fix, picked by chance and not by how hard they are
// the kept ones are for the last count, so don't read their runs while you work on mun
import { ready } from "./real.js";

export const tried = [
  { id: "no-tokens", fix: "977ca23", test: ["local-edges"], ask: "DeepSeek R1 on Ollama never gets to use its tools. Ollama says the model can't show its tokens, and then mun treats it like a model with no tools at all." },
  { id: "bad-json", fix: "896393c", test: ["carry"], ask: "When a tool call has broken JSON, some tools give a confusing error instead of saying the JSON wasn't valid." },
  { id: "on-it", fix: "cc5001e", test: ["carry"], ask: "When an agent first writes me \"on it\" and then does the work, its real answer at the end never reaches me." },
  { id: "race-link", fix: "05c3bef", test: ["race-attack"], ask: "When I keep a race's result and my folder has a link with the same name as one of its files, the file gets written through the link to a place outside my folder." },
  { id: "gemini-free", fix: "3091e05", test: ["details"], ask: "When I hit Gemini's free limit, mun tells me to add credit. It should treat it as a limit and wait." },
  { id: "card-line", fix: "97a8442", test: ["last"], ask: "After a check ran and I open mun again, the agent's card doesn't show the last thing the agent did anymore." },
  { id: "team-allow", fix: "ee56212", test: ["escape-chat"], ask: "A team file can carry an always allow rule for tool calls written as text. Those rules shouldn't come in with a team file or go out with one." },
  { id: "not-saved", fix: "381e3e0", test: ["saves"], ask: "While mun tries again to save a file after the disk was full, that file already counts as saved. It should stay on the list until it really is." },
  { id: "folder-names", fix: "2465818", test: ["guide-attack"], ask: "A folder with a name that reads like a sentence can pass as mun's own words in the project notes. Folder names should be in quotes there." },
  { id: "after-clear", fix: "864274a", test: ["carry"], ask: "After I clear an agent's chat, it doesn't know which other agents are there anymore." },
  { id: "stopped-early", fix: "f8d22bb", test: ["ends"], ask: "When I press Stop just before a command starts, the command still runs." },
  { id: "card-reopen", fix: "34c0184", test: ["last"], ask: "When I close mun and open it again, the cards don't say what each agent did last." },
].map(ready);

export const kept = [
  { id: "not-offered", fix: "af83296", test: ["escape-chat"], ask: "An agent can call a plugin's tool that was never offered to it. That should be refused." },
  { id: "plan-label", fix: "687f855", test: ["plan"], ask: "The card for a plan should say how many steps the plan has, like \"2 steps\"." },
  { id: "late-page", fix: "cc346e8", test: ["page-late"], ask: "mun stops when the browser it uses for pages answers after that browser is already gone." },
  { id: "where-error", fix: "04da0c6", test: ["report"], ask: "A problem report doesn't say where an error in one of the page's own files under pages/ came from." },
  { id: "codex-emoji", fix: "e07fc4a", test: ["toml"], ask: "An emoji written as a long letter code in a Codex config comes out as the wrong letters." },
  { id: "phone-cut", fix: "d058103", test: ["bridge"], ask: "A long message on my phone just ends in the middle. It should say that it got cut off and that I can open mun to see all of it." },
  { id: "cut-line", fix: "a0c3d57", test: ["who"], ask: "mun goes down when something connects to it and cuts the connection right away." },
  { id: "rewrite-lost", fix: "526cddc", test: ["small"], ask: "When a small model writes over a readme with only its new part, mun should tell it what got lost. It doesn't when the new text is longer than the old one." },
  { id: "account-folder", fix: "5164a47", test: ["accounts"], ask: "I can put an account's sign-in folder inside a folder that one of my agents works in when it's not the agent's first folder. It should be refused, because the agent could read it." },
  { id: "first-commits", fix: "edfa437", test: ["trigger"], ask: "When a repo was empty at the time I added a trigger, its first commits don't start the agent." },
  { id: "file-unsent", fix: "f27966c", test: ["pass-files"], ask: "When one of the files of an agent's message can't go, the whole message isn't sent, but the agent thinks it was. The error should say so and what to do." },
  { id: "model-hint", fix: "e61a16e", test: ["app"], ask: "When a local model isn't downloaded yet, the error's hint doesn't tell me to send the message again after the download, like the other hints do." },
  { id: "rust-built", fix: "97ae033", test: ["packs"], ask: "mun says my tests changed when it was only cargo that built things in its target folder." },
  { id: "box-error", fix: "e169f07", test: ["boxnoise"], ask: "When a program in the box fails, I only see that it ended with an exit code. I want to see the error the program itself wrote." },
].map(ready);

export const bugs = [...tried, ...kept];
