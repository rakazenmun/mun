import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { runs } from "./checks.js";
import { send } from "./bus.js";
import { split } from "./reads/words.js";
import { parse } from "./reads/flags.js";
import { known } from "./reads.js";

// flag stands alone, flag= has its value attached, flag: takes the next word too
const flags = (text) => new Map(text.split(/\s+/).filter(Boolean).map((f) => [f.replace(/[=:]$/, ""), /[=:]$/.exec(f)?.[0] || ""]));
const kind = (text, more = {}) => ({ flags: flags(text), ...more });

const go = "-v -race -short -cover -failfast -json -count: -run: -skip: -bench: -benchmem -timeout: -parallel: -cpu: -tags: -shuffle:";
const cargo = "--release -r --all --workspace --lib --bins --bin: --test: --tests --all-targets --all-features --no-default-features --features: -F: -p: --package: -q --quiet -v --verbose --locked --offline --no-fail-fast --exclude: -j: --jobs: --message-format:";
const pytest = "-v -vv -q -x -s -l --lf --ff --sw -k: -m: -n: --maxfail: --tb: --durations: --no-header --no-cov --cov -ra -rA --co --collect-only --disable-warnings";
const jest = "--run --watch=false --ci --coverage --silent --verbose --bail -t: --testNamePattern: --testPathPattern: --runInBand -i --reporter: --project: --passWithNoTests";
const mvn = "-q -B -o -e -U -am -amd -ntp --no-transfer-progress --batch-mode --quiet --offline -pl: -Dtest= -DskipTests -DskipTests= -DfailIfNoTests= -Dsurefire.failIfNoSpecifiedTests=";
const gradle = "--tests: -q --quiet --offline --info --stacktrace --no-daemon --console= --continue --rerun-tasks -x:";
const dotnet = "-c: --configuration: -f: --framework: --no-restore --no-build --nologo --filter: -v: --verbosity: --logger: -q --blame";
const lint = "--quiet --noEmit --check --strict --pretty --max-warnings: --ext: -p: --project: --format:";

// a word that isn't a flag is part of the name for these, because it picks what runs
const named = true;
const script = true;

const kinds = {
  "go test": kind(go), "go build": kind("-v -race -tags:"), "go vet": kind("-tags:"),
  "cargo test": kind(cargo), "cargo build": kind(cargo), "cargo check": kind(cargo), "cargo clippy": kind(cargo),
  pytest: kind(pytest), "python -m pytest": kind(pytest), "python3 -m pytest": kind(pytest),
  "python -m unittest": kind("-v -q -f -b -k:"), "python3 -m unittest": kind("-v -q -f -b -k:"),
  mypy: kind("--strict"), "ruff check": kind("--quiet"), "npx tsc": kind(lint), "npx eslint": kind(lint), "npx jest": kind(jest), "npx vitest": kind(jest),
  "pnpm vitest": kind(jest), "pnpm jest": kind(jest), "pnpm tsc": kind(lint), "pnpm eslint": kind(lint), "pnpm exec vitest": kind(jest), "pnpm exec jest": kind(jest), "pnpm exec tsc": kind(lint), "pnpm exec eslint": kind(lint),
  "yarn vitest": kind(jest), "yarn jest": kind(jest), "yarn tsc": kind(lint), "yarn eslint": kind(lint), "node --test": kind(""),
  "npm test": kind("-s --silent", { script, tail: true }), "npm run": kind("-s --silent", { script, named, tail: true }), "npm ci": kind(""),
  "pnpm test": kind("-s --silent", { script }), "pnpm run": kind("-s --silent", { script, named, tail: true }),
  "yarn test": kind("", { script }), "yarn run": kind("", { script, named }), "bun test": kind("-t: --bail --timeout:"), "bun run": kind("", { script, named }),
  make: kind("-s -k -B -j -j: --silent --keep-going", { named }),
  mvn: kind(mvn, { named }), "./mvnw": kind(mvn, { named }), gradle: kind(gradle, { named }), "./gradlew": kind(gradle, { named }),
  "dotnet test": kind(dotnet), "dotnet build": kind(dotnet), ctest: kind("-V -VV -R: --output-on-failure --test-dir: -j:"),
  "swift test": kind("-v -q --filter: --parallel"), "swift build": kind("-v -q"), "mix test": kind("--trace --stale --only: --seed:"), "bundle exec rspec": kind("-f: --format: -e: --fail-fast"), rspec: kind("-f: --format: -e: --fail-fast"), "vendor/bin/phpunit": kind("--filter: --testdox --stop-on-failure"),
};

