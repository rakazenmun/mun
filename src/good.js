import * as store from "./store.js";
import { tried, on } from "./tried.js";
import { called, left, list } from "./picks.js";

export const kinds = { coding: "coding", tools: "files and commands", chat: "chat", router: "routing" };

const code = /[\w-]\.(?:[cm]?[jt]sx?|vue|svelte|py|sh|bash|ps1|rb|php|pl|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|lua|luau|html?|css|scss|sql|r|dart|ex|exs|zig)\b(?!\.\w)/i;
const change = /\b(?:make|create|write|add|change|replace|edit|fix|update|rename|move|delete|remove|convert|build|implement|refactor|finish|solve|correct|handle|swap|speed up|port|optimi[sz]e|debug|clean|rewrite|test)\b/i;
const program = /\b(?:code|script|function|method|class|component|web ?page|website|web ?site|app|program|game|api|endpoint|regex|(?:unit|failing|broken) tests?|test suite|bug|stack trace|traceback|TypeError|ReferenceError|SyntaxError|NullPointer\w*|exception|compile[sr]?|lint(?:er)?|typescript|javascript|python|html|css|react|sql query|algorithm)\b/i;
const files = /[\w-]\.(?:csv|tsv|log|txt|md|json|jsonl|ya?ml|toml|ini|cfg|conf|xml|pdf|docx?|xlsx?|png|jpe?g|svg|zip|env)\b(?!\.\w)|\b(?:files?|folders?|director(?:y|ies)|repo(?:sitory)?|readme)\b/i;
const doing = /\b(?:run|install|download|search the web|look (?:it )?up|web search|google|fetch|open https?|command|terminal|shell|remember (?:that|this|my)|make a note|task for|on the board|put a task|git (?:status|log|commit|push|pull|diff|clone)|installed on|this computer|your screen)\b|https?:\/\//i;

export function kindOf(ask) {
  const text = String(ask || "").replace(/^ *>.*$/gm, "").replace(/https?:\/\/\S+/g, (u) => ` ${u.split("/").slice(0, 3).join("/")} `);
  if ((code.test(text) || program.test(text)) && change.test(text)) return "coding";
  if (files.test(text) || doing.test(text)) return "tools";
  return "chat";
}

// the boss only hands work out with its tools, whatever the work is
export const jobOf = (r, ask) => (r.data.boss ? "tools" : kindOf(ask));

// "make it faster" after a coding job is still that job, and a model that only codes was kept from it
export const goesOn = (model, before, kind) => (kind === "chat" && before === "coding" && !can(model, "chat") && can(model, "coding") ? "coding" : kind);

const codeFile = (p) => code.test(String(p || "").trim());
const talk = new Set(["send_message", "remember", "forget"]);

// a job that only turned out to be coding once the model reached for a code file
export function kindOfCall({ name, input }) {
  if (["write_file", "edit_file"].includes(name) && codeFile(input?.path)) return "coding";
  return talk.has(name) ? "chat" : "tools";
}

export const plain = (model) => String(model || "").replace(/:latest$/, "");
export const score = (model) => tried[plain(model)] || null;
export const free = () => !!store.settings().developer;
export const can = (model, kind) => (score(model) ? score(model).good.includes(kind) : !left(plain(model)));

// qwen 3.5 4b gets code right only when it thinks first, and is twice as fast at the rest without
export const level = (a, kind) => (a.think === "off" && !process.env.MUN_AS_SET && store.getKey(a.keyId)?.provider === "ollama" && score(a.model)?.thinks?.[kind]) || a.think || "medium";

export const talks = ({ keyId, model }) => store.getKey(keyId)?.provider === "ollama" && !free() && !can(model, "tools") && !can(model, "coding");

export function no(model, kind) {
  return Object.assign(new Error(`${called(model)} gets ${kinds[kind]} wrong too often, so mun won't use it here.`), { app: true, fix: "Pick another model, or turn on Developer Mode in Settings.", way: "developer", kind });
}

// only models mun tested itself are held back. one it never tried runs, with a note on its page
export function check(key, model, kind) {
  if (key?.provider !== "ollama" || free() || can(model, kind)) return;
  throw no(model, kind);
}

const mean = (list) => list.reduce((t, n) => t + n, 0) / list.length;
export const pace = (m, ks = m.good) => mean(ks.map((k) => m.secs[k]));

// how many times as fast b is at the kinds both get right
export function times(a, b) {
  const both = a.good.filter((k) => b.good.includes(k));
  return both.length ? pace(a, both) / pace(b, both) : 0;
}

const share = (s) => Object.values(s.score).reduce((t, [n, of]) => t + n / of, 0);
const sort = (all) => all.sort((a, b) => share(score(b.tag)) - share(score(a.tag)) || pace(score(a.tag)) - pace(score(b.tag)));
const does = (model, kind) => list().filter((m) => m.tag !== model && score(m.tag)?.good.includes(kind));

export function why(key, model, kind) {
  try {
    check(key, model, kind);
  } catch (err) {
    return `${err.message} ${err.fix}`;
  }
}

// those that do the same kind of job in clearly less memory, the best first
export function smaller(model, kind, size = 0) {
  const own = score(model)?.mem;
  return sort(does(model, kind).filter((m) => (own ? score(m.tag).mem < own * 0.85 : score(m.tag).size < size * 0.85)));
}

// those that get this kind right and fit
export const instead = (model, kind, most) => sort(does(model, kind).filter((m) => score(m.tag).mem <= most));

export { on };
