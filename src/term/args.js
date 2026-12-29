const flags = {
  model: ["m", "text"],
  key: ["k", "text"],
  test: ["t", "text"],
  tries: ["", "number"],
  check: ["", "text"],
  rounds: ["", "number"],
  budget: ["b", "number"],
  allow: ["", "list"],
  "allow-command": ["", "list"],
  continue: ["c", "on"],
  branch: ["", "text"],
  old: ["", "on"],
  "no-ask": ["", "on"],
  at: ["", "text"],
  boot: ["", "text"],
  now: ["", "on"],
  name: ["n", "text"],
  project: ["p", "text"],
  repo: ["", "text"],
  follow: ["f", "on"],
  last: ["", "on"],
  files: ["", "on"],
  title: ["", "text"],
  text: ["", "text"],
  all: ["", "on"],
  yes: ["y", "on"],
  undo: ["", "on"],
  change: ["", "text"],
  json: ["", "on"],
  help: ["h", "on"],
  version: ["v", "on"],
};

export const kinds = ["read", "write", "commands", "web", "notes", "all"];

export const wrong = (text) => Object.assign(new Error(text), { usage: true });

function set(opts, name, kind, value) {
  if (kind === "on") return (opts[name] = true);
  if (value === undefined || value === "") throw wrong(`--${name} needs something after it.`);
  if (kind === "number" && !(Number(value) > 0)) throw wrong(`--${name} needs a number above 0.`);
  if (kind === "list") return (opts[name] ||= []).push(value);
  opts[name] = kind === "number" ? Number(value) : value;
}

export function read(argv) {
  const opts = {};
  const words = [];
  const rest = [...argv];
  while (rest.length) {
    const a = rest.shift();
    if (a === "--") {
      words.push(...rest);
      break;
    }
    const [, dash, short, given] = /^(--?)([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(a) || [];
    if (!dash) {
      if (/^--?\w/.test(a)) throw wrong(`mun doesn't know ${a}. Run mun help to see what it takes.`);
      words.push(a);
      continue;
    }
    const name = dash === "--" ? short : Object.keys(flags).find((k) => flags[k][0] === short);
    if (!flags[name]) throw wrong(`mun doesn't know ${dash}${short}. Run mun help to see what it takes.`);
    const kind = flags[name][1];
    if (kind === "on" && given !== undefined) throw wrong(`--${name} takes nothing after it.`);
    set(opts, name, kind, kind === "on" ? undefined : given ?? rest.shift());
  }
  for (const a of (opts.allow || []).flatMap((x) => x.split(","))) if (!kinds.includes(a)) throw wrong(`--allow takes ${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}, not ${a}. For one command, use --allow-command "npm test".`);
  if (opts.allow) opts.allow = opts.allow.flatMap((x) => x.split(","));
  return { command: words.shift() || "", words, opts };
}

const always = ["help", "version", "json"];

export function fits(command, opts, takes) {
  const odd = Object.keys(opts).find((k) => ![...always, ...takes].includes(k));
  if (odd) throw wrong(`mun ${command} doesn't take --${odd}. Run mun help ${command} to see what it takes.`);
}

export const flagNames = (takes) => [...takes, "json", "help"].map((k) => `--${k}`);
