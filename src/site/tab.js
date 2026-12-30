import { hands, Tab } from "../page/tab.js";
import { about, acts, query, reads, shape, strict } from "./acts.js";
import { track } from "./secret.js";

// a worker of the site can send things later where mun can't see them
const alone = "try { Object.defineProperty(ServiceWorkerContainer.prototype, 'register', { value: () => Promise.reject(new Error('off')) }); delete window.SharedWorker; } catch {}";
// a closed part of a page would hide its password box from mun too
const opened = "{ const { apply } = Reflect; const run = Element.prototype.attachShadow; Element.prototype.attachShadow = function attachShadow(o) { return apply(run, this, [{ ...o, mode: 'open' }]); }; }";
const plain = ["GET", "HEAD", "OPTIONS"];
const every = { handleAuthRequests: true, patterns: [{ urlPattern: "*" }] };
const NO = "The user said no";

export class Site extends Tab {
  constructor(line, opts) {
    super(line, opts);
    Object.assign(this, { sure: opts.sure, typed: opts.typed, moved: opts.moved, kids: new Map(), wires: new Set(), known: new Set(), asks: new Map(), act: null });
    line.on((method, p, kid) => kid && this.child(method, p, kid));
  }

  async start(pass) {
    await super.start(pass);
    await this.guard();
    await this.send("Fetch.enable", every);
    await this.send("Network.setBypassServiceWorker", { bypass: true });
    await this.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  }

