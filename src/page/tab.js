import { SourceMap } from "node:module";
import { look, find, put, clear, boxes } from "./look.js";

const QUIET = 250;
const LONG = Number(process.env.MUN_PAGE_MS) || 8000;
export const SLOW = LONG * 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function within(ms, work, asking = () => false) {
  let timer;
  const late = new Promise((done) => {
    const go = () => (timer = setTimeout(() => (asking() ? go() : done(within)), ms));
    go();
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const keys = { enter: ["Enter", 13, "\r"], tab: ["Tab", 9], escape: ["Escape", 27], esc: ["Escape", 27], backspace: ["Backspace", 8], delete: ["Delete", 46], space: [" ", 32, " "], up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39], home: ["Home", 36], end: ["End", 35], pageup: ["PageUp", 33], pagedown: ["PageDown", 34] };
const holds = { alt: 1, ctrl: 2, control: 2, cmd: 4, meta: 4, shift: 8 };
const picked = ["date", "time", "datetime-local", "month", "week", "color", "range"];

function show(a) {
  if (a.type === "string") return a.value;
  if ("value" in a) return JSON.stringify(a.value);
  if (a.preview?.properties && a.subtype !== "error") {
    const bits = a.preview.properties.map((p) => (a.subtype === "array" ? p.value : `${p.name}: ${p.value}`)).join(", ");
    return a.subtype === "array" ? `[${bits}]` : `{${bits}}`;
  }
  return a.description || a.unserializableValue || a.type;
}

function said(args) {
  const [first, ...rest] = args;
  if (first?.type !== "string") return args.map(show).join(" ");
  const text = first.value.replace(/%([sdifoOc%])/g, (all, k) => (k === "%" ? "%" : !rest.length ? all : k === "c" ? (rest.shift(), "") : show(rest.shift())));
  return [text, ...rest.map(show)].join(" ");
}

// what's on the clipboard is the user's, so a page can't change it
export const hands = `{
  const { apply } = Reflect;
  const low = String.prototype.toLowerCase;
  const run = Document.prototype.execCommand;
  Document.prototype.execCommand = function execCommand(name, ui, value) {
    const what = "" + name;
    const is = apply(low, what, []);
    return is === "copy" || is === "cut" ? false : apply(run, this, [what, ui, value]);
  };
}`;

const chatter = /^\[(vite|HMR|Fast Refresh)\]|React DevTools/;

export class Tab {
  constructor(line, { allow, short, sent }) {
    Object.assign(this, { line, allow, short, sent, busy: new Map(), errors: [], logs: [], failed: [], said: [], scripts: new Map(), hold: 0, x: 0, y: 0 });
    line.on((method, p, kid) => kid || this.got(method, p));
  }

  async start(pass) {
    Object.assign(this, { pass, new: true, cold: true });
    for (const d of ["Page", "Runtime", "Network", "Log", "Debugger"]) await this.send(`${d}.enable`);
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: hands });
    await this.send("Debugger.setBreakpointsActive", { active: false });
    await this.send("Fetch.enable", { handleAuthRequests: true, patterns: [{ resourceType: "Document" }] });
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    this.frame = (await this.send("Page.getFrameTree")).frameTree.frame.id;
    this.new = false;
  }

  async send(method, params) {
    if (this.gone) throw new Error("The page crashed.");
    // a chrome that just started can need long for its first page on a slow computer
    const most = this.cold ? LONG * 3 : LONG;
    const work = this.line.send(method, params);
    const asking = () => this.hold;
    // half a password is worse than a late one
    const patient = this.new || method === "Page.navigate" || (this.yours && method.startsWith("Input."));
    let out = await within(patient ? SLOW : most, work, asking);
    if (out !== within) return out;
    if (this.new) throw new Error(`Nothing came back in ${SLOW / 1000} seconds.`);
    let spot = await this.where();
    const page = [...this.busy.values()].find((r) => r.page && r.frame === this.frame)?.url || this.slow;
    if (spot || !page) {
      // chrome can be late on a slow computer, and only a loop has no answer after it went on
      this.goOn();
      out = await within(spot ? LONG / 2 : most, work, asking);
      if (out !== within) return out;
      spot = (await this.where()) || spot;
    }
    // you're in the page, and it would take no click or key again
    if (this.yours) this.goOn();
    if (!spot && page) throw Object.assign(new Error(`${this.short(page)} didn't answer in ${Math.round(most / 1000)} seconds.`), { froze: true });
    throw Object.assign(new Error(`The page froze. Its code has been busy for ${Math.round(most / 1000)} seconds${spot ? ` in ${spot}` : ""}, so look for a loop that never ends.`), { froze: true });
  }

  // events
  got(method, p) {
    if (method === "Fetch.authRequired") return this.quiet("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse: p.authChallenge.source === "Proxy" ? { response: "ProvideCredentials", username: "mun", password: this.pass } : { response: "CancelAuth" } });
    if (method === "Fetch.requestPaused") return this.door(p);
    if (method === "Page.frameNavigated" && !p.frame.parentId) {
      Object.assign(this, { url: p.frame.url, world: null, frame: p.frame.id });
      this.busy.clear();
      this.scripts.clear();
    }
    if (method === "Runtime.executionContextsCleared") this.world = null;
    if (method === "Page.frameStartedLoading" && p.frameId === this.frame) this.loaded = false;
    if (method === "Page.frameStoppedLoading" && p.frameId === this.frame) this.loaded = true;
    if (method === "Page.javascriptDialogOpening") {
      if (this.said.length < 5) this.said.push(`The page showed ${p.type === "beforeunload" ? "a leave page question" : `${p.type === "alert" ? "an alert" : `a ${p.type} box`} saying "${p.message.slice(0, 200)}"`} and mun pressed OK.`);
      return this.quiet("Page.handleJavaScriptDialog", { accept: true, ...(p.type === "prompt" && { promptText: p.defaultPrompt }) });
    }
    if (method === "Page.navigatedWithinDocument" && p.frameId === this.frame) this.url = p.url;
    if (method === "Network.requestWillBeSent" || method === "Network.webSocketCreated") this.sent(p.request?.url || p.url);
    if (method === "Network.requestWillBeSent" && !["EventSource", "Ping", "WebSocket"].includes(p.type) && /^https?:/.test(p.request.url)) this.busy.set(p.requestId, { url: p.request.url, method: p.request.method, frame: p.frameId, page: p.type === "Document" });
    if (method === "Page.frameDetached") for (const [id, r] of this.busy) if (r.page && r.frame === p.frameId) this.busy.delete(id);
    if (method === "Network.responseReceived" && p.response.status >= 400 && !Object.keys(p.response.headers).some((k) => k.toLowerCase() === "x-mun")) this.fail(p.requestId, String(p.response.status));
    if (method === "Network.loadingFinished") this.busy.delete(p.requestId);
    if (method === "Network.loadingFailed") {
      if (!p.canceled && p.errorText !== "net::ERR_ABORTED") this.fail(p.requestId, p.blockedReason ? `blocked by the page's own rules (${p.blockedReason})` : p.corsErrorStatus ? "the other server doesn't let this page read it (CORS)" : p.errorText.replace(/^net::/, ""), true);
      this.busy.delete(p.requestId);
    }
    if (method === "Runtime.consoleAPICalled") {
      const text = said(p.args);
      if (chatter.test(text)) return;
      if (["error", "assert", "warning"].includes(p.type)) this.error(`${p.type === "warning" ? "Warning: " : ""}${text}`, p.stackTrace?.callFrames);
      else if (!["clear", "endGroup"].includes(p.type)) this.logs.push(text.slice(0, 300));
      if (this.logs.length > 50) this.logs.shift();
    }
    if (method === "Runtime.exceptionThrown") {
      const d = p.exceptionDetails;
      const text = (d.exception ? show(d.exception) : d.text).split("\n    at ")[0].replace(/^Uncaught (\(in promise\) )?/, "");
      this.error(text, d.stackTrace?.callFrames || (d.url && d.columnNumber ? [d] : []));
    }
    if (method === "Log.entryAdded" && p.entry.level === "error" && !["network", "intervention", "recommendation", "deprecation", "violation"].includes(p.entry.source)) this.error(p.entry.text, p.entry.lineNumber ? [{ url: p.entry.url, lineNumber: p.entry.lineNumber }] : []);
    if (method === "Debugger.scriptParsed" && /^https?:/.test(p.url)) this.scripts.set(p.scriptId, { url: p.url, map: p.sourceMapURL });
    if (method === "Debugger.paused" || method === "Debugger.resumed") this.asleep = method === "Debugger.paused";
    if (method === "Debugger.paused") this.stuck?.(p.callFrames[0]);
    if (method === "mun.popup" || method === "Page.windowOpen") this.once(`The page tried to open ${this.short(p.url)} in a new tab. Pass it as page to see it.`);
    if (method === "mun.download") this.once(`The page started a download of ${this.short(p.url)}. mun doesn't save it.`);
    if (method === "Inspector.targetCrashed" || method === "mun.gone") this.gone = true;
  }

  quiet(method, params) {
    this.line.send(method, params).catch(() => {});
  }

  once(text) {
    if (this.said.length < 5 && !this.said.includes(text)) this.said.push(text);
  }

  async door({ requestId, request, frameId }) {
    this.hold++;
    const yes = await this.allow(request.url, frameId === this.frame).catch(() => false);
    this.hold--;
    if (yes) this.quiet("Fetch.continueRequest", { requestId });
    else this.quiet("Fetch.failRequest", { requestId, errorReason: "Aborted" });
  }

  fail(id, why, net) {
    const r = this.busy.get(id);
    if (!r || /\/favicon\.ico$/.test(r.url)) return;
    this.failed.push({ ...r, why, net });
  }

  error(text, frames = []) {
    text = text.replace(/\n\s*\n/g, "\n");
    const web = frames.filter((f) => /^https?:/.test(f.url));
    const mine = web.filter((f) => !/\/(node_modules|@\w+)\//.test(f.url));
    const at = [...new Set((mine.length ? mine.slice(0, 3) : web.slice(0, 1)).map((f) => this.source(f) || `${this.short(f.url)}:${f.lineNumber + 1}${f.columnNumber ? `:${f.columnNumber + 1}` : ""}`))];
    const same = this.errors.find((e) => e.text === text && e.at[0] === at[0]);
    if (same) same.n++;
    else if (this.errors.length < 50) this.errors.push({ text, at, n: 1 });
  }

  source({ scriptId, lineNumber, columnNumber }) {
    const s = this.scripts.get(scriptId);
    const data = /^data:application\/json[^,]*;base64,(.*)$/.exec(s?.map || "")?.[1];
    if (!data) return "";
    let e;
    try {
      s.lines ??= new SourceMap(JSON.parse(Buffer.from(data, "base64")));
      e = s.lines.findEntry(lineNumber, columnNumber);
    } catch {
      s.map = "";
    }
    if (typeof e?.originalSource !== "string") return "";
    const name = s.lines.payload.sources.length > 1 ? e.originalSource.replace(/^(webpack:\/\/[^/]*\/)?(\.{0,2}\/)*/, "") : this.short(s.url).replace(/^\//, "");
    return `${name}:${e.originalLine + 1}:${e.originalColumn + 1}`;
  }

  fresh() {
    Object.assign(this, { errors: [], logs: [], failed: [], said: [] });
  }

  // page code
  async run(fn, ...args) {
    const go = async () => {
      this.world ??= (await this.send("Page.createIsolatedWorld", { frameId: this.frame, worldName: "mun" })).executionContextId;
      const { result, exceptionDetails: bad } = await this.send("Runtime.evaluate", { contextId: this.world, expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true });
      if (bad) throw new Error(bad.exception?.description || bad.text);
      if (/^http/.test(this.url)) this.cold = false;
      return result.value;
    };
    return go().catch(async (err) => {
      if (err.froze || !/context|navigat/i.test(err.message)) throw err;
      this.world = null;
      await sleep(200);
      return go().catch((err) => {
        throw err.froze ? err : new Error("The page keeps loading itself again, so mun couldn't read it.");
      });
    });
  }

  // history.back() in the page can run twice, because run tries again when the page goes away under it
  async turn(by) {
    const { currentIndex, entries } = await this.send("Page.getNavigationHistory");
    const to = entries[currentIndex + by];
    if (to) await this.send("Page.navigateToHistoryEntry", { entryId: to.id });
  }

  async where() {
    const at = new Promise((done) => (this.stuck = done));
    this.quiet("Debugger.pause");
    const f = await within(2000, at);
    this.stuck = null;
    return f !== within && `${f.functionName ? `${f.functionName}, ` : ""}${this.short(this.scripts.get(f.location.scriptId)?.url || "the page")}:${f.location.lineNumber + 1}`;
  }

  rest() {
    this.quiet("Debugger.pause");
  }

  goOn() {
    if (this.asleep) return this.quiet("Debugger.resume");
    // it can still stop later, at the first code that runs
    this.quiet("Debugger.setSkipAllPauses", { skip: true });
    this.quiet("Debugger.resume");
    this.quiet("Runtime.evaluate", { expression: "0" });
    this.quiet("Debugger.setSkipAllPauses", { skip: false });
  }

  // a loop that never ends keeps the next page out too
  halt() {
    this.quiet("Runtime.terminateExecution");
    this.quiet("Runtime.evaluate", { expression: "0" });
  }

  async wake() {
    await this.send("Debugger.setSkipAllPauses", { skip: true });
    const slept = this.asleep;
    if (slept) await this.send("Debugger.resume");
    await this.send("Runtime.evaluate", { expression: "0" });
    await this.send("Debugger.setSkipAllPauses", { skip: false });
    if (slept) await this.settle(2000);
  }

  async settle(most = LONG) {
    let still = Date.now();
    let calm = Date.now();
    let left = most;
    while (left > 0 && !this.gone) {
      const at = Date.now();
      if (this.busy.size || !this.loaded || this.hold) still = Date.now();
      if (this.busy.size || this.hold) calm = Date.now();
      if (Date.now() - still >= QUIET || Date.now() - calm > 3000) break;
      await sleep(40);
      if (!this.hold) left -= Date.now() - at;
    }
    this.slow = left <= 0 && [...this.busy.values()][0]?.url;
    this.busy.clear();
  }

  async goto(url) {
    this.fresh();
    this.busy.clear();
    this.loaded = false;
    const { errorText } = await this.send("Page.navigate", { url }).catch((err) => (err.froze ? { errorText: `nothing came back in ${SLOW / 1000} seconds` } : Promise.reject(err)));
    if (errorText) return errorText;
    await this.settle();
  }

  async size(width) {
    this.width = width;
    this.height = width < 600 ? 844 : 800;
    await this.send("Emulation.setDeviceMetricsOverride", { width, height: this.height, deviceScaleFactor: 1, mobile: width < 600 });
  }

  get lost() {
    return this.url?.startsWith("chrome-error:");
  }

  look() {
    return this.lost ? { title: "", lines: [], notes: [], broken: [] } : this.run(look);
  }

  async picture() {
    const scale = Math.min(1, 1024 / this.width);
    const { data } = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 70, clip: { ...(await this.run("() => ({ x: scrollX, y: scrollY })")), width: this.width, height: this.height, scale } });
    return { image: { type: "image/jpeg", data }, scale };
  }

  // steps
  async mouse(type, more) {
    await this.send("Input.dispatchMouseEvent", { type, x: this.x, y: this.y, ...more });
  }

  async aim(want) {
    const xy = /^(\d+)\s*,\s*(\d+)$/.exec(want);
    const at = xy ? { x: Number(xy[1]), y: Number(xy[2]) } : await this.run(find, want);
    if (at.no) throw new Error(at.no);
    if (at.over) throw new Error(`It can't be clicked, ${at.over} is on top of it.`);
    Object.assign(this, { x: at.x, y: at.y });
    await this.mouse("mouseMoved");
    return at;
  }

  async click(button = "left", times = 1) {
    for (let clickCount = 1; clickCount <= times; clickCount++) for (const type of ["mousePressed", "mouseReleased"]) await this.mouse(type, { button, clickCount });
  }

  async key(name) {
    const bits = name.split("+").map((s) => s.trim());
    const last = bits.pop() || "+";
    const modifiers = bits.reduce((n, b) => n | (holds[b.toLowerCase()] || 0), 0);
    const known = keys[last.toLowerCase().replace(/^arrow/, "")];
    if (!known && [...last].length > 1) throw new Error(`There's no key called ${last}. Use names like Enter, Tab, Escape, Down or a.`);
    if (modifiers & 6 ? /^[cvx]$/i.test(last) : modifiers & 8 && last.toLowerCase() === "delete") throw new Error("Copy and paste are off, because the clipboard is the user's. Type the text with a step like type 2 some text.");
    const [key, code, text] = known || [last, /^[a-z\d]$/i.test(last) ? last.toUpperCase().charCodeAt(0) : 0, last];
    const data = { key, code: known && key !== " " ? key : key === " " ? "Space" : /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : "", windowsVirtualKeyCode: code, modifiers };
    const types = text && !(modifiers & 7);
    await this.send("Input.dispatchKeyEvent", { type: types ? "keyDown" : "rawKeyDown", ...data, ...(types && { text }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...data });
  }

  async type(want, text) {
    if (!want) return this.send("Input.insertText", { text });
    const at = await this.aim(want);
    if (at.off) throw new Error("It's disabled, so nothing can be typed in it.");
    if (at.tag === "select" || picked.includes(at.type)) return this.set(text);
    if (["checkbox", "radio", "file", "button", "submit"].includes(at.type)) throw new Error("That isn't a text box.");
    await this.click();
    await this.run(clear);
    if (text) await this.send("Input.insertText", { text });
    else await this.key("Backspace");
  }

  async split(rest) {
    const [, n, quoted, more = ""] = /^(?:\[?(\d+)\]?|"([^"]+)")(?:\s+([\s\S]*))?$/.exec(rest) || [];
    const bare = (s) => s.trim().replace(/^"([\s\S]*)"$/, "$1");
    if (n || (quoted && more)) return [n || quoted, bare(more)];
    const { names, on } = await this.run(boxes);
    const [, what, into] = /^([\s\S]*?)\s+in(?:to)?\s+(?:the\s+)?(\S[\s\S]*)$/i.exec(rest) || [];
    const last = into && (/^\[?(\d+)\]?$/.exec(into)?.[1] || names.find(([x]) => x === bare(into).toLowerCase())?.[1]);
    if (last) return [String(last), bare(what)];
    const first = names.filter(([x]) => rest.toLowerCase().startsWith(`${x} `)).sort((a, b) => b[0].length - a[0].length)[0];
    if (first) return [String(first[1]), bare(rest.slice(first[0].length))];
    if (!on) throw new Error("Say which box, like type 2 some text or select 4 Large.");
    return ["", bare(rest)];
  }

  async set(value) {
    const no = await this.run(put, value);
    if (no) throw new Error(no);
  }

  async step(text) {
    const s = String(text).trim();
    const [, verb, rest] = /^(double[ -]?click|right[ -]?click|click|type|press|select|choose|hover|scroll|wait|back|reload)\b\s*(?:on\s+)?([\s\S]*)$/i.exec(s) || [];
    const bare = (rest || "").trim().replace(/^\[(\d+)\]$|^"([\s\S]*)"$/, "$1$2");
    const word = (verb || "").toLowerCase().replace(/[ -]/g, "");
    if (/click$/.test(word)) {
      const at = await this.aim(bare);
      if (at.off) throw new Error("It's disabled, so a click does nothing.");
      if (at.tag === "select") throw new Error("It's a list to pick from. Use a step like select 4 Large.");
      await this.click(word === "rightclick" ? "right" : "left", word === "doubleclick" ? 2 : 1);
    } else if (word === "hover") await this.aim(bare);
    else if (word === "type") await this.type(...(await this.split(rest.trim())));
    else if (word === "press") await this.key(bare);
    else if (["select", "choose"].includes(word)) {
      const [name, what] = await this.split(rest.trim());
      const at = await this.aim(name);
      if (at.tag !== "select") throw new Error("That isn't a list to pick from. Click it instead.");
      await this.set(what);
    } else if (word === "scroll") {
      const by = /^up/i.test(bare) ? -600 : 600;
      if (!/^(up|down)?$/i.test(bare)) await this.aim(bare);
      else {
        Object.assign(this, { x: this.width / 2, y: this.height / 2 });
        await this.mouse("mouseWheel", { deltaX: 0, deltaY: by });
      }
    } else if (word === "wait") await sleep(Math.min(10, Number.parseFloat(bare) || 1) * 1000);
    else if (word === "back") await this.turn(-1);
    else if (word === "reload") {
      this.loaded = false;
      await this.send("Page.reload");
    } else throw new Error("mun doesn't know that step. Use click, type, press, select, hover, scroll, wait, back, reload or more.");
    await sleep(60);
    await this.settle(4000);
  }
}
