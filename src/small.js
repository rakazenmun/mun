import path from "node:path";

// local models only, a paid one never needs these and would pay for the words
const code = /\.(?:[cm]?js|py|sh|rb|php|pl)$/i;
const sums = /\b(?:sort\w*|sum\w*|add(?:ed|ing)? up|total\w*|count\w*|how many|average|mean|median|most|least|largest|smallest|highest|lowest|unique|duplicates?|(?:more than )?once|alphabetical\w*|cheapest|order(?:ed)? by|rank\w*)\b/i;
const data = /\.(?:csv|tsv|log|txt|json|jsonl|ndjson)$/i;
const later = /\b(?:I(?:['’]?m| am) (?:now |currently )?(?!done|missing|having)\w+ing|I['’]?ll|I will|I['’]?m going to|let me|let['’]?s|would you like me to|like me to|shall I|should I|want me to|to proceed)\b|^\s*(?:okay, |sure[,!] )?(?:now )?(?!(?:no|some|any|every)thing|during|according|regarding|assuming|string)\w+ing /i;
const names = /(?<![\w/@.:-])(?:[\w-]+\/)*[\w-]+\.(?:[cm]?[jt]sx?|py|sh|rb|php|html?|css|json|csv|tsv|txt|md|ya?ml|toml|ini|sql|xml|svg)\b(?!\.\w)/gi;
const saves = /(?<!\b(?:do|did|can't|don't) you |\bI )\b(?:remember|keep in mind|make a note|note down)\s+(?:that|this|my|the|to|I|we|it|for)\b|\bdon['’]?t forget\s+(?:that|my|I|we)\b/i;
const opens = /^[^\n]{0,30}\b(?:open|show|start|launch|turn on)\b[^\n]{0,20}\b(?:screen|desktop)\b[^\n]{0,25}$/i;
const tells = /\b(?:read|tell|show|explain|summar\w+|describe|say|find|look|check|list|count|compare|review)\b/i;
const wonders = /^\s*(?:which|what|where|when|who|how (?:many|much|long|big|old)|is|are|does|has|have)\b[^]*\?\s*$/i;
const acts = /\b(?:make|create|write|add|change|replace|edit|fix|update|rename|move|copy|delete|remove|sort|convert|build|put|save|run|test|format|translate|clean|tidy|split|merge|turn|set|rewrite|insert|append|start|install|do|use|implement|refactor|extract|generate|draft|finish|solve|correct|handle|drop|swap|reverse|increase|decrease|bump|upgrade|log|print|export|import|combine)\b/i;
const SHOWN = 12000;
const MOST = 5;

const chatter = /^\W*(?:(?:hi+|hey+|hello|yo|sup|thanks?|thank you|thx|ty|bye|good (?:morning|night|evening|afternoon|job))\b[^\n]{0,15}|(?:ok(?:ay)?|cool|nice|great|perfect)\W*(?:thanks?|thank you|thx)?\W*)$/i;

const greeting = /^\W*(?:hi+|hey+|hello|yo|sup|thanks?|thank you|thx|ty|bye|good (?:morning|night|evening|afternoon))(?:\s+(?:there|all|everyone|everybody|guys|team|again|so much|a lot))?\W*$/i;
export const greeted = (help, name) => greeting.test(help.ask.replaceAll("@", "").replace(new RegExp(`\\b${name.replace(/\W/g, "\\$&")}\\b`, "i"), ""));

export const kit = () => ({ seen: new Set(), ran: "", ask: "", turn: blank() });

const blank = () => ({ wrote: new Map(), missed: new Map(), steps: new Map(), failed: "", left: null, tripped: false, looked: false, counted: false, told: new Set(), idles: 0, touched: "", away: "", noted: false, last: "", again: 0, held: false });

export function begin(help, ask) {
  help.ask = String(ask || "");
  help.turn = blank();
}

// repairs
const strict = /\.(?:[cm]?[jt]sx?|py|html?|css|json|rb|php|java|go|rs|c|cpp|h|cs)$/i;
// it's has a quote that starts no string
const strings = /"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|(?<!\w)[bfru]{0,2}'(?:\\.|[^'\\])*'(?!\w)/gi;
const single = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;

const open = (s) => s.replace(/\\(r\\n|n|t|"|\\)/g, (m, c) => ({ "r\\n": "\n", n: "\n", t: "\t", '"': '"', "\\": "\\" })[c]);

// some write every line break as a backslash and an n, so the file came out as one long line
export function unfold(text, file = "") {
  if (strict.test(file)) text = text.split("\n").map((l) => (l.includes('\\"') && l.replace(single, "").includes('\\"') && !l.includes("\\n") ? l.replaceAll('\\"', '"') : l)).join("\n");
  if (/\n./.test(text) || !text.includes("\\n")) return text;
  return text.replace(strings, "").includes("\\n") ? open(text) : text;
}

// qwen small means its own folder with / and its own src with /src
export function rooted(call, real, mine) {
  const p = call.input?.path;
  if (typeof p !== "string" || !/^[\\/](?![\\/])/.test(p.trim())) return;
  const bare = p.trim().replace(/^[\\/]+/, "");
  const [top] = bare.split(/[\\/]/);
  if (top && !real(`/${top}`) && mine(top)) call.input.path = bare;
}

const worn = (l) => l.replace(/\\(?=["'`])/g, "").replace(/["'`]/g, '"').replace(/[\s;]+/g, "");
const deep = (l) => /^[ \t]*/.exec(l)[0];

// new held lines the file already has around old, so they came out twice
export function overlap(text, old, now) {
  const at = text.indexOf(old);
  const lines = text.split("\n");
  const a = text.slice(0, at).split("\n").length - 1;
  const b = a + old.split("\n").length - 1;
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const close = text.indexOf("\n", at + old.length);
  const to = close < 0 ? text.length : close;
  const fresh = (text.slice(from, at) + now.replace(/\s+$/, "") + text.slice(at + old.length, to)).split("\n");
  const seen = lines.map(worn);
  const got = fresh.map(worn);
  const had = seen.slice(a, b + 1);
  const twice = (n, x, y) => {
    for (; n > 0; n--) {
      const part = got.slice(...x(n));
      if (part.some((l) => l.length > 5 && !had.includes(l)) && part.join("\n") === seen.slice(...y(n)).join("\n")) return n;
    }
    return 0;
  };
  const most = Math.min(got.length - 1, 60);
  const pre = twice(Math.min(most, a), (n) => [0, n], (n) => [a - n, a]);
  const post = twice(Math.min(most - pre, lines.length - 1 - b), (n) => [got.length - n], (n) => [b + 1, b + 1 + n]);
  return pre || post ? { old: text.slice(from, to), now: fresh.slice(pre, fresh.length - post).join("\n") } : { old, now };
}

export const common = new Set("the and was were are not for with that this from but has have had you your its it's into when then than can will all any".split(" "));

const numbered = (s) => s.split("\n").every((l) => /^\s*\d+:(?: |$)/.test(l));
const bared = (s) => s.split("\n").map((l) => l.replace(/^\s*\d+:(?: |$)/, "")).join("\n");
// it copied the line numbers of a search along with the lines
export const unnumber = (text, old, now) => (!text.includes(old) && numbered(old) ? { old: bared(old), new: numbered(now) ? bared(now) : now } : {});

// small models get the quotes or the spaces wrong and then send the same edit until their steps run out
export function loose(text, old, now) {
  const lines = text.split("\n");
  const want = old.replace(/^\s*\n|\s+$/g, "").split("\n");
  const plain = want.map(worn);
  if (!plain.some((l) => l.length > 5)) return null;
  const seen = lines.map(worn);
  const at = seen.flatMap((_, i) => (plain.every((w, k) => seen[i + k] === w) ? [i] : []));
  if (at.length !== 1) return null;
  const part = lines.slice(at[0], at[0] + want.length);
  const [has, gave] = [deep(part[0]), deep(want[0])];
  const add = has.startsWith(gave) ? has.slice(gave.length) : "";
  const fresh = now.replace(/^\s*\n|\s+$/g, "").split("\n").map((l) => (l && add ? add + l : l)).join("\n");
  return { old: part.join("\n"), now: fresh };
}

// old left empty meant the whole file, or one more part at its end
export function whole(show, text, now) {
  const has = text.split("\n").map(worn).filter((l) => l.length > 3);
  const got = new Set(now.split("\n").map(worn));
  if (!has.length || has.filter((l) => got.has(l)).length * 2 >= has.length) return now;
  return /\.(?:md|txt)$/i.test(show) ? `${text.replace(/\s*$/, "")}\n\n${now.replace(/^\s*\n/, "")}` : null;
}

export function again(help, spot, text, why, tip = "", now = "") {
  if (now.trim().length > 8 && text.includes(now.trim())) return `${why} ${spot.show} already has the text in new, so that change is in. Go on with the next step.`;
  const n = (help.turn.missed.get(spot.show) || 0) + 1;
  help.turn.missed.set(spot.show, n);
  if ((n < 2 && tip && help.seen.has(spot.full)) || text.length > 8000) return `${why} ${tip}`.trim();
  help.seen.add(spot.full);
  return `${why} This is all of ${spot.show} right now:\n${text}\n\nIf your change isn't in it yet, call write_file with the whole new text of ${spot.show}.`;
}

// a rename across files stopped after the first line of each
export function swapped(help, old, now) {
  const words = (s) => new Set(s.match(/[\p{L}_$][\p{L}\p{N}_$]{3,}/gu) || []);
  const [a, b] = [words(old), words(now)];
  const gone = [...a].filter((w) => !b.has(w) && help.ask.includes(w));
  const next = [...b].find((w) => !a.has(w) && help.ask.includes(w));
  return gone.length === 1 && next ? [gone[0], next] : null;
}

// one by one a small model lost track of which files it had done
export function rest(help, [word, next], { all, text }) {
  const how = all > 1 ? `To change them all in one call, use edit_file with ${JSON.stringify({ path: "*", old: word, new: next })}` : "";
  const left = all && text.length < 3000 ? `${word} is still in ${all === 1 ? "this line" : "these lines"}:\n${text}${how && `\n${how}`}` : "";
  help.turn.left = !left ? null : { word, text: left, files: text.split("\n").filter((l) => l && !/^\d+: /.test(l)) };
  return left && `\n\n${left}\nIf the user wants ${all === 1 ? "it" : "them"} changed too, do that next.`;
}

export function around(text, at, size) {
  const lines = text.split("\n");
  const from = text.slice(0, at).split("\n").length - 1;
  const to = from + text.slice(at, at + size).split("\n").length;
  const a = Math.max(0, from - 3);
  const b = Math.min(lines.length, to + 3);
  if (b - a > 40) return "";
  return `\n${a || b < lines.length ? `Lines ${a + 1} to ${b} are` : "The file is"} now:\n${lines.slice(a, b).join("\n")}`;
}

// it wrote a file again for one small change and left out the rest
export function dropped(show, was, now) {
  const real = (s) => s.split("\n").filter((l) => /[\p{L}\p{N}]/u.test(l));
  const bare = (l) => l.trim().replace(/[;,]$/, "");
  const all = real(was);
  const has = new Set(real(now).map(bare));
  const gone = all.filter((l) => !has.has(bare(l)));
  if (gone.length < 2 || gone.length < all.length / 3 || (real(now).length > all.length * 0.8 && gone.length < all.length * 0.7)) return "";
  return `\nThese lines were in ${show} and are gone now:\n${gone.slice(0, 20).join("\n")}\nIf the user didn't ask for that, put back what they still need.`;
}

// a model wrote over a file it never read and everything else in it was gone
export function blind(help, spot, was) {
  if (typeof was !== "string" || !was.trim() || help.seen.has(spot.full) || help.ran.includes(path.basename(spot.full))) return "";
  help.seen.add(spot.full);
  const text = was.length > SHOWN ? "Read it first." : `It says:\n${was}`;
  return `${spot.show} already exists and you haven't read it, so nothing was written. ${text}\n\nCall write_file again with everything that should stay, or use edit_file to change one part.`;
}

export const packed = /\.(?:jpe?g|png|gif|webp|bmp|ico|heic|pdf|docx?|xlsx?|pptx?|zip|gz|mp[34]|mov|wav|m4a|woff2?)$/i;

// asked to move files, a small model wrote new ones with only the old name in them
export function fake(show, content) {
  const name = path.basename(show);
  if (packed.test(name)) return `write_file only writes text, so it can't make ${name}. To move or rename a file, use move_file. For anything else use run_command.`;
  if (content.trim() === name && /\.\w+$/.test(name)) return `That would make a file with only the words ${name} in it, so nothing was written. To move or rename a file, use move_file.`;
  return "";
}

// it wrote the sorted list from its head and got it wrong
export function byHand(help, show) {
  const t = help.turn;
  if (!t.told.has("sums") || t.counted || t.told.has("hand") || !data.test(show)) return "";
  t.told.add("hand");
  return `Sorting and counting by hand often goes wrong, so nothing was written. Make ${show} with run_command, like a short script that reads the data and writes the file.`;
}

// steps
// qwen 3 asks for / when it means its own folder, got a no and gave up on the job
export function home(help, call) {
  if (["list_files", "search_files"].includes(call.name) && /^[/\\]$/.test(call.input?.path?.trim?.()) && !/(?:^|\s)\/(?:\s|$)|\broot\b|whole (?:computer|disk|drive)/i.test(help.ask)) call.input.path = ".";
}

export function saw(help, call, out, denied) {
  const t = help.turn;
  t.held = !!denied;
  if (denied) return void (t.quiet = true);
  if (["remember", "add_task"].includes(call.name)) t.noted = true;
  const file = call.name === "write_file" ? call.input?.path : "";
  t.again = file && file === t.last ? t.again + 1 : 0;
  t.last = file;
  // it needed a push for every file it read, so pushes only count while nothing gets done
  for (const k of t.told) if (k.startsWith("idle")) t.told.delete(k);
  const input = call.input || {};
  // a readme that names backup.py doesn't show it was read, a script that names it may well read it
  const { content, old, new: now, ...rest } = input;
  if (call.name !== "list_files") t.touched += `\n${JSON.stringify(code.test(input.path || "") ? input : rest)}${call.name === "search_files" ? out.output : ""}`;
  if (["move_file", "delete_file", "run_command"].includes(call.name)) t.away += `\n${input.path || ""} ${input.command || ""}`;
  if (["read_file", "list_files", "search_files"].includes(call.name)) t.looked = true;
  else t.did = true;
  if (["write_file", "edit_file"].includes(call.name) && !denied) for (const e of out.edits || (out.edit ? [out.edit] : [])) t.wrote.set(e.show, { full: e.full, ran: false });
  if (call.name !== "run_command") return;
  help.ran = (help.ran + "\n" + input.command).slice(-20000);
  t.counted = true;
  const text = String(out.output);
  t.failed = /^(?:\[[^\n]*\]\n)?exit code (?!0\n|0$)\d+/.test(text) ? input.command : "";
  // running one file runs what it imports too
  if (/\b(?:test|run|build|make|start)\b/.test(input.command) || [...t.wrote.keys()].some((f) => code.test(f) && input.command.includes(path.basename(f)))) for (const w of t.wrote.values()) w.ran = true;
}

// mun ran the test for it
export function tested(help, passed) {
  for (const w of help.turn.wrote.values()) w.ran = true;
  help.turn.failed = "";
  help.turn.passed = passed;
}

export function hint(help, call, out) {
  const t = help.turn;
  if (t.again && !/error|\[mun\]/i.test(out.output)) return `\n\n[mun] You wrote ${call.input.path} again right after the last time. It is saved, so don't write it once more. If it does what the user asked, answer them now.`;
  if (call.name === "computer" && !t.told.has("screen") && opens.test(help.ask)) {
    t.told.add("screen");
    return "\n\n[mun] The screen is open now and the user sees it. If that was all they asked for, tell them it's open and stop.";
  }
  if (call.name !== "read_file" || t.counted || t.told.has("sums") || !data.test(call.input?.path || "") || !sums.test(help.ask) || String(out.output).split("\n").length < 5) return "";
  t.told.add("sums");
  return "\n\n[mun] Do sorting, counting and math with run_command, like a short script, and have it write the file or print the answer. Your own count is often wrong.";
}

const from = (text) => /^(?:file:\/\/(?:\/(?=[a-z]:))?)?(.+\.[cm]?js):\d+/im.exec(text)?.[1];

// the same few mistakes stopped small models over and over
export function tip(call, out, read) {
  const text = String(out.output);
  const cmd = call.input?.command || "";
  if (call.name === "computer" && text.split("\n").slice(-3).some((l) => /\bpython: command not found/.test(l))) return "\n\n[mun] Python is called python3 here.";
  if (call.name !== "run_command" || !/exit code (?!0\b)\d+/.test(text.slice(0, 200))) return "";
  const say = (s) => `\n\n[mun] ${s}`;
  if (/SyntaxError/.test(text) && /python3?(?:\.exe)?\s+-c/.test(cmd) && /;\s*(?:for|with|if|def|while|try|class)\b/.test(cmd)) return say("python -c can't have for, with, if or def after a ; so this can't work on one line. Save the script to a file with write_file and run that file.");
  if (/\bpython: (?:command )?not found/.test(text)) return say("Python is called python3 here.");
  const gone = /ModuleNotFoundError: No module named '([\w.]+)'/.exec(text)?.[1];
  if (gone) return say(`${gone} isn't installed. Do it with what Python comes with, or ask the user before you install anything.`);
  const own = /ReferenceError: (test|describe|it|expect) is not defined/.exec(text)?.[1];
  if (own) {
    const all = read(from(text) || "") || "";
    const load = (what, from) => (/^import /m.test(all) ? `import ${what} from "${from}";` : `const ${what} = require("${from}");`);
    const odd = own === "expect" || /\bexpect\(/.test(all);
    const lines = [own !== "expect" && load(`{ ${own} }`, "node:test"), odd && load("assert", "node:assert")].filter(Boolean);
    return say(`Add ${lines.length > 1 ? "these lines" : "this line"} at the top of the file:\n${lines.join("\n")}${odd ? "\nNode has no expect, so write assert.equal(actual, expected) where it says expect(actual).toBe(expected)." : ""}`);
  }
  const name = /(?:TypeError: |named ')([\w$]+)(?: is not a function|' not found|'\.?$)/m.exec(text)?.[1];
  const file = name && from(text);
  return file ? borrowed(name, file, read, say) : "";
}

function borrowed(name, file, read, say) {
  const x = name.replace(/\$/g, "\\$");
  const text = read(file);
  const here = (re) => new RegExp(re).exec(text);
  const from = here(`(?:const|let|var)\\s+(${x}|\\{[^}]*\\b${x}\\b[^}]*\\})\\s*=\\s*require\\(["'](\\.{1,2}/[^"']+)["']\\)`) || here(`import\\s+(${x}|\\{[^}]*\\b${x}\\b[^}]*\\})\\s+from\\s+["'](\\.{1,2}/[^"']+)["']`);
  if (!from) return "";
  const at = path.join(path.dirname(file), from[2]);
  const other = read(at) || read(`${at}.js`);
  const show = path.basename(at).replace(/^([^.]+)$/, "$1.js");
  if (!other) return "";
  const esm = from[0].startsWith("import");
  if (new RegExp(`exports\\s*=\\s*\\{[^}]*\\b${x}\\b|exports\\.${x}\\s*=|export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${x}\\b|export\\s*\\{[^}]*\\b${x}\\b`).test(other)) return from[1] === name ? say(`${show} exports ${name} by name, so write ${esm ? `import { ${name} } from "${from[2]}"` : `const { ${name} } = require("${from[2]}")`}.`) : "";
  if (/\bexports\b|^export\b/m.test(other)) return "";
  return say(`${show} doesn't export anything, so ${path.basename(file)} can't get ${name} from it. Add this line at the end of ${show}: ${esm ? `export { ${name} };` : `module.exports = { ${name} };`} And in ${path.basename(file)} write: ${esm ? `import { ${name} } from "${from[2]}";` : `const { ${name} } = require("${from[2]}");`}`);
}

const runs = { py: process.platform === "win32" ? "python" : "python3", sh: "sh", rb: "ruby", php: "php", pl: "perl" };
const how = (f) => `${runs[f.split(".").at(-1).toLowerCase()] || "node"} ${/\s/.test(f) ? `"${f}"` : f}`;

function unread(text) {
  try {
    if (text) JSON.parse(text);
    return "";
  } catch (err) {
    return err.message.split("\n")[0].slice(0, 160);
  }
}

// ends
const renames = /\brenam(?:e|ing)\b(?![^.\n]{0,20}\b(?:file|folder)\b)[^.\n]{0,60}?(?<![\w.])([A-Za-z_$][\w$]{2,})(?:\(\))?[`'"]?\s+(?:to|into|as)\s+[`'"]?([A-Za-z_$][\w$]{2,})(?![\w.])/i;

function kept(help, files, read) {
  const [, old, next] = help.ask.match(renames) || [];
  if (!old) return "";
  const word = new RegExp(`(?<![\\w$])${old.replace(/\$/g, "\\$")}(?![\\w$])`);
  const at = files().filter((f) => !/[/)]$/.test(f)).slice(0, 300).filter((f) => word.test(read(f)));
  return at.length ? `${old} is still in ${at.slice(0, 8).join(", ")}. If the user wants it changed everywhere, do it in one call: edit_file with ${JSON.stringify({ path: "*", old, new: next })}` : "";
}

function shows(text, files) {
  const had = files.filter(Boolean).join("\n");
  const lines = [...text.matchAll(/```[^\n]*\n([\s\S]*?)(?:```|$)/g)].flatMap((m) => m[1].split("\n")).map((l) => l.replace(/^\s*(?:[*-]|\d+[.:])\s+/, "").trim()).filter(Boolean);
  return !!had && lines.length > 0 && lines.every((l) => had.includes(l));
}

export function more(help, text, { wrong, there, read, sent, plan, race, files }) {
  const t = help.turn;
  if (t.told.size >= MOST || (chatter.test(help.ask) && !t.wrote.size)) return "";
  const only = t.looked && tells.test(help.ask) && !acts.test(help.ask) && (help.ask.match(names) || []).every(there);
  const orders = !only && !/\?/.test(help.ask) && help.ask.match(names);
  const say = (kind, words, act = false) => {
    if (t.told.has(kind)) return "";
    t.told.add(kind);
    help.act = act && !t.did;
    return `[mun] ${words}`;
  };
  if (saves.test(help.ask) && !/\?\s*$/.test(help.ask) && !t.noted && !t.wrote.size && !plan && !race) {
    const out = say("note", "The user asked you to remember something and it isn't saved yet. Call remember now with one short note that says it, then answer.");
    if (out) return out;
  }
  const bad = [...t.wrote].find(([, w]) => wrong(w.full))?.[0];
  if (bad) {
    const out = say("bad", `${bad} still has an error, so it won't run. Fix it with edit_file or write_file, then answer.`);
    if (out) return out;
  }
  if (t.left?.files.some((f) => read(f).includes(t.left.word))) {
    const out = say("left", `${t.left.text}\nIf the user asked to change them all, change these now, then answer.`);
    if (out) return out;
  }
  const still = !t.quiet && !/\?\s*$/.test(text) && kept(help, files, read);
  if (still) {
    const out = say("left", still);
    if (out) return out;
  }
  if (t.failed && !/\?\s*$/.test(text)) {
    const out = say("failed", `The last command failed: ${t.failed}\nThe job isn't done until it works. Writing a fix in your answer changes no file, so call edit_file or write_file and then run the command again.`);
    if (out) return out;
  }
  if (!t.wrote.size && /```[^\n]*\n[^\n]+\n[^\n]/.test(text) && !shows(text, (help.ask.match(names) || []).map(read)) && (t.looked || help.ask.match(names))) {
    const out = say("text", "The code in your answer isn't in any file. If the user asked for a file to be made or changed, do that now with write_file or edit_file. If they only asked a question, send your answer again.", orders);
    if (out) return out;
  }
  // some say what they'll do next and stop there
  const idle = !t.did && !t.quiet;
  // a question was answered so an offer after it isn't a job it left
  const offer = (t.looked || t.did) && (only || wonders.test(help.ask)) ? /[^.?!\n]*\b(?:if you(?:['’]d| would) like|would you like|do you want|want) me to\b[^.?!\n]*/gi : /$^/;
  const plans = !t.held && later.test((t.did ? text.trim().split(/\n+/).at(-1).slice(-300) : text).replace(offer, "").replace(/[^.?!\n]*\b(?:anything|something) (?:else|different)\b[^.?!\n]*/gi, "").replace(/let me know(?! if you(?:'d| would) like me to)/gi, ""));
  const odd = t.did && !bad && [...new Set(help.ask.match(names) || [])].find((f) => /\.json$/i.test(f) && unread(read(f)));
  if (odd) {
    const out = say("json", `${odd} isn't valid JSON: ${unread(read(odd))}\nFix it so a program can read it, then answer.`);
    if (out) return out;
  }
  // a question it sent on purpose is for the user to answer
  const asks = plan || (sent && /\?\s*$/.test(text));
  if (!asks && (plans || (idle && !sent && (!/\?\s*$/.test(text) && (orders || (t.tripped && !/\?/.test(help.ask))))))) {
    const n = [...t.told].filter((k) => k.startsWith("idle")).length;
    if (n < 3 && t.idles++ < 15) return say(`idle${n}`, plans ? `You said what you'll do next, but you didn't do it. Nothing happens until you call a tool. Do the next step now with a tool call, and keep going until the job is done. Don't ask first.${t.did ? " If the job is done, say what you did and nothing about next steps." : ""}` : "No file has changed and no command has run. If the user asked for something to be done, do it now with your tools. If not, send your answer again.", plans);
  }
  // it made up what the file says without opening it
  const shut = !asks && !t.quiet && [...new Set(help.ask.match(names) || [])].find((f) => there(f) && !t.touched.includes(path.basename(f)) && ![...help.seen].some((x) => path.basename(x) === path.basename(f)));
  if (shut) {
    const all = read(shut);
    const made = [...t.wrote.keys()].join(" and ");
    const out = say("shut", `The user's message names ${shut} and you never opened it. ${all && all.length < SHOWN ? `This is all of it:\n${all.trimEnd()}\n\n${made ? `Check every line of ${made} against it. Fix what doesn't match with edit_file or write_file, then answer.` : "If your answer doesn't match it, answer again."}` : "Read it now with read_file. If what you said or wrote doesn't match it, fix that, then answer."}`);
    if (out) return out;
  }
  const asked = [...new Set(help.ask.match(names) || [])];
  for (const page of [...t.wrote.keys()].filter((f) => /\.html?$/i.test(f))) {
    const loose = asked.find((f) => /\.(?:css|js)$/i.test(f) && there(f) && !read(page).includes(path.basename(f)));
    if (!loose) continue;
    const href = path.relative(path.dirname(page), loose).split(path.sep).join("/");
    const out = say("link", `${page} doesn't load ${loose}. If it should, add ${/css$/i.test(loose) ? `<link rel="stylesheet" href="${href}">` : `<script src="${href}"></script>`} to ${page} with edit_file, then answer.`);
    if (out) return out;
  }
  const gone = t.did && !t.quiet && asked.filter((f) => !there(f) && !t.away.includes(path.basename(f)));
  if (gone?.length) {
    const out = say("gone", `The user's message names ${gone.join(" and ")}, and ${gone.length > 1 ? "those files aren't" : "that file isn't"} in your folder. If the user asked for ${gone.length > 1 ? "them" : "it"}, make ${gone.length > 1 ? "them" : "it"} now, then answer.`);
    if (out) return out;
  }
  const cold = !t.quiet && [...t.wrote].find(([f, w]) => !w.ran && code.test(f))?.[0];
  if (cold) return say("run", `You changed ${cold} and haven't run it. Run it now to see if it works, like: ${how(cold)}\nFix what's wrong, then answer.`);
  return "";
}

const spoken = /(?:^|\n)[ \t>*`]*\[?send_message\b[^\n]{0,60}?\btext\b['"]?\s*(?:[=:]|is|set to)?\s*(["'])([\s\S]+)\1[\])}\s`.]*$/i;
export function saying(text) {
  const m = spoken.exec(text);
  return m ? m[2].trim() : text;
}

const flat = (s) => String(s).toLowerCase().replace(/^\s*(?:\[chat\])?\s*(?:user to you:)?/, "").replace(/[\s.!*]+/g, " ").trim();
export const echo = (help, text) => !!text?.trim() && help.ask.length > 12 && flat(text) === flat(help.ask);

// loops
const key = (calls) => JSON.stringify(calls.map((c) => [c.name, Object.entries(c.input || {}).filter(([k]) => k !== "reason").sort()]));

// a call that failed stays in the chat and a small model copies it over and over
export function stuck(help, calls, results) {
  const t = help.turn;
  const id = `${key(calls)} ${JSON.stringify(results.map((x) => x.output))}`;
  const n = (t.steps.get(id) || 0) + 1;
  t.steps.set(id, n);
  return n;
}
