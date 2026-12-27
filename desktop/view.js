import { app, BrowserWindow, session } from "electron";

const lines = new Map();
const fixes = "window.prompt = (text = '', value = '') => (alert(text), String(value)); window.close = () => {}";

app.dock?.hide();
app.on("window-all-closed", () => {});
app.on("before-quit", () => app.exit());
process.on("disconnect", () => app.exit());

async function windowFor({ port, id, scale }) {
  const ses = session.fromPartition(`page-${id}`);
  await ses.clearStorageData();
  await ses.clearCache();
  await ses.clearAuthCache();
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
  const wc = win.webContents;
  const ears = [];
  const tell = (method, params) => ears.forEach((fn) => fn(method, params));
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
    ses.off("will-download", download);
    tell("mun.gone", {});
  });
  await win.loadURL("about:blank");
  wc.debugger.attach("1.3");
  await wc.debugger.sendCommand("Page.enable");
  await wc.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: fixes });
  wc.debugger.on("message", (ev, method, params) => tell(method, params));
  let end;
  return {
    send: async (method, params) => {
      if (process.platform === "darwin" && method === "Input.dispatchTouchEvent" && !params.touchPoints.length) end = still();
      if (method.startsWith("Input.")) await end;
      return wc.debugger.sendCommand(method, params);
    },
    on: (fn) => ears.push(fn),
    size: (w, h) => win.isDestroyed() || win.setContentSize(w, h),
    close: () => win.isDestroyed() || win.destroy(),
  };
}

const still = () => new Promise((done) => setTimeout(done, 80));
const say = (m) => process.connected && process.send(m);

const acts = {
  async open({ id, to }) {
    const line = await windowFor(to);
    line.on((method, params) => say({ id, method, params }));
    lines.set(id, line);
  },
  send: ({ id, method, params }) => lines.get(id).send(method, params),
  size: ({ id, w, h }) => lines.get(id)?.size(w, h),
  close({ id }) {
    lines.get(id)?.close();
    lines.delete(id);
  },
};

process.on("message", async ({ n, act, ...m }) => {
  try {
    await app.whenReady();
    say({ n, out: await acts[act](m) });
  } catch (err) {
    say({ n, err: err.message });
  }
});
