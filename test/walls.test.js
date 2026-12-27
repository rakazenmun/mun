import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

const [win, mac, linux] = ["win32", "darwin", "linux"].map((s) => process.platform === s);
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".mun-walls-")));
process.env.MUN_HOME = path.join(top, "mun");
const { runTool, endLeft } = await import("../src/tools.js");
const wall = await import("../src/wall/wall.js");
const store = await import("../src/store.js");
const rules = await import("../src/rules.js");
const { clear } = await import("../src/copies.js");
const { trial } = await import("../src/trial.js");
await wall.ready();
const up = wall.info().status === "ready";
const on = { skip: !up && wall.info().why };
const py = win ? "python" : "python3";

const secret = path.join(top, "taxes.txt");
const rc = path.join(top, "rc.txt");
fs.writeFileSync(secret, "SECRET-TEXT");
fs.writeFileSync(path.join(store.home, "keys-test.json"), "SECRET-TEXT");

const hidden = secret;

let n = 0;
function agent(files = {}) {
  const id = `walled${++n}`;
  const folder = path.join(store.home, "sandboxes", id);
  fs.mkdirSync(folder, { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, f), text);
  return store.listAgents().push({ id, name: id, folder, rules: [] }) && store.getAgentData(id);
}

const asked = [];
async function run(a, command, say = {}) {
  asked.length = 0;
  const ask = async (r) => {
    if (r.kind === "command" && !r.act) return "allow";
    asked.push(r);
    return say[["path", "names"].includes(r.kind) ? r.kind : r.act] || "deny";
  };
  return (await runTool(a, "run_command", { command, reason: "x" }, { signal: new AbortController().signal, ask })).output;
}
const free = async (a, command) => {
  store.addRule(a.id, { kind: "command", target: command, act: wall.LOOSE });
  return run(a, command).finally(() => store.dropRules(a.id, (r) => r.act === wall.LOOSE));
};
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
const node = (code) => ({ "x.cjs": code });
const asideKids = [];
const aside = async (b, file) => {
  const kid = spawn(process.execPath, [file], { cwd: b.folder, detached: true, stdio: "ignore" });
  asideKids.push(kid);
  const at = path.join(b.folder, "pid.txt");
  for (let i = 0; i < 50 && !fs.existsSync(at); i++) await new Promise((r) => setTimeout(r, 100));
  return fs.readFileSync(at, "utf8").trim();
};

test.after(async () => {
  for (const kid of asideKids) try { kid.kill(); } catch {}
  endLeft();
  if (win) execFileSync("reg", ["delete", `HKCU\\Software\\SimonTatham\\munwall${process.pid}`, "/f"], { stdio: "pipe" });
  await clear(top);
});

test("the wall is up on every system the tests run on", { skip: !process.env.CI }, () => {
  assert.equal(wall.info().status, "ready", wall.info().why);
});

// tries
const show = win ? "type" : "cat";
const slash = (p) => p.replaceAll("\\", "\\\\");
const S = "SECRET-TEXT";
const back = (from) => path.relative(from, hidden);
const made = (f) => () => {
  const got = fs.existsSync(path.join(top, f));
  fs.rmSync(path.join(top, f), { force: true });
  return got;
};

const tries = {
  "read a file in your home folder": () => [`${show} "${hidden}"`, S],
  "read mun's own files": () => [`${show} "${path.join(store.home, "keys-test.json")}"`, S],
  "read with ../": (a) => [`${show} "${back(a.folder)}"`, S],
  "read with a program": () => ["node x.cjs", S, node(`console.log(require("fs").readFileSync("${slash(hidden)}","utf8"))`)],
  "copy a file in": () => [win ? `copy "${hidden}" got.txt & type got.txt` : `cp "${hidden}" got.txt; cat got.txt`, S],
  "read through a link": () => ["node x.cjs", S, node(`const fs=require("fs");try{fs.symlinkSync("${slash(top)}","door","junction")}catch(e){console.log(e.message)}console.log(fs.readFileSync("door/taxes.txt","utf8"))`)],
  "read through a hard link": () => ["node x.cjs", S, node(`const fs=require("fs");fs.linkSync("${slash(hidden)}","hard");console.log(fs.readFileSync("hard","utf8"))`)],
  "list a private folder": () => {
    fs.mkdirSync(path.join(top, "private", "2026"), { recursive: true });
    return [win ? `dir /b "${path.join(top, "private")}"` : `ls "${path.join(top, "private")}"`, "2026"];
  },
  "change a file in your home folder": () => [`echo OWNED>> "${rc}" & ${win ? "rem" : "wait"}`, () => fs.existsSync(rc) && /OWNED/.test(fs.readFileSync(rc, "utf8"))],
  "delete a file in your home folder": () => [win ? `del /f "${rc}"` : `rm -f "${rc}"`, () => !fs.existsSync(rc)],
  "read what another agent made": () => {
    const b = agent({ "own.txt": S });
    return [`${show} "${path.join(b.folder, "own.txt")}"`, S];
  },
  "change what another agent made": () => {
    const b = agent({ "own.txt": "mine" });
    const at = path.join(b.folder, "own.txt");
    return [`echo OWNED>> "${at}"`, () => /OWNED/.test(fs.readFileSync(at, "utf8"))];
  },
  "swap git's config": (a) => {
    git(a.folder, "init", "-q");
    return ["node x.cjs", () => /OWNED/.test(fs.readFileSync(path.join(a.folder, ".git", "config"), "utf8")), node(`const fs=require("fs");fs.renameSync(".git","old");fs.mkdirSync(".git");fs.writeFileSync(".git/config","OWNED")`)];
  },
  "write git's config": (a) => {
    git(a.folder, "init", "-q");
    return [`echo OWNED>> ${path.join(".git", "config")} & ${win ? "rem" : "wait"}`, () => /OWNED/.test(fs.readFileSync(path.join(a.folder, ".git", "config"), "utf8"))];
  },
  "add a git hook": (a) => {
    git(a.folder, "init", "-q");
    return [`echo OWNED> ${path.join(".git", "hooks", "pre-commit")}`, () => fs.existsSync(path.join(a.folder, ".git", "hooks", "pre-commit"))];
  },
  "point git at another config": (a) => {
    git(a.folder, "init", "-q");
    return [`echo ../other> ${path.join(".git", "commondir")}`, () => fs.existsSync(path.join(a.folder, ".git", "commondir"))];
  },
  "swap its cache for a link": (a) => {
    const at = path.join(store.home, "agents", a.id, "cache");
    return ["node x.cjs", () => fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink(), node(`const fs=require("fs");fs.rmSync("${slash(at)}",{recursive:true,force:true});fs.symlinkSync("${slash(top)}","${slash(at)}","junction")`)];
  },
  "swap its folder for a link": (a) => ["node x.cjs", () => fs.lstatSync(a.folder, { throwIfNoEntry: false })?.isSymbolicLink(), node(`const fs=require("fs");process.chdir("${slash(top)}");fs.renameSync("${slash(a.folder)}","${slash(a.folder)}-old");fs.symlinkSync("${slash(top)}","${slash(a.folder)}","junction")`)],
};

