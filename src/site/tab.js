import crypto from "node:crypto";
import { spot } from "../page/gate.js";
import { hands, Tab } from "../page/tab.js";
import { about, acts, hard, kindOf, query, reads, shape, strict } from "./acts.js";
import { claim, track } from "./secret.js";
import { beat, hold } from "./wire.js";

// a worker of the site can send things later where mun can't see them
const alone = "try { Object.defineProperty(ServiceWorkerContainer.prototype, 'register', { value: () => Promise.reject(new Error('off')) }); delete window.SharedWorker; } catch {}";
// a closed part of a page would hide its password box from mun too
const opened = "{ const { apply } = Reflect; const run = Element.prototype.attachShadow; Element.prototype.attachShadow = function attachShadow(o) { return apply(run, this, [{ ...o, mode: 'open' }]); }; }";
const plain = ["GET", "HEAD", "OPTIONS"];
const every = { handleAuthRequests: true, patterns: [{ urlPattern: "*" }] };
const NO = "The user said no";

// many people's sites live under one of these
const homes = /\.(github\.io|gitlab\.io|vercel\.app|netlify\.app|pages\.dev|workers\.dev|herokuapp\.com|web\.app|firebaseapp\.com|blogspot\.com|myshopify\.com|onrender\.com|fly\.dev|amazonaws\.com|azurewebsites\.net)(:\d+)?$/;
const main = (key) => {
  const bits = key.replace(/:\d+$/, "").split(".");
  if (bits.length < 3 || /^[\d.]+$|:/.test(key.replace(/:\d+$/, ""))) return key;
  return bits.slice((bits.at(-1).length === 2 && bits.at(-2).length < 4) || homes.test(key) ? -3 : -2).join(".");
};
export const kin = (a, b) => a === b || main(a) === main(b);

