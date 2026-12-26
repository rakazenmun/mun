// run with --experimental-import-meta-resolve, prints each file the built app reaches for and doesn't have
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire, builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const { extractAll } = createRequire(import.meta.url)("@electron/asar");
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-files-")));
process.on("exit", () => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
extractAll(process.argv[2], top);

const uses = /\b(from\s*|import\s*\(?\s*|require(?:\.resolve)?\(\s*|new URL\(\s*)(["'`])([^"'`$\n]+)\2/g;
const builtin = new Set([...builtinModules, "electron"]);
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
const ships = new Set(Object.entries(lock).filter(([at, p]) => at && !p.dev && !p.devOptional && !p.optional).map(([at]) => at.split("node_modules/").at(-1)));
const isFile = (f) => !!fs.statSync(f, { throwIfNoEntry: false })?.isFile();
const all = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
const slash = (f) => f.split(path.sep).join("/");
const packageOf = (f) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(slash(f));

function find(how, spec, from) {
  try {
    const f = how.startsWith("new") ? path.resolve(path.dirname(from), spec) : how.startsWith("require") ? createRequire(from).resolve(spec) : fileURLToPath(import.meta.resolve(spec, pathToFileURL(from).href));
    return isFile(f) && f.startsWith(top) ? f : "";
  } catch {
    return "";
  }
}

// a name in a comment or an optional extra isn't missing, so it has to be here in the repo
function known(how, spec, from) {
  if (!spec.startsWith(".")) return ships.has(spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/"));
  const at = path.resolve(path.dirname(from), spec);
  const lib = packageOf(at);
  const homes = lib ? Object.keys(lock).filter((k) => k.endsWith(`node_modules/${lib[1]}`)).map((k) => path.join(root, k, lib[2])) : [path.join(root, path.relative(top, at))];
  const ends = how.startsWith("require") ? ["", ".js", ".json", ".cjs", "/index.js"] : [""];
  return homes.some((f) => ends.some((end) => isFile(f + end)));
}

const missing = [];
const seen = new Set();
const next = fs.readdirSync(top).filter((d) => d !== "node_modules").flatMap((d) => (isFile(path.join(top, d)) ? [path.join(top, d)] : all(path.join(top, d))));
for (const f of ["src", "desktop", "web", "bin", "teams", "plugins", "examples/plugins"].flatMap((d) => all(path.join(root, d)))) if (!isFile(path.join(top, path.relative(root, f)))) missing.push(slash(path.relative(root, f)));

while (next.length) {
  const file = next.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  if (!/\.[cm]?js$/.test(file)) continue;
  for (const [, how, , spec] of fs.readFileSync(file, "utf8").matchAll(uses)) {
    if (/^[a-z]+:/.test(spec) || builtin.has(spec.split("/")[0])) continue;
    const got = find(how, spec, file);
    if (got) next.push(got);
    else if (known(how, spec, file)) missing.push(`${spec}, used by ${slash(path.relative(top, file))}`);
  }
}
console.log(JSON.stringify({ reached: seen.size, missing: [...new Set(missing)] }));
