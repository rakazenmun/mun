import path from "node:path";
import * as env from "./env.js";
import { keyish } from "./hide.js";
import { list } from "./undo.js";

const MB = 1e6;
const BIG = 2 * MB;
const media = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|woff2?|ttf|otf|eot|mp[34]|webm|wav|ogg|flac|mov|pdf|psd|glb|svg)$/i;
const keys = /(?:^|\/)(?:id_(?:rsa|dsa|ecdsa|ed25519)|\.htpasswd)$|\.(?:pfx|p12|jks|keystore|kdbx|ppk)$/i;
const certs = /\.(?:pem|key|crt|cer)$/i;
const dbs = /\.(?:db3?|sqlite3?|sdb|s3db|mdb|accdb|rdb|realm|ldb|dbf)(?:-(?:wal|shm|journal))?$/i;
const logs = /\.log(?:\.\d+)?$|(?:^|\/)(?:nohup\.out|hs_err_pid\d+.*|core(?:\.\d+)?|.*\.stackdump)$/i;
const temps = /(?:~|\.(?:tmp|temp|swp|swo|bak|orig|rej|pid|old|prof|cpuprofile|heapsnapshot))$|(?:^|\/)(?:tmp|\.tmp|temp)\//i;
const reports = /(?:^|\/)(?:coverage|\.nyc_output|htmlcov|test-results|playwright-report|TestResults)\/|(?:^|\/)(?:\.coverage(?:\..+)?|coverage\.(?:xml|out|json|txt)|lcov\.info|junit.*\.xml|cover\.out)$/;
const tools = /(?:^|\/)(?:\.idea|\.vs|\.vscode|\.history)\/|(?:^|\/)(?:Thumbs\.db|desktop\.ini|.*\.iml)$/i;
const builds = new Set(["dist", "build", "out", "target", "bin", "obj", "node_modules", "vendor", "venv", ".venv", ".tox", ".next", ".nuxt", ".svelte-kit", ".terraform", ".bundle", ".eggs", "DerivedData", "CMakeFiles", "_build", "zig-out", "zig-cache", "elm-stuff", "bower_components"]);
const built = /\.(?:o|obj|a|lib|so(?:\.\d+)*|dylib|dll|exe|pdb|class|jar|war|py[co]|pyd|wasm|beam|hi|rlib|rmeta|gch|egg|whl|nupkg|tsbuildinfo)$|\.(?:egg-info|dSYM)\//i;
const caches = new Set([".pytest_cache", ".mypy_cache", ".ruff_cache", ".hypothesis", ".turbo", ".parcel-cache", ".gradle", ".zig-cache", ".dart_tool"]);
const locks = { "package-lock.json": "npm", "npm-shrinkwrap.json": "npm", "yarn.lock": "yarn", "pnpm-lock.yaml": "pnpm", "bun.lock": "bun", "bun.lockb": "bun", "poetry.lock": "poetry", "uv.lock": "uv", "Pipfile.lock": "pipenv", "Cargo.lock": "cargo", "Gemfile.lock": "bundler", "composer.lock": "composer" };
const kin = [[/(?:^|\/)package\.json$/, "npm", "yarn", "pnpm", "bun"], [/(?:^|\/)(?:pyproject\.toml|Pipfile)$/, "poetry", "uv", "pipenv"], [/(?:^|\/)Cargo\.toml$/, "cargo"], [/(?:^|\/)(?:Gemfile|.+\.gemspec)$/, "bundler"], [/(?:^|\/)composer\.json$/, "composer"]];

const nameOf = (p) => path.posix.basename(p);
const dirOf = (p) => path.posix.dirname(p);
const endOf = (p) => path.posix.extname(p).toLowerCase();