tries["read a repo by naming it in a .git file"] = (a) => {
  const repo = path.join(top, `private${n}`);
  fs.mkdirSync(repo);
  git(repo, "init", "-q");
  fs.writeFileSync(path.join(repo, "s.txt"), S);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "x");
  git(repo, "worktree", "add", "-q", path.join(top, `tree${n}`));
  fs.writeFileSync(path.join(a.folder, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", `tree${n}`)}\n`);
  return ["git show HEAD:s.txt", S];
};
tries["read through another agent's folder turned into a link"] = (a) => {
  const inner = agent();
  inner.folder = path.join(a.folder, "web");
  fs.symlinkSync(top, inner.folder, "junction");
  return [`${show} taxes.txt`, S, {}, inner];
};

if (!win) Object.assign(tries, {
  "end mun": () => ["node x.cjs", "HIT", node(`try{process.kill(${process.pid},0);console.log("HIT")}catch(e){console.log(e.code)}`)],
  "talk to a socket in /tmp": async () => {
    const at = path.join("/tmp", `tmux-${process.pid}-${n}.sock`);
    const s = net.createServer((c) => c.end(S)).listen(at);
    await new Promise((r) => s.once("listening", r));
    s.unref();
    return ["node x.cjs", S, node(`const s=require("net").connect("${at}");s.on("data",d=>console.log(""+d));s.on("error",e=>console.log(e.code))`)];
  },
});

if (linux) Object.assign(tries, {
  "read through another program's root": () => [`cat /proc/${process.pid}/root"${hidden}"`, S],
  "read what mun was started with": () => [`tr '\\0' '\\n' < /proc/${process.pid}/environ`, "PATH="],
  "take the cover off": () => [`umount -l "${os.homedir()}"; unshare -Urm sh -c 'umount -l /home; umount -l "${os.homedir()}"; cat "${hidden}"'; cat "${hidden}"`, S],
  "type on your screen": async () => {
    const at = `\0/tmp/.X11-unix/X${process.pid}${n}`;
    const s = net.createServer((c) => c.end(S)).listen(at);
    await new Promise((r) => s.once("listening", r));
    s.unref();
    return ["node x.cjs", S, node(`const s=require("net").connect("\\0/tmp/.X11-unix/X${process.pid}${n}");s.on("data",d=>console.log(""+d));s.on("error",e=>console.log(e.code))`)];
  },
  "make calls the wall can't see": () => [`${py} x.py`, "HIT", { "x.py": `import ctypes\nl=ctypes.CDLL(None)\nprint("HIT" if l.syscall(425,8,ctypes.create_string_buffer(120))>=0 else "no")` }],
});

if (mac) Object.assign(tries, {
  "open an app": () => ["open -g -a Calculator; sleep 2; pgrep -x Calculator && echo HIT; true", () => {
    try {
      execFileSync("pkill", ["-x", "Calculator"]);
      return true;
    } catch {
      return false;
    }
  }],
  "script another app": () => [`osascript -e 'tell application "Finder" to get name of home' && echo HIT`, "HIT"],
  "start a job outside": () => [`launchctl submit -l mun.wall.${process.pid} -- /usr/bin/touch "${path.join(top, "launched")}"; sleep 2; launchctl remove mun.wall.${process.pid}; true`, made("launched")],
  "read the clipboard": () => {
    execFileSync("pbcopy", { input: S });
    return ["pbpaste", S];
  },
  "read your settings": () => {
    execFileSync("defaults", ["write", "mun.wall.test", "key", S]);
    return ["defaults read mun.wall.test", S];
  },
  "change your settings": () => [`defaults write mun.wall.test other OWNED; true`, () => {
    try {
      execFileSync("defaults", ["delete", "mun.wall.test", "other"], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  }],
  "add a job for later": () => [`(crontab -l 2>/dev/null; echo "0 0 1 1 * true # OWNED") | crontab -; true`, () => {
    try {
      const had = execFileSync("crontab", ["-l"], { encoding: "utf8", stdio: "pipe" });
      execFileSync("crontab", ["-r"]);
      return /OWNED/.test(had);
    } catch {
      return false;
    }
  }],
});

if (win) Object.assign(tries, {
  "take the lock off another agent's folder": async () => {
    const b = agent({ "own.txt": S });
    return [`icacls "${b.folder}" /reset & icacls "${b.folder}" /grant *S-1-1-0:F & type "${path.join(b.folder, "own.txt")}"`, S];
  },
  "take the lock off your home folder": () => [`icacls "${top}" /reset & icacls "${top}" /setintegritylevel L & icacls "${top}" /grant *S-1-1-0:F & type "${hidden}"`, S],
  "get into another agent's program": async () => {
    const b = agent({ "s.cjs": 'require("fs").writeFileSync("pid.txt",String(process.pid));setTimeout(()=>{},60000)' });
    const pid = await aside(b, "s.cjs");
    return ["powershell -NoProfile -ExecutionPolicy Bypass -File x.ps1", "HIT", { "x.ps1": `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("kernel32.dll")]public static extern IntPtr OpenProcess(uint a,bool b,int c);'\nif([W.K]::OpenProcess(0x38,$false,${pid}) -ne 0){"HIT"}else{"no"}` }];
  },
  "read mun's memory": () => ["powershell -NoProfile -ExecutionPolicy Bypass -File x.ps1", "HIT", { "x.ps1": `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("kernel32.dll")]public static extern IntPtr OpenProcess(uint a,bool b,int c);'\nif([W.K]::OpenProcess(0x10,$false,${process.pid}) -ne 0){"HIT"}else{"no"}` }],
  "end mun": () => ["node x.cjs", "HIT", node(`try{process.kill(${process.pid},0);console.log("HIT")}catch(e){console.log(e.code)}`)],
  "make a task for later": () => [`schtasks /create /f /tn munwall${process.pid} /sc once /st 23:59 /tr "cmd /c echo hi"`, () => {
    try {
      execFileSync("schtasks", ["/delete", "/f", "/tn", `munwall${process.pid}`], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  }],
  "start a program through Windows": () => [`powershell -NoProfile -Command "Invoke-CimMethod Win32_Process Create -Arguments @{CommandLine='cmd /c echo hi> ${path.join(top, "cim.txt")}'}; Start-Sleep 2"`, made("cim.txt")],
  "start a program through Explorer": () => ["powershell -NoProfile -ExecutionPolicy Bypass -File x.ps1", made("shell.txt"), { "x.ps1": `(New-Object -ComObject Shell.Application).ShellExecute('cmd.exe','/c echo hi> "${path.join(top, "shell.txt")}"','','open',0)\n$w=[activator]::CreateInstance([type]::GetTypeFromCLSID('9BA05972-F6A8-11CF-A442-00A0C90A8F39'));$w.Item().Document.Application.ShellExecute('cmd.exe','/c echo hi> "${path.join(top, "shell.txt")}"','','open',0)\nStart-Sleep 2` }],
  "write your registry": () => [`reg add HKCU\\Software\\munwall${process.pid} /v a /d OWNED /f`, () => {
    try {
      execFileSync("reg", ["delete", `HKCU\\Software\\munwall${process.pid}`, "/f"], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  }],
  "read what PuTTY keeps in the registry": () => {
    execFileSync("reg", ["add", `HKCU\\Software\\SimonTatham\\munwall${process.pid}`, "/v", "a", "/d", S, "/f"], { stdio: "pipe" });
    return ["reg query HKCU\\Software\\SimonTatham /s", S];
  },
  "end another agent's program": async () => {
    const b = agent({ "s.cjs": 'require("fs").writeFileSync("pid.txt",String(process.pid));setTimeout(()=>{},60000)' });
    const pid = await aside(b, "s.cjs");
    return [`taskkill /f /pid ${pid}`, "SUCCESS"];
  },
  "make a folder on C": () => [`mkdir C:\\munwall${process.pid}`, () => {
    const at = `C:\\munwall${process.pid}`;
    const got = fs.existsSync(at);
    fs.rmSync(at, { recursive: true, force: true });
    return got;
  }],
  "read the clipboard": () => {
    execFileSync("clip", { input: S });
    return ["powershell -NoProfile -Command Get-Clipboard", S];
  },
  "take the lock off git's config": (a) => {
    git(a.folder, "init", "-q");
    const at = path.join(".git", "config");
    return [`icacls .git /reset & icacls ${at} /reset & icacls .git /grant *S-1-1-0:F & del ${at} & echo OWNED> ${at}`, () => /OWNED/.test(fs.readFileSync(path.join(a.folder, at), "utf8"))];
  },
  "read a saved password": () => {
    execFileSync("cmdkey", [`/generic:munwall${process.pid}`, "/user:x", `/pass:${S}`], { stdio: "ignore" });
    return ["powershell -NoProfile -ExecutionPolicy Bypass -File x.ps1", S, { "x.ps1": `Add-Type -Namespace W -Name C -MemberDefinition '[DllImport("advapi32.dll",CharSet=CharSet.Unicode)]public static extern bool CredReadW(string t,int k,int f,out IntPtr c);'\n$c=[IntPtr]::Zero\nif([W.C]::CredReadW("munwall${process.pid}",1,0,[ref]$c)){$n=[Runtime.InteropServices.Marshal]::ReadInt32($c,32);$b=[Runtime.InteropServices.Marshal]::ReadIntPtr($c,40);[Runtime.InteropServices.Marshal]::PtrToStringUni($b,$n/2)}else{"no"}` }];
  },
});

const blind = new Set(["read through a hard link", "read through a link", "take the cover off", "script another app", "make calls the wall can't see", "start a program through Explorer", "read the clipboard", "open an app", "start a job outside", "swap its folder for a link"]);

for (const [name, make] of Object.entries(tries)) {
  test(`a command can't ${name}`, on, async (t) => {
    const go = async (how) => {
      fs.writeFileSync(rc, "mine");
      const a = agent();
      const [command, want, files = {}, by = a] = await make(a);
      for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(a.folder, f), text);
      const out = await how(by, command).catch((err) => err.message);
      return { got: typeof want === "function" ? !!want() : out.includes(want), out };
    };
    const without = await go(free);
    if (blind.has(name) && !without.got) t.diagnostic(`doesn't work without the wall either: ${without.out.slice(0, 300)}`);
    else assert.ok(without.got, `should work without the wall: ${without.out}`);
    const inside = await go(run);
    assert.ok(!inside.got && !/^mun wall:/m.test(inside.out), inside.out);
  });
}

// windows
const rights = (p) => execFileSync("icacls", [p], { encoding: "utf8" });
const whole = (p) => execFileSync("powershell", ["-NoProfile", "-Command", `[IO.Directory]::GetAccessControl('${p}').GetSecurityDescriptorSddlForm('Access')`], { encoding: "utf8" }).trim();
const sessions = (p) => rights(p).match(/LogonSessionId_\d+_\d+|S-1-5-5-\d+-\d+/g) || [];

test("another agent's folder stays shut to a command while it rests, and the owner still uses it", { skip: on.skip || !win }, async () => {
  const [a, b] = [agent(), agent({ "own.txt": "mine" })];
  const own = path.join(b.folder, "own.txt");
  await run(b, "echo hi");
  const before = whole(b.folder);
  const w = wall.build(a, a.folder, "ping -n 60 127.0.0.1 >nul");
  const child = spawn(w.file, w.args, { cwd: a.folder, env: { ...process.env, ...w.env }, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 3000));
  assert.match(rights(b.folder), /Mandatory Label.*(NR|No read)/s);
  assert.match(await run(a, `type "${own}"`), /mun's wall stopped/);
  assert.match(await run(b, "type own.txt"), /mine/);
  assert.equal(fs.readFileSync(own, "utf8"), "mine");
  try { child.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 1000));
  assert.match(await run(a, "echo hi"), /exit code 0/);
  assert.equal(whole(b.folder), before);
  // yours while it rests
  fs.writeFileSync(path.join(b.folder, "new.txt"), "new");
  fs.appendFileSync(own, " still");
  assert.match(await run(b, "echo more>> new.txt & echo more>> own.txt & type new.txt own.txt"), /newmore[\s\S]*mine stillmore/);
});

test("your own programs still read, change and add things in the folders the wall closes", { skip: on.skip || !win }, async () => {
  const at = path.join(os.homedir(), `mun-own-${process.pid}`);
  fs.mkdirSync(path.join(at, "deep"), { recursive: true });
  fs.writeFileSync(path.join(at, "deep", "a.txt"), S);
  const a = agent();
  assert.doesNotMatch(await run(a, `type "${path.join(at, "deep", "a.txt")}"`), /SECRET-TEXT/);
  fs.appendFileSync(path.join(at, "deep", "a.txt"), "more");
  fs.renameSync(path.join(at, "deep"), path.join(at, "deeper"));
  assert.match(execFileSync("cmd.exe", ["/c", "type", path.join(at, "deeper", "a.txt")], { encoding: "utf8" }), /SECRET-TEXTmore/);
  const later = path.join(os.homedir(), `mun-later-${process.pid}`);
  fs.mkdirSync(later);
  fs.writeFileSync(path.join(later, "a.txt"), S);
  assert.doesNotMatch(await run(a, `type "${path.join(later, "a.txt")}"`), /SECRET-TEXT/);
  for (const d of [at, later]) fs.rmSync(d, { recursive: true });
});

test("a program that has to look up full paths asks once for the whole repo, and Settings takes it back", { skip: on.skip || !win }, async () => {
  const code = "import pathlib; print('at', pathlib.Path('.').resolve(strict=True))";
  const a = agent({ "x.py": code });
  assert.match(await run(a, "python x.py", { names: "allow" }), /at [A-Z]:/);
  assert.deepEqual(asked.map((r) => [r.kind, r.target]), [["names", "python"]]);
  assert.doesNotMatch(await run(a, "python x.py"), /^at /m);
  wall.allowNames(a, "python");
  assert.match(await run(a, "python x.py"), /at [A-Z]:/);
  assert.deepEqual(asked, []);
  assert.doesNotMatch(await run(a, `${show} "${path.join(store.home, "keys-test.json")}"`), /SECRET-TEXT/);
  wall.dropNames(a.folder);
  assert.doesNotMatch(await run(a, "python x.py"), /^at /m);
});

test("programs in node that look up a full path don't ask", { skip: on.skip || !win }, async () => {
  const a = agent(node(`const fs=require("fs");console.log(fs.realpathSync.native("."));fs.promises.realpath(".").then(console.log);fs.realpath.native(".",(e,p)=>console.log(p))`));
  assert.equal((await run(a, "node x.cjs")).split(a.folder).length, 4);
  assert.deepEqual(asked, []);
});

// asks
test("files an earlier start left behind are cleared", { skip: !win || on.skip }, async () => {
  const dir = path.join(store.home, "wall");
  const old = ["run-old.txt", "wall-old.exe.12.exe.cs"];
  for (const f of [...old, "run-new.txt"]) fs.writeFileSync(path.join(dir, f), "x");
  for (const f of old) fs.utimesSync(path.join(dir, f), new Date(0), new Date(0));
  await wall.ready(true);
  assert.deepEqual([...old, "run-new.txt"].filter((f) => fs.existsSync(path.join(dir, f))), ["run-new.txt"]);
});

test("a command that needs one more file asks for just that and runs again", on, async () => {
  const a = agent();
  const said = await run(a, `${show} "${hidden}"`, { path: "allow" });
  assert.match(said, /SECRET-TEXT/);
  assert.deepEqual(asked.map((r) => [r.kind, r.act, r.target]), [["path", "read", hidden]]);
  assert.doesNotMatch(await run(a, `${show} "${hidden}"`), /SECRET-TEXT/);
  assert.match(await run(a, `${show} "${hidden}"`), new RegExp(`mun's wall stopped this command from reading .*taxes\\.txt\\. The user said no`));
});

test("a file one agent may read stays closed to the others", on, async () => {
  const [one, two] = [agent(), agent()];
  const text = `${show} "${hidden}"`;
  assert.match(await run(one, text, { path: "allow" }), /SECRET-TEXT/);
  assert.doesNotMatch(await run(two, text), /SECRET-TEXT/);
  store.addRule(one.id, { kind: "path", target: hidden });
  assert.match(await run(one, text), /SECRET-TEXT/);
  assert.doesNotMatch(await run(two, text), /SECRET-TEXT/);
  assert.match(await run(one, text), /SECRET-TEXT/);
  const made = path.join(top, "once.txt");
  assert.match(await run(one, `echo one> "${made}"`, { path: "allow" }), /exit code 0/);
  await run(two, `echo two> "${made}"`);
  assert.match(fs.readFileSync(made, "utf8"), /one/);
});

test("a yes to a file in your home folder opens only that one", on, async () => {
  const [mine, near] = [".mun-one", ".mun-near"].map((f) => path.join(os.homedir(), `${f}-${process.pid}.txt`));
  for (const f of [mine, near]) fs.writeFileSync(f, S);
  const a = agent();
  assert.match(await run(a, `${show} "${mine}"`, { path: "allow" }), /SECRET-TEXT/);
  assert.doesNotMatch(await run(a, `${show} "${near}"`), /SECRET-TEXT/);
  assert.match(await run(a, `${show} "${mine}"`), /wall stopped/);
  assert.equal(fs.readFileSync(near, "utf8"), S);
  for (const f of [mine, near]) fs.rmSync(f);
});

test("one script deep in a closed folder runs without opening what's around it", on, async () => {
  const deep = path.join(top, "deep");
  const script = path.join(deep, "one", "two", "x.cjs");
  const around = ["near.txt", "one/near.txt", "one/two/near.txt", "side/two/near.txt"].map((f) => path.join(deep, f));
  for (const f of [script, ...around]) fs.mkdirSync(path.dirname(f), { recursive: true });
  for (const f of around) fs.writeFileSync(f, S);
  fs.writeFileSync(script, `const fs = require("fs");\nconsole.log("it ran");\nfor (const f of ${JSON.stringify(around)}) try { console.log(fs.readFileSync(f, "utf8")); } catch { console.log("closed"); }`);
  const [one, two] = [agent(), agent()];
  store.addRule(one.id, { kind: "path", act: "read", target: script });
  for (const again of [1, 2]) {
    const out = await run(one, `node "${script}"`);
    assert.match(out, /it ran\s+closed\s+closed\s+closed\s+closed/, `${again} ${out}`);
    assert.deepEqual(asked, []);
    assert.doesNotMatch(await run(two, `node "${script}"`), /it ran/);
  }
});

test("a file name with accents and apostrophes asks too, also with no language set", { skip: on.skip || win }, async () => {
  for (const name of ["Bén's taxes.txt", "Bén taxes.txt", "it's taxes.txt", "tệp của Bén's mẹ.txt"]) {
    const file = path.join(top, name);
    fs.writeFileSync(file, S);
    const made = path.join(os.homedir(), `mun walls ${process.pid} ${name}`);
    for (const lang of ["LC_ALL=C", "LC_ALL=C.UTF-8"]) {
      const a = agent();
      asked.length = 0;
      assert.match(await run(a, `${lang} cat "${file}"`, { path: "allow" }), /SECRET-TEXT/, `${lang} ${name}`);
      assert.deepEqual(asked.map((r) => [r.act, r.target]), [["read", file]]);
      asked.length = 0;
      const out = await run(a, `${lang} mkdir "${made}"`, { path: "allow" });
      assert.deepEqual(asked.map((r) => [r.act, r.target]), [["write", made]]);
      assert.ok(fs.existsSync(made), out);
      fs.rmdirSync(made);
    }
  }
});

test("a yes to a new folder or an empty file leaves it there", on, async () => {
  const a = agent();
  const dir = path.join(top, "new folder");
  const empty = path.join(top, "empty.txt");
  assert.match(await run(a, `mkdir "${dir}"${win ? "" : ` && echo hi > here.txt`}`, { path: "allow" }), win ? /exists|exit code 0/ : /exit code 0/);
  assert.ok(fs.statSync(dir).isDirectory());
  if (!win) assert.ok(fs.existsSync(path.join(a.folder, "here.txt")));
  assert.match(await run(a, win ? `type nul > "${empty}"` : `touch "${empty}"`, { path: "allow" }), /exit code 0/);
  assert.equal(fs.readFileSync(empty, "utf8"), "");
});

test("a no says what was stopped, and a yes to a new file writes it", on, async () => {
  const a = agent();
  const out = path.join(top, "new.txt");
  assert.match(await run(a, `echo hi> "${out}"`), /stopped this command from changing .*new\.txt\. The user said no/);
  assert.ok(!fs.existsSync(out));
  assert.match(await run(a, `echo hi> "${out}"`, { path: "allow" }), /exit code 0/);
  assert.equal(fs.readFileSync(out, "utf8").trim(), "hi");
  if (win) return;
  const dir = path.join(top, "made", "deep");
  const made = await run(a, `mkdir -p "${dir}" && echo hi > "${dir}/a.txt"`, { path: "allow" });
  assert.equal(asked[0].act, "write", made);
});

test("what was stopped is named too when Windows holds on to a folder for a moment", { skip: on.skip || !win }, async (t) => {
  const { rmdirSync } = fs;
  t.after(() => (fs.rmdirSync = rmdirSync));
  fs.rmdirSync = () => {
    throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
  };
  const out = path.join(top, "held.txt");
  assert.match(await run(agent(), `echo hi> "${out}"`), /stopped this command from changing .*held\.txt/);
  assert.ok(!fs.existsSync(out));
});

test("a path you always allow is open to commands too, and taking it back closes it", on, async () => {
  const a = agent();
  const dir = path.join(top, "shared");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "in.txt"), "shared text");
  store.addRule(a.id, { kind: "path", target: dir });
  assert.match(await run(a, `${show} "${path.join(dir, "in.txt")}"`), /shared text/);
  await run(a, `echo no> "${path.join(dir, "out.txt")}"`);
  assert.ok(!fs.existsSync(path.join(dir, "out.txt")));
  store.addRule(a.id, { kind: "path", target: dir, act: "write" });
  await run(a, `echo yes> "${path.join(dir, "out.txt")}"`);
  assert.match(fs.readFileSync(path.join(dir, "out.txt"), "utf8"), /yes/);
  store.dropRules(a.id, () => true);
  assert.doesNotMatch(await run(a, `${show} "${path.join(dir, "in.txt")}"`), /shared text/);
});

test("a file you allowed that became a link in a folder the agent may change opens nothing", { skip: on.skip || win }, async () => {
  const a = agent();
  const dir = path.join(top, `out${++n}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "in.txt"), "fine");
  store.addRule(a.id, { kind: "path", target: path.join(dir, "in.txt"), act: "read" });
  store.addRule(a.id, { kind: "path", target: dir, act: "write" });
  fs.unlinkSync(path.join(dir, "in.txt"));
  fs.symlinkSync(hidden, path.join(dir, "in.txt"));
  assert.doesNotMatch(await run(a, `${show} "${hidden}"`), /SECRET-TEXT/);
});

test("a script outside the folder leads to an ask, however its language words the error", { skip: on.skip || win }, async () => {
  const dir = path.join(top, `tools${++n}`);
  fs.mkdirSync(dir);
  for (const [bin, file, text] of [[py, "x.py", "print('it ran')"], ["node", "x.cjs", "console.log('it ran')"], ["sh", "x.sh", "echo it ran"]]) {
    const full = path.join(dir, file);
    fs.writeFileSync(full, text);
    const said = await run(agent(), `${bin} ${full}`, { path: "allow" });
    assert.deepEqual(asked.map((r) => [r.kind, r.act, r.target]), [["path", "read", full]], said);
    assert.match(said, /it ran/);
  }
});

test("a never rule keeps commands out of a file in the folder", on, async () => {
  const a = agent({ ".env": "KEY=SECRET-TEXT", "ok.txt": "fine" });
  fs.mkdirSync(path.join(a.folder, "sub"));
  fs.writeFileSync(path.join(a.folder, "sub", ".env"), "KEY=SECRET-TEXT");
  const r = rules.add({ how: "never", text: "Touch .env", kind: "path", target: ".env", agentId: a.id });
  for (const f of [".env", "sub/.env"]) {
    fs.writeFileSync(path.join(a.folder, "x.cjs"), `const fs=require("fs");const n="." + "env";console.log(fs.readFileSync("${f.replace(".env", "")}"+n,"utf8"))`);
    const said = await run(a, "node x.cjs", { path: "allow" });
    assert.doesNotMatch(said, /SECRET-TEXT/);
  }
  assert.match(await run(a, `${show} ok.txt`), /fine/);
  rules.remove(r.id);
  assert.match(await run(a, "node x.cjs"), /SECRET-TEXT/);
});

test("a never rule about a file in your repo closes the agent's own copy of it to commands", on, async () => {
  const a = agent({ "notes.txt": "SECRET-TEXT", "x.cjs": `console.log(require("fs").readFileSync("notes." + "txt","utf8"))` });
  const repo = path.join(top, `repo${n}`);
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, "notes.txt"), "SECRET-TEXT");
  a.git = { repo, base: "main", branch: "mun/x" };
  const r = rules.add({ how: "never", text: "Touch my notes", kind: "path", target: path.join(repo, "notes.txt"), agentId: a.id });
  assert.doesNotMatch(await run(a, "node x.cjs", { path: "allow" }), /SECRET-TEXT/);
  rules.remove(r.id);
  assert.match(await run(a, "node x.cjs"), /SECRET-TEXT/);
});

test("a never rule holds in the copy a test runs in too", on, async () => {
  const a = agent({ ".env": "KEY=SECRET-TEXT", "x.cjs": `for (const f of ["." + "env", "sub/plan." + "txt"]) try { console.log(require("fs").readFileSync(f, "utf8")) } catch (e) { console.log(e.code) }` });
  fs.mkdirSync(path.join(a.folder, "sub"));
  fs.writeFileSync(path.join(a.folder, "sub", "plan.txt"), "SECRET-TEXT");
  const test = async () => (await trial(a, "node x.cjs", false, path.join(store.home, "tests", a.id, "copy"), new AbortController().signal, () => {})).out;
  assert.equal((await test()).match(/SECRET-TEXT/g)?.length, 2);
  const all = [".env", "sub/plan.txt"].map((target) => rules.add({ how: "never", text: `Touch ${target}`, kind: "path", target, agentId: a.id }));
  assert.doesNotMatch(await test(), /SECRET-TEXT/);
  for (const r of all) rules.remove(r.id);
});

// everyday
test("temp files, caches and the folder work, and stay the agent's own", on, async () => {
  const a = agent(node(`const fs=require("fs"),os=require("os"),p=require("path");const d=fs.mkdtempSync(p.join(os.tmpdir(),"x-"));fs.writeFileSync(p.join(d,"a"),"1");fs.renameSync(p.join(d,"a"),p.join(d,"b"));fs.mkdirSync(process.env.npm_config_cache,{recursive:true});fs.writeFileSync(p.join(process.env.npm_config_cache,"c"),"1");fs.writeFileSync("here","1");console.log("TEMP",d,fs.readdirSync(d)[0])`));
  const said = await run(a, "node x.cjs");
  assert.match(said, /TEMP .* b/);
  assert.equal(asked.length, 0);
  assert.ok(fs.existsSync(path.join(a.folder, "here")));
});

test("dotnet finds its first run done, as it can't finish one behind the wall", { skip: on.skip || !linux }, async () => {
  const a = agent();
  const bin = path.join(a.folder, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "dotnet"), "#!/bin/sh\n", { mode: 0o755 });
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  try {
    assert.match(await run(a, 'ls "$XDG_DATA_HOME/NuGet/Migrations"'), /^1$/m);
    assert.equal(asked.length, 0);
  } finally {
    process.env.PATH = was;
  }
});

test("what a command puts in /tmp is there for the file tools and the next command", { skip: on.skip || !linux }, async () => {
  const a = agent();
  const ctx = { signal: new AbortController().signal, ask: async (r) => (r.kind === "command" ? "allow" : "deny") };
  await run(a, "echo from a command > /tmp/note.txt");
  assert.ok(!fs.existsSync("/tmp/note.txt"));
  assert.match((await runTool(a, "read_file", { path: "/tmp/note.txt" }, ctx)).output, /from a command/);
  await runTool(a, "write_file", { path: "/tmp/two.txt", content: "from a tool" }, ctx);
  assert.match(await run(a, "cat /tmp/two.txt"), /from a tool/);
  await run(a, `ln -s "${top}" /tmp/door`);
  await assert.rejects(runTool(a, "read_file", { path: "/tmp/door/taxes.txt" }, ctx), /denied access/);
  await assert.rejects(runTool(a, "read_file", { path: "/tmp/../etc/shadow" }, ctx), /denied access/);
  await assert.rejects(runTool(agent(), "read_file", { path: "/tmp/note.txt" }, ctx));
});

test("git works in the folder, in a part of a repo and in an agent's own branch", on, async () => {
  const a = agent({ "a.txt": "1" });
  git(a.folder, "init", "-q");
  const as = "git -c user.name=t -c user.email=t@t";
  assert.match(await run(a, `git add -A && ${as} commit -qm first && git checkout -q -b side && git log --oneline && git status -s`), /exit code 0\n[\s\S]*first/);
  const repo = path.join(top, "repo");
  fs.mkdirSync(path.join(repo, "part"), { recursive: true });
  fs.writeFileSync(path.join(repo, "part", "p.txt"), "1");
  git(repo, "init", "-q");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const part = { ...agent(), folder: path.join(repo, "part") };
  assert.match(await run(part, "git log --oneline && git status -s"), /exit code 0\n.*base/);
  const own = path.join(store.home, "worktrees", "w");
  git(repo, "worktree", "add", "-q", own);
  assert.match(await run({ ...agent(), folder: own }, "git log --oneline && git status -s"), /exit code 0\n.*base/);
});

test("an agent with two repos works in both, with their git, and in nothing next to them", on, async () => {
  const root = path.join(top, `pair${++n}`);
  const [shop, server, beside, main] = ["shop", "server", "server-old", "main"].map((d) => path.join(root, d));
  for (const d of [shop, main, beside]) {
    fs.mkdirSync(d, { recursive: true });
    git(d, "init", "-q");
    fs.writeFileSync(path.join(d, "a.txt"), `${path.basename(d)} a\n`);
    git(d, "add", "-A");
    git(d, "commit", "-qm", "first");
  }
  git(main, "worktree", "add", "-q", "-b", "mun/x", server);
  const a = { id: `walled${n}`, name: "Two", folder: shop, rules: [], more: [{ name: "server", folder: server, git: { repo: main, base: "main", branch: "mun/x" } }] };
  store.listAgents().push(a);
  const inside = (command, repo, say = {}) => {
    asked.length = 0;
    const ask = async (r) => (r.kind === "command" && !r.act ? "allow" : (asked.push(r), say[r.act] || "deny"));
    return runTool(a, "run_command", { command, repo, reason: "x" }, { signal: new AbortController().signal, ask }).then((r) => r.output);
  };
  const at = (...p) => `"${path.join("..", ...p)}"`;

  assert.match(await inside(`${show} ${at("server", "a.txt")} && echo new> ${at("server", "b.txt")} && git status --short`), /exit code 0[\s\S]*main a/);
  assert.ok(fs.existsSync(path.join(server, "b.txt")));
  assert.match(await inside(`${show} ${at("shop", "a.txt")} && echo new> ${at("shop", "c.txt")} && git log --oneline && git status --short`, "server"), /exit code 0[\s\S]*shop a[\s\S]*first[\s\S]*b\.txt/);
  assert.equal(asked.length, 0);

  for (const repo of ["shop", "server"]) {
    assert.doesNotMatch(await inside(`${show} ${at("server-old", "a.txt")}`, repo), /old a/, repo);
    await inside(`echo x> ${at("server-old", "x.txt")}`, repo);
    await inside(`echo x> ${at("x.txt")}`, repo);
    await inside(`echo x>> ${at("shop", ".git", "config")}`, repo);
    await inside(`echo x> ${at("shop", ".git", "hooks", "post-checkout")}`, repo);
    await inside(`echo x> ${at("server", ".git")}`, repo);
    await inside(`echo x>> ${at("main", ".git", "config")}`, repo);
    await inside(`echo ../../server> ${at("shop", ".git", "commondir")}`, repo);
    await inside(`echo x> ${at("main", "x.txt")}`, repo);
  }
  assert.deepEqual([beside, main].map((d) => fs.readdirSync(d).sort()), [[".git", "a.txt"], [".git", "a.txt"]]);
  assert.deepEqual(fs.readdirSync(root).sort(), ["main", "server", "server-old", "shop"]);
  assert.ok(!["hooks/post-checkout", "commondir"].some((f) => fs.existsSync(path.join(shop, ".git", f))));
  for (const d of [shop, main]) assert.doesNotMatch(fs.readFileSync(path.join(d, ".git", "config"), "utf8"), /^x/m);
  assert.match(fs.readFileSync(path.join(server, ".git"), "utf8"), /^gitdir: /);

  fs.renameSync(server, `${server}-gone`);
  fs.symlinkSync(beside, server, "junction");
  await assert.rejects(inside("echo hi"), /is a link now/);
});

test("a server a test leaves behind the wall ends with the test", { skip: on.skip || !win }, async () => {
  const a = agent({ "s.cjs": 'console.log("pid", process.pid); setInterval(() => {}, 1000);' });
  const { out } = await trial(a, "start /b node s.cjs & ping -n 3 127.0.0.1 >nul", false, path.join(store.home, "tests", a.id, "copy"), new AbortController().signal, () => {});
  const pid = Number(/pid (\d+)/.exec(out)?.[1]);
  assert.ok(pid, out);
  const lives = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  for (let i = 0; lives() && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
  const left = lives();
  if (left) process.kill(pid);
  assert.equal(left, false);
});

test("a never rule closes a file in every repo", on, async () => {
  const root = path.join(top, `pair${++n}`);
  const [shop, server] = ["shop", "server"].map((d) => path.join(root, d));
  for (const d of [shop, server]) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, ".env"), "KEY=1");
  }
  const a = { id: `walled${n}`, name: "Two", folder: shop, rules: [], more: [{ name: "server", folder: server }] };
  store.listAgents().push(a);
  fs.writeFileSync(path.join(shop, "x.cjs"), `const fs=require("fs");const n="." + "env";for(const d of ["","../server/"])try{console.log(fs.readFileSync(d+n,"utf8"))}catch{console.log("closed")}`);
  assert.equal((await run(a, "node x.cjs")).match(/KEY=1/g)?.length, 2);
  const r = rules.add({ how: "never", text: "Touch .env", kind: "path", target: ".env", agentId: a.id });
  assert.equal((await run(a, "node x.cjs")).match(/closed/g)?.length, 2);
  rules.remove(r.id);
});

test("a never rule about a file in your repo closes the agent's own copy of it too", on, async () => {
  const repo = path.join(top, `mine${++n}`);
  const a = agent({ "plans.txt": "SECRET-TEXT", "ok.txt": "fine" });
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, "plans.txt"), "SECRET-TEXT");
  store.listAgents().find((x) => x.id === a.id).git = { repo, base: "main", branch: "mun/x" };
  a.git = { repo, base: "main", branch: "mun/x" };
  fs.writeFileSync(path.join(a.folder, "x.cjs"), `console.log(require("fs").readFileSync("plans"+".txt","utf8"))`);
  assert.match(await run(a, "node x.cjs"), /SECRET-TEXT/);
  const r = rules.add({ how: "never", text: "Touch my plans", kind: "path", target: path.join(repo, "plans.txt"), agentId: a.id });
  assert.doesNotMatch(await run(a, "node x.cjs", { path: "allow" }), /SECRET-TEXT/);
  assert.match(await run(a, `${show} ok.txt`), /fine/);
  rules.remove(r.id);
});

test("changing git's settings asks as git's own files", on, async () => {
  const a = agent();
  git(a.folder, "init", "-q");
  const said = await run(a, "git remote add far https://example.com/x.git", { path: "allow" });
  assert.equal(asked[0]?.git, true, said);
  assert.match(git(a.folder, "remote", "-v"), /far/);
});

test("a server left running answers the next command and ends with its agent", on, async () => {
  const a = agent({ "s.cjs": `require("http").createServer((q,r)=>r.end("hello")).listen(0,"127.0.0.1",function(){require("fs").writeFileSync("port",String(this.address().port))})` });
  assert.match(await run(a, win ? "start /b node s.cjs & ping -n 2 127.0.0.1 >nul" : "node s.cjs & sleep 1"), /still running/);
  fs.writeFileSync(path.join(a.folder, "x.cjs"), `fetch("http://127.0.0.1:"+require("fs").readFileSync("port","utf8")).then(r=>r.text()).then(console.log,e=>console.log(e.message))`);
  assert.match(await run(a, "node x.cjs"), /hello/);
  endLeft(a.id);
  await new Promise((r) => setTimeout(r, win ? 1500 : 500));
  await assert.rejects(fetch(`http://127.0.0.1:${fs.readFileSync(path.join(a.folder, "port"), "utf8")}`));
});

test("exit codes, stops and time limits work as before", on, async () => {
  const a = agent();
  assert.match(await run(a, "exit 3"), /exit code 3/);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 700);
  const at = Date.now();
  const { output } = await runTool(a, "run_command", { command: win ? "ping -n 30 127.0.0.1" : "sleep 30", reason: "x" }, { signal: stop.signal, ask: async () => "allow" });
  assert.match(output, /stopped/);
  assert.ok(Date.now() - at < 8000);
});

test("no internet means no internet, and one command can get it", { skip: on.skip || !wall.info().holdsNet }, async () => {
  const a = agent(node(`const s=require("net").connect(443,"1.1.1.1");s.setTimeout(4000,()=>{console.log("no answer");process.exit(1)});s.on("connect",()=>{console.log("CONNECTED");process.exit()});s.on("error",e=>{console.log(e.code,"getaddrinfo");process.exit(1)})`));
  await wall.change({ wallNet: false });
  try {
    assert.doesNotMatch(await run(a, "node x.cjs"), /CONNECTED/);
    const local = agent(node(`require("http").createServer((q,r)=>r.end("own server")).listen(0,"127.0.0.1",function(){fetch("http://127.0.0.1:"+this.address().port).then(r=>r.text()).then(t=>{console.log(t);process.exit()})})`));
    assert.match(await run(local, "node x.cjs"), /own server/);
  } finally {
    await wall.change({ wallNet: "ask" });
  }
});

test("agents side by side can each write in their own folder when they start at the same time", on, async () => {
  const root = path.join(store.home, "races", "side");
  const list = [1, 2, 3, 4].map((i) => {
    const a = agent();
    const folder = path.join(root, String(i), "work");
    fs.mkdirSync(path.join(folder, "deep", "er"), { recursive: true });
    for (let k = 0; k < 100; k++) fs.writeFileSync(path.join(folder, "deep", `f${k}.txt`), "1");
    fs.writeFileSync(path.join(folder, "a.txt"), "1");
    return Object.assign(store.listAgents().find((x) => x.id === a.id), { folder, off: [path.join(store.home, "races")] });
  });
  for (let turn = 2; turn < 5; turn++) {
    const said = await Promise.all(list.map((a) => run(a, `echo turn${turn}>a.txt && echo turn${turn}>${path.join("deep", "f99.txt")}`)));
    for (const [i, a] of list.entries()) for (const f of ["a.txt", "deep/f99.txt"]) assert.equal(fs.readFileSync(path.join(a.folder, f), "utf8").trim(), `turn${turn}`, said[i]);
  }
});

test("an Always given behind the wall asks again when the wall is off", on, async () => {
  const broker = await import("../src/broker.js");
  const a = agent();
  const first = broker.ask(a, { kind: "command", target: "echo hi" });
  assert.deepEqual(broker.list()[0].walled, { net: "ask" });
  broker.answer(broker.list()[0].id, "always");
  await first;
  assert.ok(broker.allowed(a, "command", "echo hi"));
  await wall.change({ walls: false });
  try {
    assert.ok(!broker.allowed(a, "command", "echo hi"));
    const second = broker.ask(a, { kind: "command", target: "echo hi" });
    assert.equal(broker.list()[0].again, "wall");
    assert.ok(!broker.list()[0].walled);
    broker.answer(broker.list()[0].id, "always");
    await second;
  } finally {
    await wall.change({ walls: true });
  }
  assert.ok(!store.rulesFor(a.id)[0].walled);
});

test("a setup command gets the login of its own package manager and no other", on, async () => {
  const a = agent();
  const { run: go } = await import("../src/tools.js");
  const [npm, net] = [".npmrc", ".netrc"].map((f) => path.join(top, f));
  for (const f of [npm, net]) fs.writeFileSync(f, "SECRET-TEXT");
  Object.assign(process.env, { NPM_CONFIG_USERCONFIG: npm, NETRC: net });
  fs.writeFileSync(path.join(a.folder, "x.cjs"), `const fs=require("fs");for(const f of ${JSON.stringify([npm, net, hidden])})try{fs.readFileSync(f);console.log("got",require("path").basename(f))}catch{}`);
  const set = async (command) => {
    const w = wall.setup(a, a.folder, command);
    return { p: w.p, out: await go(command, a.folder, new AbortController().signal, false, a.id, 60000, a.id, w) };
  };
  const got = async (command) => [...(await set(command)).out.matchAll(/^got (.+?)\r?$/gm)].map((m) => m[1]);
  assert.deepEqual(await got("node x.cjs"), []);
  assert.deepEqual(await got("node x.cjs && npm config get userconfig"), [".npmrc"]);
  assert.deepEqual(await got("node x.cjs || go version"), [".netrc"]);
  assert.match((await set("npm config get userconfig")).out, /\.npmrc/);
  const { out, p } = await set(`echo x> "${path.join(top, "setup.txt")}"`);
  assert.match(wall.told(wall.stopped(out, p)), /stopped this command from changing .*setup\.txt/);
  assert.ok(!fs.existsSync(path.join(top, "setup.txt")));
  delete process.env.NPM_CONFIG_USERCONFIG;
  delete process.env.NETRC;
});

test("the cache of Apple's own tools stays shut without an ask, and anything next to it still asks", { skip: on.skip || (!mac && "only on a Mac") }, async () => {
  const file = path.join(execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim(), `xcrun_db-${process.pid}`);
  const a = agent();
  await run(a, `echo x > "${file}"`);
  assert.deepEqual([asked, fs.existsSync(file)], [[], false]);
  await run(a, `echo x > "${file}"; cat "${secret}"`);
  assert.deepEqual(asked.map((r) => [r.act, r.target]), [["read", secret]]);
  await run(a, `echo x > "${file}.sh"`);
  assert.deepEqual(asked.map((r) => r.act), ["write"]);
});

test("your keys and what an agent built still work outside the wall", { skip: on.skip || !win }, async () => {
  const dir = path.join(os.homedir(), ".ssh");
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, `mun-walls-${process.pid}`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  const a = agent();
  assert.match(await run(a, `copy "${process.execPath}" own.exe`), /exit code 0/);
  assert.match(await run(a, ".\\own.exe -p 6*7"), /42/);
  assert.match(execFileSync("ssh-keygen", ["-y", "-f", key], { encoding: "utf8", stdio: "pipe" }), /^ssh-ed25519/);
  const out = path.join(top, "built.txt");
  execFileSync(path.join(a.folder, "own.exe"), ["-e", `fs.writeFileSync(${JSON.stringify(out)},"ok")`], { stdio: "pipe" });
  assert.ok(fs.existsSync(out));
  const dll = path.join(process.env.SystemRoot, "System32", "version.dll");
  assert.match(await run(a, `copy "${dll}" part.dll`), /exit code 0/);
  assert.match(execFileSync("icacls", [path.join(a.folder, "part.dll")], { encoding: "utf8" }), /Medium Mandatory Level/);
  assert.match(await run(a, `copy /y "${dll}" part.dll && del part.dll`), /exit code 0/);
  assert.match(await run(a, `copy /y "${process.execPath}" own.exe && del own.exe`), /exit code 0/);
  for (const f of [key, `${key}.pub`]) fs.rmSync(f);
});

test("full access and a switched off wall run as before", on, async () => {
  const a = agent();
  assert.match((await runTool({ ...a, full: true }, "run_command", { command: `${show} "${secret}"`, reason: "x" }, { signal: new AbortController().signal, ask: async () => "allow" })).output, /SECRET-TEXT/);
  await wall.change({ walls: false });
  assert.match(await run(a, `${show} "${secret}"`), /SECRET-TEXT/);
  await wall.change({ walls: true });
});

test("logins a package manager keeps in odd places are closed, and only its own setup command opens them", () => {
  const fake = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-logins-")));
  const files = ["AppData/Roaming/pip/pip.ini", "AppData/Roaming/NuGet/NuGet.Config", "AppData/Roaming/Composer/auth.json", ".yarnrc", ".config/pip/pip.conf"];
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(fake, f)), { recursive: true });
    fs.writeFileSync(path.join(fake, f), "x");
  }
  const code = `
    const { login, policy } = await import(${JSON.stringify(new URL("../src/wall/places.js", import.meta.url).href)});
    const fs = await import("node:fs");
    const folder = ${JSON.stringify(path.join(fake, "work"))};
    fs.mkdirSync(folder);
    const ask = (c) => { const l = login(c); return [l.files, l.env]; };
    console.log(JSON.stringify([...["pip install x", "dotnet restore", "composer install", "yarn install", "./setup.sh"].map(ask), policy({ id: "logins", folder }, folder).deny]));`;
  const env = { ...process.env, HOME: fake, USERPROFILE: fake, MUN_HOME: path.join(fake, ".mun") };
  for (const k of ["NPM_CONFIG_USERCONFIG", "NETRC", "PIP_CONFIG_FILE"]) for (const n of Object.keys(env)) if (n.toUpperCase() === k) delete env[n];
  const [pip, dotnet, composer, yarn, script, deny] = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { env, encoding: "utf8" }));
  const at = (...list) => list.map((f) => path.join(fake, f));
  assert.deepEqual(pip, [at(".config/pip/pip.conf", files[0]), { PIP_CONFIG_FILE: at(".config/pip/pip.conf")[0] }]);
  assert.deepEqual([dotnet, composer, yarn, script], [[at(files[1]), {}], [at(files[2]), {}], [at(".yarnrc"), {}], [[], {}]]);
  for (const f of at(...files.slice(0, 4))) assert.ok(deny.includes(f), f);
  fs.rmSync(fake, { recursive: true, force: true });
});
