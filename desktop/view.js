import { BrowserWindow, session } from "electron";

const open = new Set();
const fixes = "window.prompt = (text = '', value = '') => (alert(text), String(value)); window.close = () => {}";

export const closeWindows = () => [...open].forEach((w) => w.destroy());

export async function windowFor({ port, id, scale, kids }) {
  const ses = session.fromPartition(`page-${id}`);
  const wipe = () => Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()]);
  await wipe();
  ses.setSpellCheckerEnabled(false);
  ses.setPermissionRequestHandler((wc, what, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.allowNTLMCredentialsForDomains("_");
  await ses.setProxy({ proxyRules: `http://127.0.0.1:${port}`, proxyBypassRules: "<-loopback>" });
  const win = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    width: 1280,
    height: 800,
    webPreferences: { offscreen: scale ? { deviceScaleFactor: scale } : true, session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false, additionalArguments: ["--blink-settings=dnsPrefetchingEnabled=false"] },
  });
  open.add(win);
  const wc = win.webContents;
  const ears = [];
  const tell = (method, params, kid) => ears.forEach((fn) => fn(method, params, kid));
  wc.setAudioMuted(true);
  if (scale) wc.setFrameRate(60);
  wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  wc.setWindowOpenHandler(({ url }) => {
    tell("mun.popup", { url });
    return { action: "deny" };
  });
  wc.on("select-client-certificate", (ev, url, list, done) => {
    ev.preventDefault();
    done(null);
  });
  const download = (ev, item) => {
    ev.preventDefault();
    tell("mun.download", { url: item.getURL() });
  };
  ses.on("will-download", download);
  win.on("closed", () => {
    open.delete(win);
    ses.off("will-download", download);
    tell("mun.gone", {});
    if (kids) wipe().catch(() => {});
  });
  await win.loadURL("about:blank");
  wc.debugger.attach("1.3");
  await wc.debugger.sendCommand("Page.enable");
  await wc.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: fixes });
  wc.debugger.on("message", (ev, method, params, kid) => (!kid || kids) && tell(method, params, kid || undefined));
  let end;
  return {
    send: async (method, params, kid) => {
      if (process.platform === "darwin" && method === "Input.dispatchTouchEvent" && !params.touchPoints.length) end = still();
      if (method.startsWith("Input.")) await end;
      return wc.debugger.sendCommand(method, params, kid);
    },
    on: (fn) => ears.push(fn),
    size: (w, h) => win.isDestroyed() || win.setContentSize(w, h),
    close: () => win.isDestroyed() || win.destroy(),
  };
}

const still = () => new Promise((done) => setTimeout(done, 80));
