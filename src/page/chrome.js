import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const apps = {
  darwin: ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"].flatMap((n) => ["/Applications", path.join(os.homedir(), "Applications")].map((d) => `${d}/${n}.app/Contents/MacOS/${n}`)),
  win32: ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].filter((k) => process.env[k]).flatMap((k) => ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"].map((p) => path.join(process.env[k], p))),
};
const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser"];
const linux = () => names.flatMap((n) => (process.env.PATH || "").split(path.delimiter).filter(Boolean).map((d) => path.join(d, n))).filter((p) => !p.startsWith("/snap/"));

let found;

export function find() {
  if (process.env.MUN_CHROME_BIN !== undefined) return process.env.MUN_CHROME_BIN;
  return (found ??= (apps[process.platform] || linux()).find((p) => fs.existsSync(p)) || "");
}

const flags = [
  "--headless=new",
  "--remote-debugging-pipe",
  "--no-first-run",
  "--no-default-browser-check",
  "--no-pings",
  "--disable-extensions",
  "--disable-sync",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-breakpad",
  "--disable-client-side-phishing-detection",
  // chrome stops an http page with a warning of its own that nobody here can see, and mun says it's not secure
  "--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,Prerender2,HttpsUpgrades,HttpsFirstModeIncognito,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2ForEngagedSites,HttpsFirstModeV2ForTypicallySecureUsers",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--block-new-web-contents",
  "--deny-permission-prompts",
  "--auth-server-allowlist=_",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--blink-settings=dnsPrefetchingEnabled=false",
  "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
  "--proxy-bypass-list=<-loopback>",
  "--password-store=basic",
  "--use-mock-keychain",
  "--mute-audio",
  "--hide-scrollbars",
];

const running = new Map();
process.on("exit", () => {
  for (const [c, dir] of running) {
    c.kill("SIGKILL");
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {}
  }
});

export async function chrome({ port, scale, kids }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-page-"));
  fs.mkdirSync(path.join(dir, "Default"));
  fs.writeFileSync(path.join(dir, "Default", "Preferences"), JSON.stringify({ https_only_mode_enabled: false, https_first_balanced_mode_enabled: false, https_first_mode_incognito: false }));
  const root = process.getuid?.() === 0 ? ["--no-sandbox"] : [];
  const child = spawn(find(), [...flags, ...root, ...(scale > 1 ? [`--force-device-scale-factor=${scale}`] : []), `--proxy-server=http://127.0.0.1:${port}`, `--user-data-dir=${dir}`, "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  running.set(child, dir);
  const waiting = new Map();
  const ears = [];
  let n = 0;
  let session;
  let own = [];
  let buf = "";
  const tell = (method, params, kid) => ears.forEach((fn) => fn(method, params, kid));

  const raw = (method, params = {}, sessionId) => new Promise((done, fail) => {
    waiting.set(++n, { done, fail });
    child.stdio[3].write(`${JSON.stringify({ id: n, method, params, ...(sessionId && { sessionId }) })}\0`);
  });
  child.stdio[3].on("error", () => {});
  // a window the page opens would load on its own, with nobody asking. it shares the page's thread, so it can't just be left waiting
  const drop = ({ sessionId, targetInfo: { targetId } }) => {
    for (const [method, params] of [["Fetch.enable", { patterns: [{ urlPattern: "*" }] }], ["Emulation.setScriptExecutionDisabled", { value: true }], ["Runtime.runIfWaitingForDebugger"]]) raw(method, params, sessionId).catch(() => {});
    raw("Target.closeTarget", { targetId }).catch(() => {});
  };
  child.stdio[4].setEncoding("utf8").on("data", (d) => {
    const parts = (buf + d).split("\0");
    buf = parts.pop();
    for (const p of parts) {
      const m = JSON.parse(p);
      if (!m.id) {
        if (!m.sessionId && m.method === "Target.attachedToTarget" && !own.includes(m.params.targetInfo.targetId)) drop(m.params);
        if (m.sessionId === session) tell(m.method, m.params);
        else if (kids && m.sessionId) tell(m.method, m.params, m.sessionId);
        if (m.method === "Browser.downloadWillBegin") tell("mun.download", { url: m.params.url });
        continue;
      }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      // an answer can still come in after the browser is gone
      if (m.error) w?.fail(new Error(m.error.message));
      else w?.done(m.result);
    }
  });
  const gone = (why) => {
    running.delete(child);
    for (const w of waiting.values()) w.fail(new Error(why));
    waiting.clear();
    tell("mun.gone", {});
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
  };
  child.on("error", (err) => gone(err.message));
  child.on("exit", () => gone("The browser closed."));

  const { targetInfos } = await raw("Target.getTargets");
  // an off the record context keeps cookies out of the profile folder
  const apart = kids && (await raw("Target.createBrowserContext", { disposeOnDetach: true }));
  const { targetId } = (!apart && targetInfos.find((t) => t.type === "page")) || (await raw("Target.createTarget", { url: "about:blank", ...apart }));
  own = [targetId, ...targetInfos.map((t) => t.targetId)];
  ({ sessionId: session } = await raw("Target.attachToTarget", { targetId, flatten: true }));
  await raw("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] });
  await raw("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true, ...apart });
  return {
    send: (method, params, kid) => raw(method, params, kid || session),
    on: (fn) => ears.push(fn),
    close: () => child.kill("SIGKILL"),
  };
}
