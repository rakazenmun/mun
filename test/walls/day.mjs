import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const win = process.platform === "win32";
process.env.MUN_COMMAND_LIMIT ||= "400000";
process.env.MUN_HOME ||= path.join(os.homedir(), ".mun-day");
const { runTool, endLeft } = await import("../../src/tools.js");
const wall = await import("../../src/wall/wall.js");
const store = await import("../../src/store.js");

const has = (bin) => {
  try {
    execFileSync(win ? "where" : "which", [bin], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const py = win ? "python" : "python3";
const js = (o) => JSON.stringify(o, null, 2);
const pack = (o = {}) => ({ "package.json": js({ name: "day", version: "1.0.0", type: "module", ...o }) });
const git = "git init -q && git config user.name x && git config user.email x@x && git add -A && git commit -qm first";
const venv = win ? ".venv\\Scripts\\python" : ".venv/bin/python";
const own = win ? { "wait.cmd": "@ping -n 4 127.0.0.1 >nul" } : {};
const server = `import http from "node:http";http.createServer((q,r)=>r.end("hello from the server")).listen(process.argv[2]);setTimeout(()=>process.exit(),20000);`;
const get = `const r=await fetch(process.argv[2]);console.log(await r.text());`;

const jobs = [
  ["npm install", "npm", pack({ dependencies: { express: "^4", lodash: "^4" } }), ["npm install --no-audit --no-fund", `node -e "import('express').then(e=>console.log('express',typeof e.default))"`], /express function/],
  ["npm test", "npm", { ...pack({ scripts: { test: "node --test" } }), "a.test.js": `import t from "node:test";import a from "node:assert";t("adds",()=>a.equal(1+1,2));` }, ["npm test"], /pass 1/],
  ["npx tool", "npx", pack(), ["npx -y cowsay hi"], /hi/],
  ["npm global install", "npm", pack(), ["npm install -g is-odd-cli-none || npm ls -g --depth=0"], /./],
  ["vitest", "npm", { ...pack({ scripts: { test: "vitest run" }, devDependencies: { vitest: "^3" } }), "a.test.js": `import {test,expect} from "vitest";test("adds",()=>expect(1+1).toBe(2));` }, ["npm install --no-audit --no-fund", "npm test"], /1 passed/],
  ["jest", "npm", { "package.json": js({ name: "day", scripts: { test: "jest" }, devDependencies: { jest: "^29" } }), "a.test.js": `test("adds",()=>expect(1+1).toBe(2));` }, ["npm install --no-audit --no-fund", "npm test"], /1 passed/],
  ["typescript and tsx", "npm", { ...pack({ devDependencies: { typescript: "^5", tsx: "^4" } }), "a.ts": `const n: number = 2; console.log("ts says", n);`, "tsconfig.json": js({ compilerOptions: { outDir: "out", strict: true } }) }, ["npm install --no-audit --no-fund", "npx tsc", "npx tsx a.ts"], /ts says 2/],
  ["vite build", "npm", { ...pack({ scripts: { build: "vite build" }, devDependencies: { vite: "^6" } }), "index.html": `<h1>hi</h1><script type="module" src="/a.js"></script>`, "a.js": "document.title='x'" }, ["npm install --no-audit --no-fund", "npm run build"], /built in/],
  ["vite dev server", "npm", { ...pack({ devDependencies: { vite: "^6" } }), "index.html": "<h1>dev page</h1>", "get.js": get, "go.js": `import {spawn} from "node:child_process";const v=spawn("npx",["vite","--port","5188","--host","127.0.0.1"],{shell:true,stdio:"inherit"});await new Promise(r=>setTimeout(r,5000));const r=await fetch("http://127.0.0.1:5188/");console.log(await r.text());v.kill();process.exit();` }, ["npm install --no-audit --no-fund", "node go.js"], /dev page/],
  ["server left running", "node", { "package.json": js({ type: "module" }), "s.js": server, "get.js": get, ...own }, [win ? "start /b node s.js 5199" : "node s.js 5199 &", "node get.js http://127.0.0.1:5199/"], /hello from the server/],
  ["eslint and prettier", "npm", { ...pack({ devDependencies: { eslint: "^9", prettier: "^3" } }), "eslint.config.js": "export default [{rules:{'no-unused-vars':'error'}}];", "a.js": "const   a=1" }, ["npm install --no-audit --no-fund", "npx prettier --write a.js", "npx eslint a.js"], /no-unused-vars/],
  ["pnpm", "npx", pack({ dependencies: { "left-pad": "^1" } }), ["npx -y pnpm@9 install", `node -e "import('left-pad').then(e=>console.log('pad',typeof e.default))"`], /pad function/],
  ["yarn", "npx", pack({ dependencies: { "left-pad": "^1" } }), ["npx -y yarn@1 install", `node -e "import('left-pad').then(e=>console.log('pad',typeof e.default))"`], /pad function/],
  ["native addon", "npm", pack({ dependencies: { "better-sqlite3": "^12" } }), ["npm install --no-audit --no-fund", `node -e "import('better-sqlite3').then(D=>console.log('sqlite',new D.default('x.db').prepare('select 1 a').get().a))"`], /sqlite 1/],
  ["playwright", "npm", { ...pack({ dependencies: { playwright: "^1" } }), "a.js": `import {chromium} from "playwright";const b=await chromium.launch();const p=await b.newPage();await p.setContent("<title>it works</title>");console.log(await p.title());await p.screenshot({path:"a.png"});await b.close();` }, ["npm install --no-audit --no-fund", "npx playwright install chromium-headless-shell", "node a.js"], /it works/],
  ["electron", "npm", { ...pack({ main: "m.js", dependencies: { electron: "^38" } }), "m.js": `import {app,BrowserWindow} from "electron";app.whenReady().then(()=>{const w=new BrowserWindow({show:false});w.loadURL("data:text/html,<title>el</title>");w.webContents.on("did-finish-load",()=>{console.log("electron runs");app.exit()})});` }, ["npm install --no-audit --no-fund", process.platform === "linux" ? "xvfb-run -a npx electron . --no-sandbox" : "npx electron ."], /electron runs/],
  ["pip and pytest", py, { "test_a.py": "import requests\ndef test_a():\n    assert requests.__version__\n" }, [`${py} -m venv .venv`, `${venv} -m pip install -q pytest requests`, `${venv} -m pytest -q`], /1 passed/],
  ["pip install --user", py, { "a.py": "import cowsay;print('cow',cowsay.__name__)" }, [`${py} -m pip install -q --user ${process.platform === "win32" ? "" : "--break-system-packages "}cowsay`, `${py} a.py`], /cow cowsay/],
  ["python multiprocessing", py, { "a.py": "import multiprocessing as m\ndef f(x): return x*2\nif __name__=='__main__':\n    with m.Manager() as g, m.Pool(2) as p:\n        d=g.dict(); d['a']=1; print('pool',p.map(f,[1,2]),dict(d))\n" }, [`${py} a.py`], /pool \[2, 4\] \{'a': 1\}/],
  ["uv", "uv", {}, ["uv venv -q u", "uv pip install -q --python u six"], /exit code 0/],
  ["cargo", "cargo", { "Cargo.toml": '[package]\nname="day"\nversion="0.1.0"\nedition="2021"\n[dependencies]\nitoa="1"\n', "src/main.rs": 'fn main(){println!("rust {}",itoa::Buffer::new().format(7));}\n#[test]fn t(){assert_eq!(1,1)}' }, ["cargo run -q", "cargo test -q"], /1 passed|test result: ok/],
  ["go", "go", { "go.mod": "module day\n\ngo 1.21\n", "a.go": 'package main\nimport ("fmt";"rsc.io/quote")\nfunc main(){fmt.Println("go",quote.Go()!="")}\n' }, ["go mod tidy", "go run ."], /go true/],
  ["go test", "go", { "go.mod": "module day\n\ngo 1.21\n", "a_test.go": 'package day\nimport "testing"\nfunc TestA(t *testing.T){}\n' }, ["go test ./..."], /ok\s+day/],
  ["gcc and make", "make", { Makefile: "a: a.c\n\tcc -o a a.c\n", "a.c": '#include <stdio.h>\nint main(){puts("c works");}' }, ["make", win ? "a.exe" : "./a"], /c works/],
  ["ruby bundler", "bundle", { Gemfile: 'source "https://rubygems.org"\ngem "rainbow"\n', "a.rb": 'require "rainbow";puts "ruby #{Rainbow.name}"' }, ["bundle config set --local path vendor", "bundle install --quiet", "bundle exec ruby a.rb"], /ruby Rainbow/],
  ["maven", "mvn", { "pom.xml": '<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>d</groupId><artifactId>d</artifactId><version>1</version><properties><maven.compiler.source>11</maven.compiler.source><maven.compiler.target>11</maven.compiler.target></properties></project>', "src/main/java/A.java": "public class A{public static void main(String[] a){}}" }, ["mvn -q -B package", "java -version"], /version/],
  ["gradle", "gradle", { "settings.gradle": "", "build.gradle": "plugins{id 'java'}\n", "src/main/java/A.java": "public class A{}" }, ["gradle -q --no-daemon build && echo built"], /built/],
  ["dotnet", "dotnet", {}, ["dotnet new console -o app --no-restore", "dotnet run --project app"], /Hello, World/],
  ["php composer", "composer", { "composer.json": js({ require: { "psr/log": "^3" } }) }, ["composer install -q && php -r \"require 'vendor/autoload.php';echo interface_exists('Psr\\\\Log\\\\LoggerInterface')?'php ok':'no';\""], /php ok/],
  ["git basics", "git", { "a.txt": "one" }, [git, "git checkout -qb side && git commit -q --allow-empty -m two && git checkout -q - && git merge -q side && git stash list && git log --oneline && git status -s"], /two/],
  ["git clone", "git", {}, ["git clone -q --depth 1 https://github.com/octocat/Hello-World.git c", "git -C c log --oneline"], /[0-9a-f]{7} /],
  ["git remote and upstream", "git", { "a.txt": "one" }, [git, "git init -q --bare far.git", "git remote add origin ./far.git", "git push -q -u origin HEAD", "git status -sb"], /origin/],
  ["git hooks by husky", "npm", { ...pack({ devDependencies: { husky: "^9" } }), ".husky/pre-commit": "echo hook ran\n" }, [git, "npm install --no-audit --no-fund", "npx husky", "git commit --allow-empty -m two"], /hook ran/],
  ["curl", "curl", {}, ["curl -sS -o page.html -w %{http_code} https://registry.npmjs.org/left-pad"], /200/],
  ["temp files", "node", { "a.cjs": `const fs=require("fs"),os=require("os"),p=require("path");const d=fs.mkdtempSync(p.join(os.tmpdir(),"x-"));fs.writeFileSync(p.join(d,"a"),"1");fs.renameSync(p.join(d,"a"),p.join(d,"b"));console.log("temp",fs.readdirSync(d)[0]);` }, ["node a.cjs"], /temp b/],
  ["/tmp by name", win ? "no" : "node", {}, ["echo one > /tmp/mun-day-x.txt", "cat /tmp/mun-day-x.txt; rm /tmp/mun-day-x.txt"], /^one/m],
  ["docker", "docker", {}, ["docker ps"], /CONTAINER/],
];

const only = process.argv.slice(2);
const picked = jobs.filter(([name]) => !only.length || only.some((o) => name.includes(o)));
const root = path.join(store.home, "day");
const inside = process.env.MUN_WALLS !== "off";

async function play([name, , files, commands, want]) {
  const id = name.replace(/\W+/g, "-");
  const asked = [];
  const go = async (answer) => {
    const folder = path.join(root, `${id}-${answer}`);
    fs.mkdirSync(folder, { recursive: true });
    store.listAgents().push({ id: `${id}-${answer}`, folder: fs.realpathSync.native(folder), rules: [] });
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, f)), { recursive: true });
      fs.writeFileSync(path.join(folder, f), text);
    }
    let out = "";
    for (const command of commands) {
      const ctx = { signal: new AbortController().signal, ask: async (r) => (r.kind === "command" && !r.act ? "allow" : (asked.push(`${r.act} ${r.kind === "path" ? r.target : ""}`), answer)) };
      out = (await runTool({ id, folder: fs.realpathSync.native(folder) }, "run_command", { command, reason: "x" }, ctx).catch((e) => ({ output: `threw ${e.stack}` }))).output;
      if (/^\[host\]\nexit code 0/.test(out)) continue;
      out += `\n(in ${command})`;
      break;
    }
    return out;
  };
  const at = Date.now();
  const out = await go("deny");
  const ms = Date.now() - at;
  const ok = want.test(out);
  const list = [...new Set(asked)];
  const more = ok || !inside ? "" : await go("allow");
  endLeft(id);
  return { ok, fixed: ok || want.test(more), asked: list, out: ok ? "" : out.slice(-1800), more: more.slice(-1800), ms };
}