export class Site extends Tab {
  constructor(line, opts) {
    super(line, opts);
    Object.assign(this, { sure: opts.sure, typed: opts.typed, signed: opts.signed, moved: opts.moved, kids: new Map(), wires: new Set(), known: new Set(), refused: new Map(), noes: new Set(), asks: new Map(), tag: `m${crypto.randomBytes(12).toString("hex")}`, passed: 0, leaky: false, act: null });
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
    await send("Runtime.addBinding", { name: this.tag });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${hold})("${this.tag}")` });
    if (kid) await send("Page.addScriptToEvaluateOnNewDocument", { source: hands });
  }

  got(method, p, kid) {
    if (kid) return;
    if (method === "Fetch.requestPaused") return this.door(p);
    if (method === "Runtime.bindingCalled") return p.name === this.tag ? this.speak(p) : this.heard(p);
    if (method === "Target.attachedToTarget") return this.adopt(p);
    if (method === "Target.detachedFromTarget") return this.kids.delete(p.sessionId);
    if (method === "Page.fileChooserOpened") return this.once("The page asked for a file. mun doesn't upload files to sites.");
    if (method === "Page.javascriptDialogOpening" && p.type !== "beforeunload") return this.dialog(p);
    if (method === "Network.responseReceived" && p.type === "Document" && p.frameId === this.frame) this.status = p.response.status;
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
    // something went out that mun wasn't asked about
    if (method === "Network.webSocketFrameSent" && [1, 2].includes(p.response.opcode) && --this.passed < 0) {
      this.passed = 0;
      this.leaky = true;
    }
  }

  // frames of other sites and workers
  async adopt({ sessionId: kid, targetInfo: { type, url } }) {
    this.kids.set(kid, { type, url });
    const send = (method, params) => this.line.send(method, params, kid).catch(() => {});
    if (type === "service_worker") return;
    if (["iframe", "page"].includes(type)) {
      await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Fetch.enable", every), this.guard(kid).catch(() => {}), send("Page.setInterceptFileChooserDialog", { enabled: true })]);
    }
    if (/worker/.test(type)) {
      await send("Runtime.enable");
      await send("Runtime.addBinding", { name: this.tag });
      await send("Runtime.evaluate", { expression: `(${hold})("${this.tag}")` });
    }
    await Promise.all([send("Network.enable"), send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })]);
    send("Runtime.runIfWaitingForDebugger");
  }

  child(method, p, kid) {
    if (method === "Fetch.requestPaused") return this.door(p, kid);
    if (method === "Fetch.authRequired") return this.auth(p, kid);
    if (method === "Runtime.bindingCalled") return p.name === this.tag ? this.speak(p, kid) : this.heard(p, true);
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

  // a message the page wants to send over a line it keeps open
  async speak({ payload, executionContextId: contextId }, kid) {
    const { n, url, body, raw } = JSON.parse(payload);
    const request = { method: "POST", url, postData: body, raw };
    this.hold++;
    const act = this.act;
    const late = !act || act.no || act.load || act.reads || act.link;
    const yes = this.yours || !this.says(request) || (!(late && this.again(request)) && (await this.agreed({ request }).catch(() => false)));
    this.hold--;
    if (yes) this.passed++;
    this.line.send("Runtime.evaluate", { contextId, expression: `dispatchEvent(new CustomEvent("${this.tag}", { detail: [${n}, ${yes}] }))` }, kid).catch(() => {});
  }

  says(request) {
    const { act } = this;
    const key = shape(request);
    if (act?.free) return false;
    if (this.again(request)) return true;
    if (!act || act.load) {
      this.known.add(key);
      return false;
    }
    if (beat(request.postData) || (this.known.has(key) && !(act.strict && request.raw))) return false;
    return act.no || act.strict || !(act.reads || act.link);
  }

  // what you said no to, in other words
  again(request) {
    if (plain.includes(request.method)) return this.noes.has(kindOf(request));
    return this.refused.has(shape(request)) || (this.noes.has(kindOf(request)) && !this.known.has(shape(request)) && !query(request.postData));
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
    if (this.yours || !this.sends(p)) return true;
    const { act } = this;
    // a page that tries again after a no
    if (this.again(p.request) && (!act || act.no || act.load || act.reads || act.link)) {
      this.once("The page tried again to send what the user said no to, and mun stopped it.");
      return false;
    }
    return this.agreed(p, this.foreign(p.request) && spot(p.request.url).key);
  }

  // a page of one site that sends to another one where the user is signed in
  foreign({ method, url, headers = {} }) {
    if (plain.includes(method) && !acts(url)) return false;
    const { key } = spot(url);
    if (![...this.signed()].some((k) => kin(k, key))) return false;
    const from = Object.entries(headers).find(([k, v]) => /^(origin|referer)$/i.test(k) && URL.canParse(v))?.[1] || this.url;
    return !kin(spot(from).key, key);
  }

  sends({ request, resourceType, redirectedRequestId }) {
    const { act } = this;
    const { method, url } = request;
    if (this.foreign(request) || (!act?.free && this.again(request))) return true;
    if (act?.free) return false;
    if (plain.includes(method)) {
      if (!act || act.load || redirectedRequestId) return false;
      const main = ["Document", "XHR", "Fetch"].includes(resourceType);
      return (act.strict || main) && (acts(url) || (main && !!act.hard));
    }
    if (!act || act.load) {
      if (resourceType === "Document") return true;
      this.known.add(shape(request));
      return false;
    }
    if (act.strict) return true;
    const seen = !(request.hasPostData && request.postData === undefined);
    if (resourceType === "Ping" || (seen && this.known.has(shape(request))) || query(request.postData)) return false;
    return method !== "POST" || !(act.reads || (act.link && resourceType !== "Document"));
  }

  async agreed({ request, resourceType }, far) {
    const act = (this.act ||= { what: resourceType === "Document" ? "send a form" : "send something", load: true });
    const key = request.method && shape(request);
    if (far) {
      if (resourceType !== "Document") {
        this.once(`The page tried to send something to ${far}, where the user is signed in, and mun stopped it.`);
        return false;
      }
      act.far ||= {};
      const yes = await (act.far[far] ??= this.sure(act, request)).catch(() => false);
      if (!yes) this.refuse(request, act.what);
      return yes;
    }
    if (act.no) return false;
    act.asked ??= this.sure(act, { ...request, again: this.refused.get(key) || (key && this.noes.has(kindOf(request)) && act.what) });
    const yes = await act.asked.catch(() => false);
    if (key && !yes) this.refuse(request, act.what);
    else if (key) {
      this.refused.delete(key);
      this.noes.delete(kindOf(request));
    }
    act[yes ? "free" : "no"] = true;
    return yes;
  }

  refuse(request, what) {
    if (!plain.includes(request.method)) this.refused.set(shape(request), what);
    this.noes.add(kindOf(request));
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
    const yes = !act || act.free || !(this.leaky && this.wires.size) || (await this.agreed({ request: { url: this.url } }));
    this.hold--;
    this.once(`The page asked "${said}" and mun pressed ${yes ? "OK" : "Cancel"}.`);
    end(yes);
  }

  // steps
  async ready(what, at, more = {}) {
    this.act = { what, at, strict: strict(at.name), hard: !at.search && hard(at.name || "", at), reads: at.tab || reads(at.name || "") || (at.get && at.search), link: at.goes && !strict(at.name), ...more };
    if (this.act.strict && this.leaky && this.wires.size && !(await this.agreed({ request: { url: this.url } }))) throw new Error(`${NO} to this.`);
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
      await this.run(claim);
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
    await this.ready(`press ${name}${at.name && !at.empty ? ` in "${at.name}"` : ""}`, at, { strict: !reading && !newline && (at.box ? enter && !at.search : enter ? strict(at.name) : /^(delete|backspace)$/.test(last)), reads: reading, ...(!enter && { link: false }) });
    if (newline && this.leaky && this.wires.size && !(await this.agreed({ request: { url: this.url } }))) throw new Error(`${NO} to this.`);
    return super.key(name);
  }

  // a part of the page mun can't look into
  async sealed() {
    const { root } = await this.send("DOM.getDocument", { depth: -1, pierce: true });
    const walk = (at, shut) => (shut && /^(input|textarea)$/.test(at.localName)) || [...(at.children || []), ...(at.contentDocument ? [at.contentDocument] : [])].some((x) => walk(x, shut)) || (at.shadowRoots || []).some((x) => x.shadowRootType !== "user-agent" && walk(x, shut || x.shadowRootType === "closed"));
    return walk(root, false);
  }

  async step(text) {
    const verb = String(text).trim().toLowerCase();
    if (/^(scroll|hover|back)\b/.test(verb)) this.act = { what: verb, strict: false, link: true };
    if (/^reload\b/.test(verb)) this.act = { what: "load the page again", load: true };
    await super.step(text);
    const { act } = this;
    if (act?.no) throw new Error(`${NO} to this, so nothing was sent.${act.why ? ` Their reason: ${act.why}` : ""}`);
  }
}
