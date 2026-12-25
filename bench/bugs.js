import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const from = new URL("../node_modules/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const head = 'const test = require("node:test");\nconst assert = require("node:assert/strict");\n';
const each = (list, body) => list.map((x) => body(...x)).join("\n");

function copy(name, folder, list) {
  for (const f of list) fs.cpSync(path.join(from, name, f), path.join(folder, f), { recursive: true });
}

function swap(file, old, now) {
  const text = fs.readFileSync(file, "utf8");
  if (text.split(old).length !== 2) throw new Error(`The bug no longer fits ${path.basename(file)}. Pick a new spot for it.`);
  fs.writeFileSync(file, text.replace(old, () => now));
}

const ranges = [["1.2.3", "^1.0.0", true], ["2.0.0", "^1.0.0", false], ["0.2.9", "^0.2.3", true], ["0.3.0", "^0.2.3", false], ["0.0.3", "^0.0.3", true], ["0.0.4", "^0.0.3", false], ["1.2.9", "~1.2.3", true], ["1.3.0", "~1.2.3", false], ["1.5.0", "1.x", true], ["2.1.0", "1.x", false], ["1.0.0", ">=1.0.0 <2.0.0", true], ["3.0.0", "1.0.0 || >=2.5.0", true], ["2.4.9", "1.0.0 || >=2.5.0", false], ["1.2.3-beta.2", "^1.2.3-beta.1", true], ["1.2.2", "1.2.3 - 2.0.0", false], ["1.9.9", "1.2.3 - 2.0.0", true]];
const orders = [["1.0.0", "2.0.0", -1], ["2.0.0", "1.9.9", 1], ["1.0.0-alpha", "1.0.0", -1], ["1.0.0-alpha.1", "1.0.0-alpha.2", -1], ["1.0.0", "1.0.0", 0], ["1.10.0", "1.9.0", 1]];
const yaml = [["a: 1", "{ a: 1 }"], ["a: 0x1f", "{ a: 31 }"], ["a: 0b101", "{ a: 5 }"], ["a: 0o17", "{ a: 15 }"], ["a: -7", "{ a: -7 }"], ["a: 1.5", "{ a: 1.5 }"], ["a: ~", "{ a: null }"], ["a: true", "{ a: true }"], ["a: 'x'", '{ a: "x" }'], ["- 1\\n- 2", "[1, 2]"], ["a:\\n  b: 2", "{ a: { b: 2 } }"], ["a: |\\n  x\\n  y\\n", '{ a: "x\\ny\\n" }'], ["a: >\\n  x\\n  y\\n", '{ a: "x y\\n" }'], ["a: [1, 2]", "{ a: [1, 2] }"], ["a: &x 1\\nb: *x", "{ a: 1, b: 1 }"]];

const planted = [
  {
    id: "caret",
    ask: "^0.2.3 should not match 0.3.0, but satisfies says it does.",
    make(folder) {
      copy("semver", folder, ["bin", "classes", "functions", "internal", "ranges", "index.js", "preload.js", "README.md"]);
      swap(path.join(folder, "classes", "range.js"), "ret = `>=${M}.${m}.${p\n          } <${M}.${+m + 1}.0-0`", "ret = `>=${M}.${m}.${p\n          } <${+M + 1}.0.0-0`");
      return `${head}const { satisfies, compare } = require("..");\n\n${each(ranges, (v, r, ok) => `test("${v} ${ok ? "fits" : "does not fit"} ${r}", () => assert.equal(satisfies("${v}", "${r}"), ${ok}));`)}\n${each(orders, (a, b, n) => `test("compares ${a} with ${b}", () => assert.equal(compare("${a}", "${b}"), ${n}));`)}\n`;
    },
  },
  {
    id: "no-option",
    ask: "I added .option('--no-cheese') and program.cheese is undefined when I don't pass it. It should be true.",
    make(folder) {
      copy("commander", folder, ["index.js", "Readme.md"]);
      swap(path.join(folder, "index.js"), "defaultValue = this._findOption(positiveLongFlag) ? this._getOptionValue(name) : true;", "defaultValue = this._findOption(positiveLongFlag) ? true : this._getOptionValue(name);");
      return `${head}const { Command } = require("..");\n\nconst run = (set, ...args) => {\n  const p = new Command();\n  set(p);\n  p.parse(["node", "x", ...args]);\n  return p;\n};\n\n${[
        ['"--no-cheese is true by default"', 'run((p) => p.option("--no-cheese", "plain")).cheese, true'],
        ['"--no-cheese turns it off"', 'run((p) => p.option("--no-cheese", "plain"), "--no-cheese").cheese, false'],
        ['"a flag is undefined by default"', 'run((p) => p.option("-d, --debug", "more")).debug, undefined'],
        ['"a flag turns on"', 'run((p) => p.option("-d, --debug", "more"), "-d").debug, true'],
        ['"a value is read"', 'run((p) => p.option("-p, --port <n>", "port"), "--port", "80").port, "80"'],
        ['"a value after = is read"', 'run((p) => p.option("-p, --port <n>", "port"), "--port=80").port, "80"'],
        ['"a default value is kept"', 'run((p) => p.option("-p, --port <n>", "port", "3000")).port, "3000"'],
        ['"dashes turn into camel case"', 'run((p) => p.option("--dry-run", "try")).opts().hasOwnProperty("dryRun"), true'],
        ['"an optional value can be left out"', 'run((p) => p.option("-c, --color [name]", "color"), "-c").color, true'],
        ['"other words stay in args"', 'run((p) => p.option("-d", "more"), "a", "b").args.join(), "a,b"'],
      ].map(([n, a]) => `test(${n}, () => assert.equal(${a}));`).join("\n")}\n`;
    },
  },
  {
    id: "octal",
    ask: "Loading the YAML text 'a: 0o17' gives 17, but it should give 15.",
    make(folder) {
      copy("js-yaml", folder, ["lib", "index.js", "README.md"]);
      swap(path.join(folder, "lib", "type", "int.js"), "if (value[1] === 'o') return sign * parseInt(value.slice(2), 8)", "if (value[1] === 'o') return sign * parseInt(value.slice(2), 10)");
      return `${head}const { load } = require("..");\n\n${each(yaml, (t, v) => `test(${JSON.stringify(t.replaceAll("\\n", " / "))}, () => assert.deepEqual(load("${t}"), ${v}));`)}\n`;
    },
  },
  {
    id: "max-age",
    ask: "serialize('a', 'b', { maxAge: 1.9 }) gives Max-Age=2. It should round down to 1.",
    make(folder) {
      copy("cookie", folder, ["index.js", "README.md"]);
      swap(path.join(folder, "index.js"), "Math.floor(opt.maxAge)", "Math.round(opt.maxAge)");
      return `${head}const { serialize, parse } = require("..");\n\n${each([["{ maxAge: 1.9 }", "a=b; Max-Age=1"], ["{ maxAge: 0 }", "a=b; Max-Age=0"], ["{ path: '/' }", "a=b; Path=/"], ["{ secure: true }", "a=b; Secure"], ["{ httpOnly: true }", "a=b; HttpOnly"], ["{ sameSite: 'lax' }", "a=b; SameSite=Lax"], ["{ domain: 'x.com' }", "a=b; Domain=x.com"]], (o, t) => `test("serialize with ${o}", () => assert.equal(serialize("a", "b", ${o}), "${t}"));`)}\ntest("parse reads two cookies", () => assert.equal(parse("a=1; b=2").b, "2"));\n`;
    },
  },
];

function setup(bug, folder) {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(path.join(folder, "test"), { recursive: true });
  fs.writeFileSync(path.join(folder, "test", "index.test.js"), bug.make(folder));
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name: bug.id, version: "1.0.0", main: "index.js", scripts: { test: "node --test" } }, null, 2) + "\n");
}

export const bugs = planted.map((b) => ({
  ...b,
  command: "npm test",
  setup: (folder) => setup(b, folder),
  check: (folder) => fs.writeFileSync(path.join(folder, "test", "index.test.js"), b.make(fs.mkdtempSync(path.join(os.tmpdir(), "mun-bug-")))),
}));