if (process.env.DAY_OUT) {
  fs.rmSync(root, { recursive: true, force: true });
  await wall.ready(true);
  const all = { wall: wall.info() };
  const left = picked.filter(([, bin]) => has(bin));
  const worker = async () => {
    for (let job; (job = left.shift()); ) {
      const got = (all[job[0]] = await play(job));
      console.error(`${wall.on() ? "on " : "off"} ${job[0]}: ${got.ok ? "ok" : got.fixed ? "ok after a yes" : "failed"}, ${Math.round(got.ms / 1000)}s`);
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.DAY_WIDE) || 4 }, worker));
  fs.writeFileSync(process.env.DAY_OUT, JSON.stringify(all));
  process.exit();
}

const both = ["off", ""].map((walls) => {
  const file = path.join(os.tmpdir(), `day-${walls || "on"}.json`);
  execFileSync(process.execPath, [import.meta.filename, ...only], { stdio: "inherit", env: { ...process.env, MUN_WALLS: walls, MUN_HOME: `${store.home}-${walls || "on"}`, DAY_OUT: file } });
  return JSON.parse(fs.readFileSync(file, "utf8"));
});
console.log(JSON.stringify(both[1].wall));
const sum = {};
const text = (s) => s.replace(/^/gm, "      ");
for (const [name] of picked) {
  const [off, on] = both.map((b) => b[name]);
  const how = !on ? "not on this machine" : !off.ok ? "fails without walls too" : on.ok ? (on.asked.length ? "same, but asked" : "same") : on.fixed ? "needs a yes" : "BROKEN";
  sum[how] = (sum[how] || 0) + 1;
  console.log([name, how, on && `${(off.ms / 1000).toFixed(1)}s ${(on.ms / 1000).toFixed(1)}s`, on?.asked.join(", ")].filter(Boolean).join(" | "));
  if (on && how !== "same") console.log(text(off.ok ? on.out : off.out) + (how === "BROKEN" ? `\n    after yes:\n${text(on.more)}` : ""));
}
console.log(`\nwalls on compared to off: ${JSON.stringify(sum)}`);
