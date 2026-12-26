import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const exe = process.env.MUN_APP;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// playwright tells the page it's always in view, so this talks to the app's own inspector
export async function open(top, env) {
  const flags = ["--inspect=0", ...(exe ? [] : ["."]), ...(process.platform === "linux" ? ["--no-sandbox"] : []), `--user-data-dir=${path.join(top, "data")}`];
  const at = Date.now();
  const child = spawn(exe || createRequire(import.meta.url)("electron"), flags, { cwd: exe ? top : root, env, stdio: ["ignore", "ignore", "pipe"] });
  const gone = new Promise((r) => child.on("exit", r));
  let said = "";
  const url = await new Promise((done, fail) => {
    child.stderr.on("data", (d) => {
      said = (said + d).slice(-20000);
      const found = /ws:\/\/\S+/.exec(said);
      if (found) done(found[0]);
    });
    gone.then(() => fail(new Error(`mun closed. ${said}`)));
  });
  const ws = new WebSocket(url);
  await new Promise((r) => (ws.onopen = r));
  const waits = new Map();
  let n = 0;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    waits.get(d.id)?.(d);
    waits.delete(d.id);
  };

  async function main(fn, ...args) {
    const from = process.platform === "win32" ? "C:\\x.js" : "/x.js";
    const expression = `(async () => JSON.stringify((await (${fn})(process.getBuiltinModule("module").createRequire(${JSON.stringify(from)})("electron"), ...${JSON.stringify(args)})) ?? null))()`;
    const d = await new Promise((done) => {
      waits.set(++n, done);
      ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    if (d.error || d.result.exceptionDetails) throw new Error(d.error?.message || d.result.exceptionDetails.exception?.description);
    return JSON.parse(d.result.result.value);
  }
  const page = (fn, ...args) => main(({ BrowserWindow }, code) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code), `(${fn})(...${JSON.stringify(args)})`);
  const soon = (p) => Promise.race([p.catch(() => false), sleep(500).then(() => false)]);
  const there = () => soon(main(({ BrowserWindow }) => !!BrowserWindow.getAllWindows()[0]?.webContents.getURL()));
  const shown = () => soon(page(() => document.readyState === "complete" && !!document.querySelector("main h1") && !!document.querySelector("#version").textContent));

  while (!((await there()) && (await shown()))) {
    if (Date.now() - at > 120000) throw new Error(`mun's window never showed its page. ${said}`);
    await sleep(20);
  }
  const ms = Date.now() - at;

  async function close() {
    main(({ app }) => void setTimeout(() => app.quit(), 50)).catch(() => {});
    await sleep(300);
    ws.close();
    const late = setTimeout(() => child.kill("SIGKILL"), 15000);
    await gone;
    clearTimeout(late);
    return child.exitCode === 0;
  }
  return { ms, main, page, close, window: (what) => main(({ BrowserWindow }, what) => void BrowserWindow.getAllWindows()[0][what](), what) };
}
