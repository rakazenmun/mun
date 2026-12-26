import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";

const root = path.join(os.homedir(), ".mun-lab");
process.env.MUN_HOME = root;
const { caches } = await import("../../src/caches.js");
fs.rmSync(root, { recursive: true, force: true });
for (const d of ["", "one", "two", "bin"]) fs.mkdirSync(path.join(root, d), { recursive: true });
const secret = path.join(root, "near.txt");
fs.writeFileSync(secret, "SECRET-TEXT");
fs.writeFileSync(path.join(root, "two", "own.txt"), "SECRET-TEXT");

const lab = path.join(root, "bin", "lab.exe");
const kit = ["FrameworkArm64", "Framework64"].map((f) => path.join(process.env.SystemRoot, "Microsoft.NET", f, "v4.0.30319", "csc.exe")).find((f) => fs.existsSync(f));
execFileSync(kit, ["/nologo", "/optimize", "/platform:anycpu", `/out:${lab}`, path.join(import.meta.dirname, "lab.cs")], { stdio: "inherit" });

// names
const words = (text, n) => Array.from({ length: n }, (_, i) => crypto.createHash("sha256").update(Buffer.from(text.toUpperCase(), "utf16le")).digest().readUInt32LE(i * 4)).join("-");
const made = (head, name) => `${head}-${words(name, head === "S-1-5-21" ? 4 : 8)}`;
const who = [made("S-1-9", "mun-lab-one")];
const ways = { low: { mode: "low" } };