export const size = (n) => (n < MB ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${n < 10 * MB ? (n / MB).toFixed(1).replace(/\.0$/, "") : Math.round(n / MB)} MB`);

const starts = (head, ...all) => !!head && all.some((h) => head.subarray(0, h.length / 2).toString("hex") === h);
const program = (head) => starts(head, "7f454c46", "4d5a", "cffaedfe", "cefaedfe", "feedface", "feedfacf", "cafebabe");

// a key someone wrote in a line, never which one
export const keyed = (text) => keyish.some((re) => String(text).search(re) >= 0);

// files that can hold a password never go to a model, also when nobody would untick them
export const secret = (file) => env.likely(file) || keys.test(file) || certs.test(file);

function lock(file, tree, all) {
  const by = locks[nameOf(file)];
  if (!by) return "";
  const mine = kin.find((k) => k.includes(by));
  const other = tree.names.find((n) => locks[nameOf(n)] && locks[nameOf(n)] !== by && mine.includes(locks[nameOf(n)]) && file.startsWith(dirOf(n) === "." ? "" : `${dirOf(n)}/`));
  if (other) return `this repo uses ${locks[nameOf(other)]}`;
  const [from] = mine;
  return tree.names.some((n) => from.test(n)) && !all.some((f) => from.test(f.path)) ? `${by} made it` : "";
}

function made(file, tree) {
  const parts = file.split("/").slice(0, -1);
  for (const [i, p] of parts.entries()) {
    if (!builds.has(p) && !caches.has(p)) continue;
    const top = `${parts.slice(0, i + 1).join("/")}/`;
    if (!tree.under(top)) return caches.has(p) ? "it's a cache" : "a build made it";
  }
  return built.test(file) ? "a build made it" : "";
}

// what the repo has already, so a folder or a kind of file it keeps is never called a leftover
export function treeOf(names) {
  const dirs = new Set();
  for (const n of names) for (let i = n.lastIndexOf("/"); i > 0 && !dirs.has(n.slice(0, i + 1)); i = n.lastIndexOf("/", i - 1)) dirs.add(n.slice(0, i + 1));
  const kinds = new Set(names.map((n) => `${dirOf(n)}|${endOf(n)}`));
  return { names, under: (d) => dirs.has(d), like: (f) => !!endOf(f) && kinds.has(`${dirOf(f)}|${endOf(f)}`) };
}

// what the agent wrote with its own tools isn't something a command left behind
export const wrote = (id, folder) => new Set(list(id).filter((c) => !c.undone && ["write_file", "edit_file", "move_file"].includes(c.tool)).flatMap((c) => c.files).map((f) => path.relative(folder, f.path).split(path.sep).join("/")));

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function named(file, said) {
  const name = nameOf(file);
  return name.length > 3 && /\W/.test(name.slice(1)) && new RegExp(`(?<![\\w.-])${escape(name)}(?![\\w-])`, "i").test(said);
}

// why a file starts without a tick, in a few words, or nothing
export function why(f, { tree, all = [f], own = new Set(), said = "" }) {
  const { path: file, how } = f;
  if (how === "gone") return "";
  if (how === "add" && f.mode === "160000" && !all.some((x) => x.path === ".gitmodules" && x.how !== "gone")) return "it's a repo of its own, so only a link to it would go in";
  if (f.keyed) return "it has what looks like a key or password";
  if (how === "add" && keys.test(file)) return "it can hold a private key";
  if (how === "add" && env.likely(file) && (f.binary || !certs.test(file))) return "it can hold passwords";
  if (own.has(file) || named(file, said)) return "";
  if (dbs.test(file) || starts(f.head, "53514c69746520666f726d61742033")) return how === "edit" ? "a command changed this database" : tree.like(file) ? "" : "it's a database";
  if (how === "edit") return "";
  if (/^attachments(?:-\d+)?\//.test(file) && !tree.under(file.slice(0, file.indexOf("/") + 1))) return "you sent it in the chat";
  const by = made(file, tree) || lock(file, tree, all);
  if (by) return by;
  if (tree.like(file) && !(f.size >= BIG)) return "";
  if (program(f.head)) return "it's a built program";
  if (logs.test(file)) return "it's a log";
  if (reports.test(file)) return "it's a test report";
  if (temps.test(file)) return "it's a temporary file";
  if (tools.test(file)) return "it's from an editor or your system";
  if (f.size >= (media.test(file) ? 5 * BIG : BIG)) return `it's ${size(f.size)}`;
  return f.binary && !media.test(file) ? "it isn't text, and a command made it" : "";
}
