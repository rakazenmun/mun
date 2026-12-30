import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-unread-")));
const home = path.join(top, ".mun");
fs.mkdirSync(path.join(home, "agents", "a1"), { recursive: true });
const saved = {
  "keys.json": JSON.stringify([{ id: "k1", provider: "openai", label: "OpenAI", secret: "sk-one", added: 1 }]),
  "agents.json": JSON.stringify([{ id: "a1", keyId: "k1", name: "Ada", model: "x", folder: top, added: 1 }]),
  "chat-new.jsonl": `\n${JSON.stringify({ id: "m1", from: "user", to: "everyone", text: "hi", at: 1 })}`,
  [path.join("agents", "a1", "history.json")]: JSON.stringify([{ role: "user", content: "hi" }]),
};
for (const [name, text] of Object.entries(saved)) fs.writeFileSync(path.join(home, name), text);

const shut = path.join(top, "shut.mjs");
fs.writeFileSync(shut, `import fs from "node:fs";
const real = fs.readFileSync;
fs.readFileSync = (p, ...more) => {
  if (String(p) === process.env.SHUT) throw Object.assign(new Error("EACCES: permission denied, open"), { code: "EACCES" });
  return real(p, ...more);
};`);

test.after(() => fs.promises.rm(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));

for (const name of Object.keys(saved)) {
  test(`mun says it can't open ${path.basename(name)} and leaves it alone`, () => {
    const file = path.join(home, name);
    const out = spawnSync(process.execPath, ["--import", pathToFileURL(shut).href, path.join(root, "bin", "mun.js")], { encoding: "utf8", timeout: 20000, env: { ...process.env, SHUT: file, MUN_HOME: home, PORT: "0", MUN_NO_OPEN: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" } });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^mun can't open /);
    assert.ok(out.stderr.includes(file));
    assert.equal(fs.readFileSync(file, "utf8"), saved[name]);
  });
}
