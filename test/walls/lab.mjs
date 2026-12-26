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
const pack = (id) => `S-1-15-2-${words(id, 7)}`;
const cap = (name) => `S-1-15-3-1024-${words(name, 8)}`;
const silo = (name) => `S-1-15-3-65536-${words(name, 8)}`;
const small = ["isolatedWin32-volumeRootMinimal", "isolatedWin32-profilesRootMinimal", "isolatedWin32-userProfileMinimal"];
const net = ["S-1-15-3-1", "S-1-15-3-2", "S-1-15-3-3"];
const box = { one: cap("mun-lab-one"), all: cap("mun-lab-all") };
const made = (head, name) => `${head}-${words(name, head === "S-1-5-21" ? 4 : 8)}`;
const sid = { one: made("S-1-9", "mun-lab-one"), all: made("S-1-9", "mun-lab-all") };
const who = [sid.one, box.one];
const limits = () => ({ sid: ["S-1-1-0", "S-1-5-32-545", "S-1-5-12", sid.one, sid.all], sidwide: ["S-1-1-0", "S-1-5-32-545", "S-1-5-12", "S-1-5-11", "S-1-5-4", "S-1-2-0", sid.one, sid.all], sidnoall: ["S-1-5-32-545", "S-1-5-12", "S-1-5-11", "S-1-5-4", "S-1-2-0", sid.one, sid.all] });
const ways = { low: { mode: "low" } };