  async guard(kid) {
    const send = (method, params) => (kid ? this.line.send(method, params, kid) : this.send(method, params));
    await send("Runtime.addBinding", { name: "munTell", executionContextName: "mun" });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${track})()`, worldName: "mun" });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: alone });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: opened });
    if (kid) await send("Page.addScriptToEvaluateOnNewDocument", { source: hands });
  }

  got(method, p, kid) {
    if (kid) return;
    if (method === "Fetch.requestPaused") return this.door(p);
    if (method === "Runtime.bindingCalled") return this.heard(p);
    if (method === "Target.attachedToTarget") return this.adopt(p);
    if (method === "Target.detachedFromTarget") return this.kids.delete(p.sessionId);
    if (method === "Page.fileChooserOpened") return this.once("The page asked for a file. mun doesn't upload files to sites.");
    if (method === "Page.javascriptDialogOpening" && p.type !== "beforeunload") return this.dialog(p);
    this.wire(method, p);
    if (method === "Page.frameNavigated" && !p.frame.parentId) {
      if (this.act) this.act.load = true;
      this.told = false;
      this.asks.clear();
      super.got(method, p);
      return this.moved();
    }
    super.got(method, p);
    if (method === "Network.requestWillBeSent" && p.type !== "Document" && this.often(p.request)) this.busy.delete(p.requestId);
    if (method === "Page.navigatedWithinDocument") this.moved();
  }

  // a page that asks its server again and again isn't still loading
  often(request) {
    const key = shape(request);
    const n = (this.asks.get(key) || 0) + 1;
    this.asks.set(key, n);
    return n > 3;
  }

  wire(method, p, kid = "") {
    if (method === "Network.webSocketCreated") this.wires.add(`${kid} ${p.requestId}`);
    if (method === "Network.webSocketClosed") this.wires.delete(`${kid} ${p.requestId}`);
    if (method === "Page.frameNavigated" && !p.frame.parentId && !kid) this.wires.clear();
  }

  // frames of other sites and workers
  async adopt({ sessionId: kid, targetInfo: { type, url } }) {
    this.kids.set(kid, { type, url });
    const send = (method, params) => this.line.send(method, params, kid).catch(() => {});
    if (type === "service_worker") return;
    if (type === "iframe") {
      await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Fetch.enable", every), this.guard(kid).catch(() => {}), send("Page.setInterceptFileChooserDialog", { enabled: true })]);
    }
    await Promise.all([send("Network.enable"), send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })]);
    send("Runtime.runIfWaitingForDebugger");
  }

  child(method, p, kid) {
    if (method === "Fetch.requestPaused") return this.door(p, kid);
    if (method === "Fetch.authRequired") return this.auth(p, kid);
    if (method === "Runtime.bindingCalled") return this.heard(p, true);
    if (method === "Target.attachedToTarget") return this.adopt(p);
    if (method === "Target.detachedFromTarget") {
      this.kids.delete(p.sessionId);
      for (const w of this.wires) if (w.startsWith(`${p.sessionId} `)) this.wires.delete(w);
    }
    this.wire(method, p, kid);
  }

  auth(p, kid) {
    this.line.send("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse: p.authChallenge.source === "Proxy" ? { response: "ProvideCredentials", username: "mun", password: this.pass } : { response: "CancelAuth" } }, kid).catch(() => {});
  }

  heard({ name, payload }, far) {
    if (name !== "munTell") return;
    const { id, v, odd, far: inner } = JSON.parse(payload);
    if (far || inner) this.told = true;
    this.typed(id, v, odd);
  }

  // requests
  async door(p, kid) {
    const { requestId, request, frameId, resourceType } = p;
    const answer = (yes) => this.line.send(yes ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId, ...(!yes && { errorReason: "Aborted" }) }, kid).catch(() => {});
    const page = resourceType === "Document";
    const waits = page || (!this.yours && this.sends(p));
    if (!waits) return answer(true);
    this.hold++;
    const yes = await this.may(p, page && !kid && frameId === this.frame).catch(() => false);
    this.hold--;
    answer(yes);
  }

  async may(p, top) {
    if (p.resourceType === "Document" && !(await this.allow(p.request.url, top))) return false;
    return this.yours || !this.sends(p) || this.agreed(p);
  }

  sends({ request, resourceType, redirectedRequestId }) {
    const { act } = this;
    const { method, url } = request;
    if (act?.free) return false;
    if (plain.includes(method)) return !!act && !act.load && !redirectedRequestId && ["Document", "XHR", "Fetch"].includes(resourceType) && acts(url);
    if (!act || act.load) {
      if (resourceType === "Document") return true;
      this.known.add(shape(request));
      return false;
    }
    if (act.strict) return true;
    if (resourceType === "Ping" || this.known.has(shape(request)) || query(request.postData)) return false;
    return !(act.reads && method === "POST");
  }

  async agreed({ request, resourceType }) {
    const act = (this.act ||= { what: resourceType === "Document" ? "send a form" : "send something", load: true });
    if (act.no) return false;
    act.asked ??= this.sure(act, request);
    const yes = await act.asked.catch(() => false);
    act[yes ? "free" : "no"] = true;
    return yes;
  }

  async dialog({ type, message, defaultPrompt }) {
    const end = (accept, text) => this.quiet("Page.handleJavaScriptDialog", { accept, ...(text !== undefined && { promptText: text }) });
    if (this.yours) {
      this.box = { type, text: message.slice(0, 600), end };
      return this.moved();
    }
    const said = message.slice(0, 200);
    if (type === "alert") {
      this.once(`The page showed an alert saying "${said}".`);
      return end(true);
    }
    if (type === "prompt") {
      this.once(`The page asked "${said}" in a box of its own, and mun closed it.`);
      return end(false, defaultPrompt);
    }
    this.hold++;
    const { act } = this;
    if (act) Object.assign(act, { strict: true, said });
    const yes = !act || act.free || !this.wires.size || (await this.agreed({ request: { url: this.url } }));
    this.hold--;
    this.once(`The page asked "${said}" and mun pressed ${yes ? "OK" : "Cancel"}.`);
    end(yes);
  }

  // steps
  async ready(what, at, more = {}) {
    this.act = { what, at, strict: strict(at.name), reads: at.tab || reads(at.name || "") || (!!at.href && !strict(at.name)) || (at.get && at.search), ...more };
    if (this.act.strict && this.wires.size && !(await this.agreed({ request: { url: this.url } }))) throw new Error(`${NO} to this.`);
  }

  async spot(own) {
    const at = await this.run(about, this.x, this.y, !!own);
    if (at.frame) throw new Error("That part of the page is from another site, like a card form or a check that you're human. Only the user can use it, so take the step sign in.");
    return at;
  }

  async aim(want) {
    const at = await super.aim(want);
    this.at = await this.spot();
    return at;
  }

  async click(...how) {
    if (this.busyTyping) return super.click(...how);
    const { at } = this;
    if (at.kind === "file") throw new Error("mun doesn't upload files to sites. The user can do that themselves.");
    await this.ready(`press ${at.name ? `"${at.name}"` : "a button with no name"}`, at);
    return super.click(...how);
  }

  async type(want, text) {
    if (want) await this.aim(want);
    const at = want ? this.at : await this.spot(true);
    if (at.hid) throw new Error("Only the user can fill this in, so take the step sign in. Never type a password or a code yourself.");
    await this.ready(`type in ${at.name ? `"${at.name}"` : "a box"}`, at, { strict: false, reads: at.search });
    this.busyTyping = true;
    try {
      await super.type(want, text);
    } finally {
      this.busyTyping = false;
    }
  }

  async set(value) {
    if (this.at?.hid) throw new Error("Only the user can fill this in, so take the step sign in.");
    if (!this.busyTyping) await this.ready(`pick in ${this.at?.name ? `"${this.at.name}"` : "a list"}`, this.at || {}, { strict: false });
    return super.set(value);
  }

  async key(name) {
    if (this.busyTyping) return super.key(name);
    const last = name.split("+").at(-1).trim().toLowerCase();
    const at = await this.spot(true);
    const moves = /^(tab|esc|escape|up|down|left|right|home|end|pageup|pagedown|shift|arrow\w+)$/.test(last);
    if (at.hid && !moves) throw new Error("Only the user can fill this in, so take the step sign in.");
    const enter = last === "enter" || (last === "space" && !at.box);
    const reading = moves || (at.search && (at.get || last !== "enter")) || (enter && at.tab);
    const newline = last === "enter" && at.edit && name === last;
    await this.ready(`press ${name}${at.name && !at.empty ? ` in "${at.name}"` : ""}`, at, { strict: !reading && !newline && (at.box ? enter && !at.search : enter ? strict(at.name) : /^(delete|backspace)$/.test(last)), reads: reading });
    if (newline && this.wires.size && !(await this.agreed({ request: { url: this.url } }))) throw new Error(`${NO} to this.`);
    return super.key(name);
  }

  async step(text) {
    const verb = String(text).trim().toLowerCase();
    if (/^(scroll|hover|back)\b/.test(verb)) this.act = { what: verb, strict: false, reads: true };
    if (/^reload\b/.test(verb)) this.act = { what: "load the page again", load: true };
    await super.step(text);
    const { act } = this;
    if (act?.no) throw new Error(`${NO} to this, so nothing was sent.${act.why ? ` Their reason: ${act.why}` : ""}`);
  }
}