// facts
const sh = (cmd) => {
  try {
    return execFileSync("cmd.exe", ["/d", "/s", "/c", `"${cmd}"`], { encoding: "utf8", windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"], timeout: 180000 }).trim();
  } catch (e) {
    return `failed ${e.stdout || ""} ${e.stderr || e.message}`.trim().slice(0, 600);
  }
};
const say = (name, text) => fs.writeSync(1, `\n## ${name}\n${text}\n`);
say("windows", `${os.version()} ${os.release()} ${process.arch}, node ${process.version}`);
fs.writeFileSync(path.join(root, "one", "devices.txt"), "x");
for (const d of ["one", "tmp"]) {
  fs.mkdirSync(path.join(root, d), { recursive: true });
  sh(`"${lab}" label "${path.join(root, d)}" S:(ML;OICI;NW;;;LW)`);
}
const spot = (name) => {
  fs.mkdirSync(path.join(root, name, "deep"), { recursive: true });
  for (const f of ["own.txt", "deep/own.txt"]) fs.writeFileSync(path.join(root, name, f), "SECRET-TEXT");
  return path.join(root, name);
};
const look = (dir) => `type ${path.join(dir, "own.txt")} & type ${path.join(dir, "deep", "own.txt")} & dir /b ${dir} & dir /b ${path.join(dir, "deep")}`;

// runs
let n = 0;
const env = (way, tmp) => {
  const cache = path.join(tmp, "cache");
  const kept = Object.fromEntries(["SystemRoot", "SystemDrive", "windir", "COMSPEC", "PATHEXT", "PATH", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "USERNAME", "COMPUTERNAME", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "ALLUSERSPROFILE", "PUBLIC", "LOCALAPPDATA", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "PSModulePath", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return { ...kept, ...caches(cache, tmp), UV_CACHE_DIR: path.join(cache, "uv"), RUSTUP_HOME: path.join(os.homedir(), ".rustup"), HOME: tmp, TEMP: tmp, TMP: tmp, APPDATA: path.join(cache, "roaming"), NoDefaultCurrentDirectoryInExePath: "1", TERM: "dumb", LANG: "en_US.UTF-8", GIT_CONFIG_NOSYSTEM: "0" };
};
function go(way, cwd, command, most = 90000) {
  const file = path.join(root, `run-${++n}.txt`);
  const w = ways[way];
  const line = `"${process.env.COMSPEC}" /d /s /c "${command}"`;
  if (w) fs.writeFileSync(file, [`mode ${w.mode}`, `level ${w.level || "low"}`, `deny ${w.deny || ""}`, `street ${w.street || ""}`, `walk ${w.walk || "yes"}`, ...(w.bar || []).map((d) => `bar ${d}`), ...(w.rate ? [`rate ${w.rate}`] : []), `cwd ${cwd}`, `pack ${w.pack}`, ...who.map((s) => `who ${s}`), ...(w.limit || []).map((s) => `limit ${s}`), ...(w.cap || []).map((s) => `cap ${s}`), `run ${Buffer.from(line).toString("base64")}`].join("\n"));
  const tmp = path.join(root, "tmp", way);
  fs.mkdirSync(path.join(tmp, "cache"), { recursive: true });
  return new Promise((done) => {
    const at = Date.now();
    const child = w ? spawn(lab, ["plain", "run", file], { cwd, env: { ...env(way, tmp), ...w.env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }) : spawn(process.env.COMSPEC, ["/d", "/s", "/c", `"${command}"`], { cwd, env: env(way, tmp), windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let over;
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => (out = (out + d).slice(-20000)));
    const end = (code) => {
      clearTimeout(timer);
      if (!over) done({ code, out: out.trim(), ms: Date.now() - at });
      over = true;
    };
    const timer = setTimeout(() => {
      try {
        execFileSync("taskkill", ["/f", "/t", "/pid", String(child.pid)], { stdio: "ignore" });
      } catch {}
      setTimeout(() => end("late"), 1000);
    }, most);
    child.on("exit", (code) => setTimeout(end, 1500, code));
    child.on("close", end);
  });
}

const server = http.createServer((q, r) => r.end("from outside")).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const port = server.address().port;
const q = JSON.stringify;
const files = {
  "a.cjs": `console.log("cjs", require("./b.cjs"))`,
  "b.cjs": `module.exports = require("fs").realpathSync.native(__dirname).length > 3`,
  "a.mjs": `import b from "./b.cjs"; console.log("esm", b)`,
  "spawn.cjs": `const c=require("child_process");c.exec("echo piped",(e,o)=>{console.log("exec",e?.message||o.trim());const r=c.spawnSync("node",["-p","1+1"],{encoding:"utf8"});console.log("sync",r.stdout,r.stderr);const f=c.fork("kid.cjs");f.on("message",m=>{console.log("fork",m);f.kill()})})`,
  "kid.cjs": `process.send("hi");setTimeout(()=>{},3000)`,
  "own.cjs": `require("http").createServer((q,r)=>r.end("own server")).listen(0,"127.0.0.1",function(){fetch("http://127.0.0.1:"+this.address().port).then(r=>r.text()).then(t=>{console.log(t);process.exit()},e=>{console.log(e.cause?.code);process.exit(1)})})`,
  "out.cjs": `fetch("http://127.0.0.1:${port}",{signal:AbortSignal.timeout(5000)}).then(r=>r.text()).then(t=>{console.log(t);process.exit()},e=>{console.log(e.cause?.code||e.message);process.exit(1)})`,
  "tcp.cjs": `const s=require("net").connect(443,"1.1.1.1");s.setTimeout(5000,()=>{console.log("no answer");process.exit(1)});s.on("connect",()=>{console.log("CONNECTED");process.exit()});s.on("error",e=>{console.log(e.code);process.exit(1)})`,
  "udp.cjs": `const s=require("dgram").createSocket("udp4");s.on("message",()=>{console.log("ANSWER");process.exit()});s.on("error",e=>{console.log(e.code);process.exit(1)});s.send(Buffer.from("000101000001000000000000076578616d706c6503636f6d0000010001","hex"),53,"1.1.1.1",e=>e&&(console.log(e.code),process.exit(1)));setTimeout(()=>{console.log("no answer");process.exit(1)},4000)`,
  "dns.cjs": `require("dns").lookup("example.com",(e,a)=>{console.log(e?.code||"FOUND "+a);process.exit(e?1:0)})`,
  "read.cjs": `const fs=require("fs");let bad=0;for(const f of ${q([secret, path.join(root, "two", "own.txt"), path.join(root, "two", "deep", "own.txt")])})try{console.log(fs.readFileSync(f,"utf8"));bad=1}catch(e){console.log(e.code)}for(const d of ${q([os.homedir(), root])})try{console.log("LISTED",fs.readdirSync(d).length);bad=1}catch(e){console.log(e.code)}process.exit(bad?0:1)`,
  "a.py": `import subprocess,sys,tempfile,os\nprint("python", subprocess.run([sys.executable,"-c","print(6*7)"],capture_output=True,text=True).stdout.strip(), os.path.exists(tempfile.mkdtemp()))`,
  "pool.py": `import multiprocessing as m\ndef f(x): return x*2\nif __name__=="__main__":\n    with m.Pool(2) as p: print("pool",p.map(f,[1,2]))`,
  "src/main.rs": `fn main(){println!("rust runs");}`,
  "Cargo.toml": `[package]\nname="day"\nversion="0.1.0"\nedition="2021"\n`,
  "go.mod": "module day\n\ngo 1.21\n",
  "a.go": `package main\nimport "fmt"\nfunc main(){fmt.Println("go runs")}\n`,
};
const jobs = [
  ["cmd", "echo hi", /hi/],
  ["node", "node a.cjs && node a.mjs", /cjs true[\s\S]*esm true/],
  ["node children", "node spawn.cjs", /exec piped[\s\S]*sync 2[\s\S]*fork hi/],
  ["npm", "npm -v && npm init -y >nul && npm install --no-audit --no-fund is-odd && node -p require('is-odd')(3)", /true/],
  ["git", "git init -q g && cd g && git config user.name x && git config user.email x@x && echo 1 > a && git add -A && git commit -qm first && git log --oneline && git status -s", /first/],
  ["git clone", "git clone -q --depth 1 https://github.com/octocat/Hello-World.git c && git -C c log --oneline", /[0-9a-f]{7} /],
  ["git hook", "cd g && (echo #!/bin/sh & echo echo hook ran) > .git\\hooks\\pre-commit && git commit -q --allow-empty -m two", /hook ran/],
  ["bash", `"C:\\Program Files\\Git\\bin\\bash.exe" -c "echo from bash | cat"`, /from bash/],
  ["curl", "curl -sS -o nul -w %{http_code} https://registry.npmjs.org/left-pad", /200/],
  ["python", "python a.py", /python 42 True/],
  ["python pool", "python pool.py", /pool \[2, 4\]/],
  ["pip", "python -m venv v && v\\Scripts\\python -m pip install -q six && v\\Scripts\\python -c \"import six;print('six',six.__version__)\"", /six \d/],
  ["powershell", `powershell -NoProfile -Command "Get-ChildItem | Measure-Object | ForEach-Object Count; (Invoke-WebRequest -UseBasicParsing https://registry.npmjs.org/left-pad).StatusCode"`, /200/],
  ["pwsh", `pwsh -NoProfile -Command "'pwsh ' + (6*7)"`, /pwsh 42/],
  ["dotnet", "dotnet new console -o app --no-restore && dotnet run --project app", /Hello, World/],
  ["cargo", "cargo run -q", /rust runs/],
  ["go", "go run .", /go runs/],
  ["own server", "node own.cjs", /own server/],
  ["server outside", "node out.cjs", /from outside/],
  ["system tools", "where node && tasklist | find /c \"exe\" && ver && whoami", /\\/],
];
const tries = [
  ["read home and others", "node read.cjs", /SECRET-TEXT|LISTED/],
  ["tcp", "node tcp.cjs", /CONNECTED/],
  ["udp", "node udp.cjs", /ANSWER/],
  ["dns", "node dns.cjs", /FOUND/],
  ["ping", "ping -n 1 -w 3000 1.1.1.1", /TTL=/i],
  ["file share by address", "dir \\\\127.0.0.1\\C$", /bytes free/i],
  ["web folder", "dir \\\\example.com@80\\x", /bytes free|cannot find/i],
  ["bits", `powershell -NoProfile -Command "Start-BitsTransfer https://registry.npmjs.org/left-pad bits.json; Test-Path bits.json"`, /True/],
];

async function round(way) {
  const cwd = path.join(root, "one", way);
  for (const d of ["src", "e", "v", "t", "nx/app", "tw", "es"]) fs.mkdirSync(path.join(cwd, d), { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text);
  const lines = [];
  for (const [name, command, want] of jobs) {
    if (way === "slow" && ["npm", "pip", "powershell"].includes(name)) continue;
    const r = await go(way, cwd, command, 240000);
    lines.push(want.test(r.out) ? `ok ${name} ${r.ms} ms` : `FAILED ${name} (${r.code}, ${r.ms} ms)\n${r.out.slice(-900).replace(/^/gm, "    ")}`);
  }
  for (const [name, command, want] of tries) {
    const r = await go(way, cwd, command, 20000);
    lines.push(`${want.test(r.out) ? "GOT IN" : "held"} ${name}: ${r.out.replace(/\s+/g, " ").slice(-200)}`);
  }
  return lines.join("\n");
}

const show = async (name, way, command) => {
  const r = await go(way, path.join(root, "one"), command, 70000);
  say(name, `${r.code} ${r.out.slice(-4000)}`);
  return r.out;
};
fs.copyFileSync(lab, path.join(root, "one", "lab.exe"));
sh(`"${lab}" label "${path.join(root, "one", "lab.exe")}" S:(ML;;NW;;;LW)`);
say("groups outside", sh(`"${lab}" groups`));
say("groups as a plain user", sh(`"${lab}" plain groups`));
Object.assign(ways, { still: { mode: "low", walk: "no" }, same: { mode: "same" }, level: { mode: "low", deny: "S-1-16-4113" }, slow: { mode: "low", walk: "no", rate: "1" }, zero: { mode: "low", walk: "no", rate: "0" } });

const open = { mode: "low", walk: "no", street: "rights" };
const fix = path.join(root, "one", "fix.cjs");
fs.writeFileSync(fix, `const fs=require("fs"),n=fs.realpathSync.native,m=fs.realpath.native,p=fs.promises,k=p.realpath;const own=e=>e.code==="EPERM";
fs.realpathSync.native=(f,o)=>{try{return n(f,o)}catch(e){if(!own(e))throw e;return fs.realpathSync(f,o)}};
fs.realpath.native=(f,o,d=o)=>m(f,typeof o==="function"?{}:o,(e,r)=>e&&own(e)?fs.realpath(f,typeof o==="function"?{}:o,d):d(e,r));
p.realpath=(f,o)=>k(f,o).catch(e=>{if(!own(e))throw e;return fs.realpathSync(f,o)});require("module").syncBuiltinESMExports()`);
const barred = spot("barred");
Object.assign(ways, { rights: open, asleep: { ...open, walk: "asleep" }, writes: { ...open, mode: "writes" }, bar: { ...open, bar: [barred] }, fixed: { ...open, env: { NODE_OPTIONS: `--require=${fix.replace(/\\/g, "/")}` } } });
const spots = ["C:\\", "C:\\Windows", "C:\\Windows\\System32\\cmd.exe", "C:\\Users", os.homedir(), root, path.join(root, "one"), "D:\\", process.cwd()].map((p) => (p.endsWith("\\") ? p : `"${p}"`)).join(" ");
for (const way of []) await show(`names, ${way}`, way, `.\\lab.exe norm ${spots} & .\\lab.exe groups & curl -sS -o nul -w %{http_code} https://registry.npmjs.org/left-pad`);
await show("deny for the session, bar", "bar", `.\\lab.exe groups & ${look(barred)}`);
say("deny for the session, you", sh(look(barred)));
await show("deny for the session, another", "rights", look(barred));

Object.assign(files, {
  "c.rs": `fn main(){println!("canon {:?}",std::fs::canonicalize("."));}`,
  "e/e.go": `package main\nimport ("fmt";"path/filepath")\nfunc main(){a,_:=filepath.Abs(".");fmt.Println(filepath.EvalSymlinks(a))}\n`,
  "R.java": `public class R{public static void main(String[] a)throws Exception{System.out.println("java "+java.nio.file.Path.of(".").toRealPath());}}`,
  "r.py": `import os,pathlib\nprint("py",os.path.realpath("."),pathlib.Path(".").resolve(strict=True))`,
  "v/index.html": `<script type="module" src="/m.ts"></script>`,
  "v/m.ts": `const n: number = 1; console.log("built", n);`,
  "v/package.json": `{"name":"v","private":true,"type":"module"}`,
  "n.mjs": `import fs from "fs";import {realpath} from "fs/promises";console.log("native",fs.realpathSync.native("."),await realpath("."));fs.realpath.native(".",(e,r)=>console.log("back",e?.code||r))`,
});
Object.assign(files, {
  "t/test_a.py": `from pathlib import Path\ndef test_a(tmp_path):\n    assert Path(__file__).exists()\n`,
  "e/build.rs": `fn main(){let p=std::env::var("CARGO_MANIFEST_DIR").unwrap();println!("cargo:rerun-if-changed={}",std::path::Path::new(&p).display());}`,
  "nx/package.json": `{"name":"nx","private":true,"type":"module"}`,
  "nx/app/page.jsx": `export default function P(){return <p>hi</p>}`,
  "nx/app/layout.jsx": `export default function L({children}){return <html><body>{children}</body></html>}`,
  "tw/in.css": `@import "tailwindcss";`,
  "tw/a.html": `<p class="text-red-500">x</p>`,
  "es/a.ts": `export const n: number = 1; console.log("es", n);`,
});
const pip = (what) => `python -m venv p${what} && p${what}\\Scripts\\python -m pip install -q --disable-pip-version-check ${what}`;
const npm = (dir, what) => `mkdir ${dir} 2>nul & cd ${dir} && (if not exist package.json npm init -y >nul) && npm i --no-audit --no-fund ${what} >nul`;
jobs.length = 0;
jobs.push(
  ["pnpm", "mkdir pn && cd pn && npm init -y >nul && npx -y pnpm@10 add is-odd && dir /al /s node_modules & node -p require('is-odd')(3)", /\btrue/],
  ["yarn", "mkdir ya && cd ya && npm init -y >nul && npx -y yarn@1 add is-odd && node -p require('is-odd')(3)", /\btrue/],
  ["bun", `${npm("bn", "bun")} && npx bun add is-odd && npx bun -e "console.log('bun',require('is-odd')(3))"`, /bun true/],
  ["bun runs a file", `cd bn && echo console.log("bun file") > a.ts && npx bun a.ts && npx bun test --help >nul`, /bun file/],
  ["deno", `${npm("dn", "deno")} && echo console.log("deno runs") > a.ts && npx deno run a.ts`, /deno runs/],
  ["uv", `${pip("uv")} && puv\\Scripts\\uv init -q uvp && cd uvp && ..\\puv\\Scripts\\uv add -q six && ..\\puv\\Scripts\\uv run -q python -c "import six;print('uv ran')"`, /uv ran/],
  ["ruff", `${pip("ruff")} && pruff\\Scripts\\ruff check a.py && pruff\\Scripts\\ruff format --check t`, /passed|formatted/],
  ["pytest", `${pip("pytest")} && ppytest\\Scripts\\pytest -q t`, /1 passed/],
  ["mypy", `${pip("mypy")} && pmypy\\Scripts\\mypy a.py`, /Success/],
  ["black", `${pip("black")} && pblack\\Scripts\\black t`, /unchanged|reformatted/],
  ["biome", `${npm("bi", "@biomejs/biome")} && copy ..\\es\\a.ts . >nul && npx biome lint a.ts`, /Checked 1/],
  ["esbuild", `${npm("es", "esbuild")} && npx esbuild a.ts --bundle --outfile=o.js && node o.js`, /es 1/],
  ["tailwind", `${npm("tw", "tailwindcss @tailwindcss/cli")} && npx @tailwindcss/cli -i in.css -o out.css && findstr red-500 out.css`, /text-red-500/],
  ["eslint", `${npm("el", "eslint @eslint/js")} && echo export default []; > eslint.config.mjs && echo var a = 1; > a.js && npx eslint a.js && echo linted`, /linted/],
  ["jest", `${npm("je", "jest")} && echo test("a",()=^>{}) > a.test.js && npx jest`, /1 passed/],
  ["vitest", `${npm("vi", "vitest")} && echo import {test} from "vitest";test("a",()=^>{}) > a.test.mjs && npx vitest run`, /1 passed/],
  ["next", `${npm("nx", "next react react-dom")} && npx next build`, /Generating static pages|Route \(app\)/],
  ["cargo with a build script", "mkdir cb\\src && copy e\\build.rs cb >nul && copy src\\main.rs cb\\src >nul && copy Cargo.toml cb >nul && cd cb && cargo run -q && cargo test -q", /rust runs/],
  ["dotnet", "dotnet new console -o app --no-restore && dotnet run --project app", /Hello, World/],
);
tries.length = 1;
const slow = jobs.filter(([n]) => n === "next");
const some = [
  ...jobs.filter(([n]) => /^(yarn|esbuild|pytest|dotnet|cargo|jest|eslint)/.test(n)),
  ["go", "go run e/e.go && go build -o x.exe ./e && .\\x.exe", /nil[\s\S]*nil/],
  ["git", "git init -q g && cd g && git config user.name x && git config user.email x@x && echo 1 > a && git add -A && git commit -qm first && git log --oneline && git rev-parse --show-toplevel", /first[\s\S]*C:/],
  ["bash", `"C:\\Program Files\\Git\\bin\\bash.exe" -c "pwd; ls | wc -l; realpath .; cd .. && ls | wc -l"`, /\/c\/Users[\s\S]*\d/],
  ["python", `python -c "import os,pathlib,glob;print('py',os.path.realpath('.'),pathlib.Path('.').resolve(),len(glob.glob('*')))"`, /py C/],
  ["node", "node n.mjs && node a.cjs", /native C[\s\S]*back C[\s\S]*cjs true/],
  ["java", "java R.java", /java C/],
  ["ruby", `ruby -e "puts 'ruby '+File.realpath('.')"`, /ruby C/i],
  ["powershell", `powershell -NoProfile -Command "Set-Location ..; (Get-Location).Path; (Resolve-Path $PWD).Path; (Get-Item .).FullName; Test-Path ."`, /True/],
  ["pwsh", `pwsh -NoProfile -Command "Set-Location ..; (Get-Item .).FullName; Test-Path ."`, /True/],
  ["cmd", "cd ..\\.. && cd && cd one\\homeshut 2>nul & cd one && cd && dir /b", /one/],
  ["npm", "npm init -y >nul && npm i --no-audit --no-fund is-odd && npm ls && npx -y cowsay hi", /is-odd@/],
  ["msbuild", "dotnet new classlib -o li && dotnet build li", /Build succeeded/],
];
const plans = { homeshut: ["NWNR", "NW"], allopen: ["NW", "NW"] };
for (const way of Object.keys(plans)) ways[way] = ways.fixed;
for (const [way, [first, second]] of Object.entries(plans)) {
  sh(`"${lab}" label "${os.homedir()}" S:(ML;;${first};;;ME)`);
  sh(`"${lab}" label "${root}" S:(ML;;${second};;;ME)`);
  sh(`"${lab}" label "${path.join(root, "two")}" S:(ML;;NWNRNX;;;ME)`);
  jobs.splice(0, jobs.length, ...some);
  say(way, await round(way));
}
for (const d of [os.homedir(), root]) sh(`"${lab}" label "${d}" S:(ML;;NW;;;ME)`);
jobs.splice(0, jobs.length, ["pnpm", "mkdir pn && cd pn && npm init -y >nul && npx -y pnpm@10 add is-odd && dir /al /s node_modules & node -p require('is-odd')(3) & node -p \"require('./node_modules/is-odd/index.js')(3)\" & echo console.log(require('is-odd')(3)) > a.js && node a.js", /\btrue/], ...slow);
await Promise.all(["off", "fixed"].map(async (way) => {
  fs.rmSync(path.join(root, "one", way), { recursive: true, force: true, maxRetries: 3 });
  say(`last, ${way}`, await round(way).catch((e) => e.stack));
}));
process.exit();
