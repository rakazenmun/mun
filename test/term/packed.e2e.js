import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { folder, look, place, wipe } from "../term-run.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const win = process.platform === "win32";
const top = place("packed");
const env = { ...process.env, MUN_HOME: path.join(top, "home", ".mun"), MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9", CI: "" };
const cwd = folder(top, "my project");
const built = fs.existsSync(path.join(root, "dist")) ? fs.readdirSync(path.join(root, "dist"), { recursive: true }).map((f) => path.join(root, "dist", f)) : [];
const packed = built.find((f) => (win ? /resources[\\/]bin[\\/]mun\.cmd$/ : process.platform === "darwin" ? /Resources\/bin\/mun$/ : /linux-unpacked\/mun$/).test(f));
const commands = { code: [process.execPath, path.join(root, "bin", "mun.js")], ...(packed && { app: [packed] }) };
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test.after(() => wipe(top));

const quote = (a) => (/^[\w:\\/.-]+$/.test(a) ? a : `"${a}"`);

function terminal(line, steps, shell) {
  if (win) {
    const file = path.join(top, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps.map(([wait, key]) => ({ wait: wait.source, key }))));
    const full = shell === "powershell" ? `powershell -NoProfile -Command "& ${line.map((a) => `'${a}'`).join(" ")}; exit $LASTEXITCODE"` : line.map(quote).join(" ");
    const got = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "test", "windows", "console.ps1"), "-cwd", cwd, "-line", full, "-steps", file], { env, encoding: "utf8", timeout: 120000 });
    const code = /^EXIT (-?\d+)/m.exec(got.stdout);
    return { text: got.stdout, code: code ? Number(code[1]) : "none", note: got.stderr };
  }
  return new Promise((done) => {
    const child = spawn("python3", [path.join(root, "test", "in-terminal.py"), "40", "100", ...line], { cwd, env: { ...env, TERM: "xterm-256color" } });
    let out = "";
    let n = 0;
    child.stdout.setEncoding("utf8").on("data", (d) => {
      out += d;
      const step = steps[n];
      if (!step || !step[0].test(look(out, 100).join("\n"))) return;
      n++;
      setTimeout(() => child.stdin.write(step[1]), 700);
    });
    child.on("close", (code) => done({ text: look(out, 100).join("\n"), code }));
  });
}

function plain(line) {
  const got = win && line[0].endsWith(".cmd") ? spawnSync(line.map(quote).join(" "), { shell: true, cwd, env, encoding: "utf8" }) : spawnSync(line[0], line.slice(1), { cwd, env, encoding: "utf8" });
  return { text: got.stdout, err: got.stderr, code: got.status };
}

test("the packed app is here when it was built", { skip: !process.env.MUN_PACKED }, () => assert.ok(packed));

for (const [name, command] of Object.entries(commands)) {
  test(`${name}: output and exit codes work in a script`, () => {
    assert.equal(plain([...command, "version"]).text.trim(), `mun ${version}`);
    assert.equal(plain([...command, "run", "--nope"]).code, 2);
    const got = plain([...command, "run", "--key", "test", "write something"]);
    assert.equal(got.code, 0, got.text + got.err);
    assert.match(got.text, /\* write file notes\.md[\s\S]*Done after/);
    const json = plain([...command, "run", "--json", "--allow", "commands", "run a command"]);
    const all = json.text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(all.at(-1).state, "done", json.text + json.err);
    assert.match(all.find((x) => x.name === "run_command" && x.status === "done").output, /hello from mun/);
  });

  for (const shell of win ? ["cmd", "powershell"] : ["sh"]) test(`${name}: you can answer in a real terminal, ${shell}`, async () => {
    const yes = await terminal([...command, "run", "--key", "test", "run a command"], [[/n deny/, "y"]], shell);
    assert.match(yes.text, /\? Ada wants to run a command\n {2}\| echo hello from mun\n[\s\S]*Allowed once\.[\s\S]*exit code 0[\s\S]*Done/, `${yes.text}\n${yes.note}`);
    assert.equal(yes.code, 0, `${yes.text}\n${yes.note}`);
    const no = await terminal([...command, "run", "--key", "test", "run a command"], [[/n deny/, "n"], [/Why not\?/, "not now\r"]], shell);
    assert.match(no.text, /Denied\. not now/, `${no.text}\n${no.note}`);
    assert.equal(no.code, 0, `${no.text}\n${no.note}`);
    const stop = await terminal([...command, "run", "--key", "test", "run a command"], [[/n deny/, "\x03"]], shell);
    assert.match(stop.text, /Stopped after/, `${stop.text}\n${stop.note}`);
    assert.equal(stop.code, 130, `${stop.text}\n${stop.note}`);
  });
}