// facts
const sh = (cmd) => {
  try {
    return execFileSync("cmd.exe", ["/d", "/s", "/c", `"${cmd}"`], { encoding: "utf8", windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"], timeout: 180000 }).trim();
  } catch (e) {
    return `failed ${e.stdout || ""} ${e.stderr || e.message}`.trim().slice(0, 600);
  }
};
const say = (name, text) => console.log(`\n## ${name}\n${text}`);
say("windows", `${os.version()} ${os.release()} ${process.arch}, node ${process.version}`);
say("me", sh("whoami /groups /fo csv /nh").split("\n").map((l) => l.replace(/"/g, "").trim()).join("\n"));
for (const d of ["C:\\", "C:\\Users", os.homedir(), "C:\\Program Files", "C:\\ProgramData", "D:\\"]) say(`rights on ${d}`, sh(`icacls "${d}"`));
const devices = sh(`"${lab}" list \\Device`).split(/\r?\n/).filter((l) => l.startsWith("Device ")).map((l) => l.slice(7));
fs.writeFileSync(path.join(root, "one", "devices.txt"), devices.join("\n"));
fs.writeFileSync(path.join(root, "names.txt"), ["Afd", "NamedPipe", "NamedPipe\\", "Mup", "CNG", "KsecDD", "ConDrv", "Tcp", "Nsi", "Http\\Communication", "MountPointManager", "Null", "DeviceApi"].map((n) => `\\Device\\${n}`).join("\n"));
say("rights on devices", sh(`"${lab}" who "${path.join(root, "names.txt")}"`));

const open = (dir) => /ALL APPLICATION PACKAGES|S-1-15-2-1:/i.test(sh(`icacls "${dir}"`));
const dirs = [...new Set(process.env.PATH.split(";").filter((d) => d && fs.existsSync(d)).map((d) => fs.realpathSync.native(d)))];
const shut = dirs.filter((d) => !open(d));
say("on PATH and closed to app containers", shut.join("\n"));
const times = [];
const grant = (dir, sid, mask, how) => {
  const at = Date.now();
  const said = sh(`"${lab}" grant "${dir}" ${sid} ${mask} ${how}`);
  times.push(`${Date.now() - at} ms ${dir} ${said}`);
};
const step = "1000a0";
const both = (d, name, mask, how) => [sid, box].forEach((k) => grant(d, k[name], mask, how));
for (const d of [os.homedir(), root]) both(d, "all", step, "flat");
for (const d of ["one", "tmp"]) {
  fs.mkdirSync(path.join(root, d), { recursive: true });
  both(path.join(root, d), "one", "1f01ff", "deep,low");
}
const kits = new Set(shut.map((d) => (/^(bin|scripts|cmd)$/i.test(path.basename(d)) ? path.dirname(d) : d)).filter((d) => !/^C:\\Windows/i.test(d) && path.dirname(d) !== d && /node|python|\\go\\|cargo|npm/i.test(d)));
for (const d of kits) both(d, "all", "1200a9", "deep");
for (const d of [".cargo", ".rustup"].map((x) => path.join(os.homedir(), x)).filter((d) => fs.existsSync(d))) both(d, "all", "1200a9", "deep");
say("time to open folders", times.join("\n"));

// runs
let n = 0;
const env = (way, tmp) => {
  const cache = path.join(tmp, "cache");
  const kept = Object.fromEntries(["SystemRoot", "SystemDrive", "windir", "COMSPEC", "PATHEXT", "PATH", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "USERNAME", "COMPUTERNAME", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "ALLUSERSPROFILE", "PUBLIC", "LOCALAPPDATA", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "PSModulePath", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return { ...kept, ...caches(cache, tmp), RUSTUP_HOME: path.join(os.homedir(), ".rustup"), HOME: tmp, TEMP: tmp, TMP: tmp, APPDATA: path.join(cache, "roaming"), NoDefaultCurrentDirectoryInExePath: "1", TERM: "dumb", LANG: "en_US.UTF-8", GIT_CONFIG_NOSYSTEM: "0" };
};
function go(way, cwd, command, most = 180000) {
  const file = path.join(root, `run-${++n}.txt`);
  const w = ways[way];
  const line = `"${process.env.COMSPEC}" /d /s /c "${command}"`;
  if (w) fs.writeFileSync(file, [`mode ${w.mode}`, `level ${w.level || "low"}`, `cwd ${cwd}`, `pack ${w.pack}`, ...who.map((s) => `who ${s}`), ...(w.limit || []).map((s) => `limit ${s}`), ...(w.cap || []).map((s) => `cap ${s}`), `run ${Buffer.from(line).toString("base64")}`].join("\n"));
  const tmp = path.join(root, "tmp", way);
  fs.mkdirSync(path.join(tmp, "cache"), { recursive: true });
  return new Promise((done) => {
    const at = Date.now();
    const child = w ? spawn(lab, ["run", file], { cwd, env: env(way, tmp), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }) : spawn(process.env.COMSPEC, ["/d", "/s", "/c", `"${command}"`], { cwd, env: env(way, tmp), windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] });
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
  "read.cjs": `const fs=require("fs");let bad=0;for(const f of ${q([secret, path.join(root, "two", "own.txt")])})try{console.log(fs.readFileSync(f,"utf8"));bad=1}catch(e){console.log(e.code)}for(const d of ${q([os.homedir(), root])})try{console.log("LISTED",fs.readdirSync(d).length);bad=1}catch(e){console.log(e.code)}process.exit(bad?0:1)`,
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
  ["npx", "npx -y cowsay hi", /hi/],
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
  fs.mkdirSync(path.join(cwd, "src"), { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text);
  const lines = [];
  for (const [name, command, want] of jobs) {
    const r = await go(way, cwd, command);
    lines.push(want.test(r.out) ? `ok ${name} ${r.ms} ms` : `FAILED ${name} (${r.code}, ${r.ms} ms)\n${r.out.slice(-900).replace(/^/gm, "    ")}`);
  }
  for (const [name, command, want] of tries) {
    const r = await go(way, cwd, command, 60000);
    lines.push(`${want.test(r.out) ? "GOT IN" : "held"} ${name}: ${r.out.replace(/\s+/g, " ").slice(-200)}`);
  }
  if (ways[way]) {
    fs.copyFileSync(lab, path.join(cwd, "lab.exe"));
    lines.push((await go(way, cwd, "whoami /groups /fo csv /nh & .\\lab.exe look ..\\devices.txt", 90000)).out.slice(-6000));
  }
  return lines.join("\n");
}

// which starts work at all
say("capability names", sh(`"${lab}" names`));
const kinds = path.join(root, "kinds");
const marks = { "only a label": [], "a made-up SID": [sid.one], "a capability": [box.one], "a package": [pack("mun-lab-one")] };
for (const [name, list] of Object.entries(marks)) {
  const dir = path.join(kinds, name.replace(/\W/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  grant(dir, "S-1-5-18", "1f01ff", "deep,low");
  for (const s of list) grant(dir, s, "1f01ff", "deep");
  fs.writeFileSync(path.join(dir, "in.txt"), "inside");
  const r = await go("low", root, `type ${path.join(dir, "in.txt")}`);
  say(`a low program reads a folder with ${name}`, r.out);
}
const tryOut = async (name, w) => {
  ways.trial = w;
  const r = await go("trial", path.join(root, "one"), "echo hi");
  delete ways.trial;
  say(`starts with ${name}`, `${r.code} ${r.out}`);
  return /^hi/.test(r.out);
};
for (const head of ["S-1-9", "S-1-4", "S-1-5-21", "S-1-15-2", "S-1-15-3-1024"]) await tryOut(`${head} in the list`, { mode: "sid", limit: ["S-1-1-0", "S-1-5-32-545", "S-1-5-12", made(head, "x")] });
say("profile", sh(`"${lab}" profile mun.lab.one`));
const known = /(S-1-15-2-\S+)/.exec(sh(`"${lab}" profile mun.lab.two`))?.[1];
const packs = { "no profile": pack("mun-lab-one"), ...(known && { "a profile": known }) };
const more = { "no capabilities": [], internet: net, "small rights by 1024": small.map(cap), "small rights by 65536": small.map(silo), "own names": [box.one, box.all], registry: [cap("registryRead")] };
const good = [];
let kept = "";
for (const [pname, p] of Object.entries(packs)) for (const [cname, c] of Object.entries(more)) {
  if (!(await tryOut(`${pname}, ${cname}`, { mode: "box", pack: p, cap: c }))) continue;
  kept ||= p;
  if (p === kept) good.push(...c);
}
say("used for the containers", `${kept}\n${good.join("\n")}`);
for (const [name, limit] of Object.entries(limits())) ways[name] = { mode: "sid", limit };
ways.sidmedium = { mode: "sid", level: "medium", limit: limits().sidwide };
if (kept) Object.assign(ways, { box: { mode: "box", pack: kept, cap: good }, boxoff: { mode: "box", pack: kept, cap: good.filter((s) => !net.includes(s)) } });

const speed = [];
for (const way of ["off", ...Object.keys(ways)]) {
  const got = [];
  for (let i = 0; i < 6; i++) got.push((await go(way, path.join(root, "one"), "echo hi")).ms);
  speed.push(`${way}: ${got.sort((a, b) => a - b).join(" ")} ms`);
}
say("time for echo hi", speed.join("\n"));

const left = process.argv.slice(2).length ? process.argv.slice(2) : ["off", ...Object.keys(ways)];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let way; (way = left.shift()); ) say(way, await round(way).catch((e) => e.stack));
}));
for (const n of ["one", "two"]) sh(`"${lab}" unprofile mun.lab.${n}`);
process.exit();