const filters = new Set(["head", "tail", "grep", "wc", "sort", "uniq", "cut"]);
const word = /^[\w@%+:,./^-]*$/;

function fine(k, args) {
  const free = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      if (!k.tail || args.slice(i + 1).some((x) => x[0] === "-" || !word.test(x))) return null;
      break;
    }
    if (a[0] !== "-") {
      free.push(a);
      continue;
    }
    const at = a.indexOf("=");
    const how = k.flags.get(at < 0 ? a : a.slice(0, at));
    if (at < 0 && /^-j\d+$/.test(a) && k.flags.has("-j")) continue;
    if (how === undefined || (at < 0 ? how === "=" : !how)) return null;
    if (at < 0 && how === ":" && (args[++i] === undefined || args[i][0] === "-")) return null;
  }
  return free;
}

const only = (c) => {
  const got = filters.has(c.words[0]) && parse(c.words.slice(1), known[c.words[0]]);
  if (!got || got.opts.some(([k]) => ["f", "r", "recursive"].includes(k))) return false;
  return got.free.length + got.rest.length <= (c.words[0] === "grep" && !got.opts.some(([k]) => ["e", "regexp"].includes(k)) ? 1 : 0);
};

// one test or build with filters after it, or null when the line does anything else
export function kindOf(command) {
  if (command.length > 1000) return null;
  let all = split(command);
  if (!all) return null;
  const moves = all[0].words[0] === "cd" && all[0].words.length === 2 && all[0].op === "&&" && !all[0].quiet.length && !/^[-~]/.test(all[0].words[1]);
  if (moves) all = all.slice(1);
  const [main, ...rest] = all;
  if (!main || all.some((c, i) => c.op !== (i < all.length - 1 ? "|" : "")) || !rest.every(only)) return null;
  for (let n = 3; n; n--) {
    const name = main.words.slice(0, n).join(" ");
    const k = main.words.length >= n && Object.hasOwn(kinds, name) && kinds[name];
    if (!k) continue;
    const free = fine(k, main.words.slice(n));
    if (!free || !free.every((w) => word.test(w)) || (k.script && moves)) return null;
    if (!k.named) return name;
    return free.length ? [name, ...free].join(" ") : name === "make" ? name : null;
  }
  return null;
}

// kept
let kept = store.load("kinds.json", []);
const placeOf = (agent) => {
  const at = agent.git?.repo || agent.folder;
  try {
    return fs.realpathSync(at);
  } catch {
    return at;
  }
};
export const where = (agent) => (agent.git ? path.basename(placeOf(agent)) : "");

export const all = () => kept.map(({ id, name, at, site }) => ({ id, name, at, ...(site && { site }) }));

export function add(agent, name) {
  const at = placeOf(agent);
  kept = kept.filter((k) => k.site || k.name !== name || k.at !== at).concat({ id: store.newId(), name, at, runs: runs(agent.folder, name), when: Date.now() });
  save();
}

// a site every agent in the same repo may reach
export function addSite(agent, name) {
  const at = placeOf(agent);
  if (!agent.git || hasSite(agent, name)) return;
  kept = kept.concat({ id: store.newId(), name, at, site: true, when: Date.now() });
  save();
}

export function hasSite(agent, name) {
  if (!agent.git || !kept.some((k) => k.site && k.name === name)) return false;
  const at = placeOf(agent);
  return kept.some((k) => k.site && k.name === name && k.at === at);
}

export function remove(id) {
  kept = kept.filter((k) => k.id !== id);
  save();
}

function save() {
  store.save("kinds.json", kept);
  send({ op: "kinds" });
}

function find(agent, command) {
  const name = kept.length && kindOf(command);
  const at = name && placeOf(agent);
  return at && kept.find((k) => !k.site && k.name === name && k.at === at);
}

const same = (agent, k) => !k.runs || k.runs === runs(agent.folder, k.name);

export function fits(agent, command) {
  const k = find(agent, command);
  return !!k && same(agent, k);
}

export function changed(agent, command) {
  const k = find(agent, command);
  return !!k && !same(agent, k);
}

export const has = (agent, command) => !!find(agent, command);
