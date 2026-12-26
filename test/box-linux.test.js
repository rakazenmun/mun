import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-box-linux-"));
const docker = path.join(home, "docker");
const say = path.join(home, "say");
const ran = path.join(home, "ran");
fs.writeFileSync(docker, `#!/bin/sh
echo "$*" >> "${ran}"
[ -f "${say}" ] && cat "${say}" >&2 && exit 1
[ "$1" = info ] && echo "[name=seccomp,profile=builtin name=rootless]"
exit 0
`, { mode: 0o755 });
process.env.MUN_HOME = home;
process.env.MUN_BOX_ENGINE = docker;

const store = await import("../src/store.js");
const box = await import("../src/box.js");
const { inRepo } = await import("../src/roots.js");
const { runTool } = await import("../src/tools.js");
const skip = process.platform !== "linux";

test.before(() => store.setSettings({ boxes: true }));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("a box engine that can't start says what to do", { skip }, async () => {
  for (const [text, want] of [
    ["permission denied while trying to connect to the docker API at unix:///var/run/docker.sock", /Docker won't let you in\. Run sudo usermod -aG docker/],
    ["failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct", /Docker isn't running\. Run sudo systemctl start docker/],
    ["Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?", /Docker isn't running/],
    ["insufficient UIDs or GIDs available in user namespace: Check /etc/subuid and /etc/subgid", /Podman has no user IDs to use/],
    ["no space left on device", /mun couldn't finish downloading the box image: no space left on device/],
  ]) {
    fs.writeFileSync(say, text);
    await assert.rejects(box.ready(), want);
  }
  fs.rmSync(say);
});

test("more folders are mounted by name with their own git files locked", { skip }, async () => {
  const [folder, server] = ["shop", "server"].map((n) => path.join(home, "more", n));
  for (const dir of [folder, server]) {
    fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".git", "config"), "");
  }
  const eve = { id: "a2", name: "Eve", folder, more: [{ name: "server", folder: server }] };
  await box.run(inRepo(eve, "server"), "npm test");
  await box.run(inRepo(eve, "shop"), "npm test");
  const lines = fs.readFileSync(ran, "utf8").split("\n");
  const made = lines.filter((l) => l.startsWith("run -d")).at(-1);
  for (const m of [`${folder}:/work `, `${server}:/repos/server `, `${folder}/.git/config:/work/.git/config:ro`, `${server}/.git/config:/repos/server/.git/config:ro`, `${server}/.git/hooks:/repos/server/.git/hooks:ro`]) assert.ok(made.includes(m), m);
  assert.deepEqual(lines.filter((l) => l.startsWith("exec")).slice(-2).map((l) => l.match(/-w (\S+)/)[1]), ["/repos/server", "/work"]);
  assert.equal(new Set(lines.filter((l) => l.startsWith("exec")).slice(-2).map((l) => l.match(/mun-a2-\w+/)[0])).size, 1);
  fs.writeFileSync(path.join(server, ".git", "commondir"), "../o");
  const out = await runTool(eve, "run_command", { command: "true", reason: "x" }, { signal: new AbortController().signal, ask: async () => "deny" });
  assert.match(out.output, /mun removed \.git\/commondir/);
  assert.ok(!fs.existsSync(path.join(server, ".git", "commondir")));
});

test("a rootless docker box runs as its own root, which is you", { skip }, async () => {
  const folder = path.join(home, "work");
  fs.mkdirSync(folder);
  await box.run({ id: "a1", name: "Ada", folder }, "true");
  const made = fs.readFileSync(ran, "utf8").split("\n").find((l) => l.startsWith("run -d"));
  assert.match(made, /-v \S+:\/work/);
  assert.doesNotMatch(made, /--user/);
});
