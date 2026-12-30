import crypto from "node:crypto";

export const HIDDEN = "[mun hid this line, because it shows something the user typed in private]";
const MOD = 2147483629;
const LEAST = 4;
const SPREAD = 40;

// runs in the page, out of sight of the page's own code
export function track() {
  const me = (globalThis.mun ??= { n: 0, ids: new WeakMap(), els: new Map() });
  if (me.hid) return;
  const boxes = new WeakSet();
  const last = new WeakMap();
  const falls = new WeakSet();
  const loose = new WeakMap();
  let own = new WeakSet();
  const forms = new WeakSet();
  const auto = /\b(current-password|new-password|one-time-code|cc-(number|csc|exp|exp-month|exp-year))\b/;
  const named = /pass ?-?_?(word|code|phrase)|\bpwd\b|one.?time.?(code|pass)|\botp|\b(2|m)fa\b|totp|two.?factor|verif\w*.{0,12}code|(security|auth\w*|login|sign.?in|access|recovery|backup|sms|e?mail).?code|\bcv[vc]2?\b|card.?(number|no\b)|cardnum|\bssn\b|social.?security|\biban\b|(account|routing).?number|(api|secret|private|recovery).?key|(\d|six|four|eight).?digit|confirm\w* code|(secret|security) (answer|question)|(seed|recovery|backup) (phrase|words)|mnemonic|(access|personal|auth\w*|secret|api).?token|code (de |di )?(vérification|verificación|sécurité|seguridad)|código|sicherheitscode|bestätigungscode|验证码|驗證碼|認証コード|인증 ?(코드|번호)|contraseña|mot de passe|passwort|kennwort|senha|пароль|密码|密碼|パスワード|비밀번호|mật khẩu/i;
  const pin = /^\W*((enter|your|new|confirm|repeat|card|current) )*pin( ?(code|number|no))?\W*$/i;
  const code = /^\W*((enter|your|the|type|sms|email|login) )*code\W*$/i;
  const text = (el) => /^(input|textarea)$/.test(el.localName) || el.isContentEditable;
  const single = (el) => el.localName === "input" && el.maxLength === 1 && [...(el.form || el.parentElement?.parentElement || el.parentElement || el).querySelectorAll("input")].filter((x) => x.maxLength === 1).length > 3;
  const about = (el) => [el.name, el.id, el.placeholder, el.title, el.getAttribute("aria-label"), el.getAttribute("autocomplete"), ...[...(el.labels || [])].map((l) => l.textContent.slice(0, 200)), ...(el.getAttribute("aria-labelledby") || "").split(/\s+/).map((x) => x && el.getRootNode().getElementById?.(x)?.textContent.slice(0, 200))].filter(Boolean);
  const secret = (el) => {
    const all = about(el);
    return named.test(all.join(" ")) || all.some((x) => pin.test(x) || code.test(x));
  };
  const value = (el) => String((el.isContentEditable ? el.textContent : el.value) || "");
  const form = (el) => {
    let up = el.form || el.closest('form,dialog,[role="dialog"]');
    for (let i = 0, at = el.parentElement; !up && at && at !== document.body && i < 4; i++, at = at.parentElement) if (at.querySelectorAll("input").length > 1) up = at;
    return up || el.parentElement;
  };
  // a box beside your password that has something in it the agent didn't put there
  const beside = (el) => !!value(el) && !own.has(el) && forms.has(form(el));
  const plain = /^(button|submit|reset|image|checkbox|radio|range|color|file|hidden)$/;

  me.hid = (el) => {
    if (!el || el.nodeType !== 1 || !text(el) || plain.test(el.type)) return false;
    // each frame keeps its own list
    const there = el.ownerDocument.defaultView?.mun;
    if (there?.hid && there !== me) return there.hid(el);
    if (boxes.has(el)) return true;
    if (el.type !== "password" && !auto.test(el.autocomplete || "") && !secret(el) && !single(el)) return beside(el);
    boxes.add(el);
    return true;
  };
  me.yours = () => {
    own = new WeakSet();
  };
  me.own = (el) => {
    const there = el?.ownerDocument?.defaultView?.mun;
    if (there?.own && there !== me) return there.own(el);
    if (el) own.add(el);
  };

  let n = 0;
  const at = new WeakMap();
  function tell(el) {
    if (!me.hid(el)) return;
    const all = single(el) ? [...(el.form || el.parentElement.parentElement).querySelectorAll("input")].filter((x) => x.maxLength === 1) : [el];
    const v = all.map(value).join("");
    const old = last.get(all[0]) || "";
    if (!v || v === old) return;
    // what was there before you rubbed it out counts too
    const less = old.startsWith(v);
    if (!at.has(all[0]) || !(v.startsWith(old) || less) || (less && !falls.has(all[0]))) at.set(all[0], ++n);
    if (less) falls.add(all[0]);
    else falls.delete(all[0]);
    last.set(all[0], v);
    forms.add(form(el));
    globalThis.munTell?.(JSON.stringify({ id: `${me.page} ${at.get(all[0])}`, v, far: globalThis !== top }));
  }

  // keys that go into something that isn't a real text box
  function odd(ev) {
    const el = first(ev);
    if (ev.type !== "keydown" || el.nodeType !== 1 || text(el) || ev.ctrlKey || ev.metaKey) return;
    const old = loose.get(el) || "";
    const v = ev.key === "Backspace" ? old.slice(0, -1) : [...ev.key].length === 1 ? old + ev.key : old;
    if (v === old) return;
    loose.set(el, v);
    if (!at.has(el)) at.set(el, ++n);
    globalThis.munTell?.(JSON.stringify({ id: `${me.page} ${at.get(el)}`, v, odd: true }));
  }
  me.page = Math.random().toString(36).slice(2);
  const first = (ev) => ev.composedPath()[0];
  for (const kind of ["input", "change", "focusout", "keydown"]) addEventListener(kind, (ev) => ev.isTrusted !== false && (tell(first(ev)), odd(ev)), true);
  addEventListener("focusin", (ev) => me.hid(first(ev)), true);
  new MutationObserver((list) => {
    for (const m of list) if (m.oldValue === "password") boxes.add(m.target);
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true });
}

// the agent wrote this one itself
export const claim = () => {
  let el = document.activeElement;
  for (;;) {
    const next = el?.shadowRoot?.activeElement || (/^i?frame$/.test(el?.localName) && el.contentDocument?.activeElement);
    if (!next) break;
    el = next;
  }
  globalThis.mun?.own?.(el);
};

// a picture shows what the text leaves out
export const showing = () => {
  const seen = (el) => el.isConnected && el.getClientRects().length > 0;
  const all = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) walk(el.shadowRoot);
      if (globalThis.mun?.hid?.(el) && seen(el) && (el.value || el.textContent)) all.push(el);
    }
  };
  walk(document);
  return { hid: all.length > 0, text: (document.body?.innerText || "").slice(0, 400000), values: [...document.querySelectorAll("input, textarea")].filter((el) => !globalThis.mun?.hid?.(el)).map((el) => el.value).join("\n").slice(0, 100000) };
};

const flat = (s) => s.normalize("NFKC").toLowerCase();
const tight = (s) => flat(s).replace(/[\s\u200b-\u200d\u2060\ufeff-]/g, "");
const forms = (v) => {
  const url = encodeURIComponent(v.toWellFormed());
  const html = v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  return [v, url, url.replaceAll("%20", "+"), html, JSON.stringify(v).slice(1, -1), Buffer.from(v).toString("base64").replace(/=+$/, "")];
};

// a short code or a plain word is on too many pages, so looking for it would only show an agent when it guessed right
const long = (v) => v.length > 7 && !(/^[\d\W_]+$/.test(v) && v.replace(/\D/g, "").length < 12) && !(/^\p{L}+$/u.test(v) && v.length < 12);

// only a mark of what was typed is kept, made with a key that lives in memory
export class Typed {
  #key = crypto.randomBytes(32);
  #base = 1000 + crypto.randomInt(900000);
  #list = new Map();

  get size() {
    return this.#list.size;
  }

  #mac(s) {
    return crypto.createHmac("sha256", this.#key).update(s).digest("base64");
  }

  #roll(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) n = (n * this.#base + s.charCodeAt(i)) % MOD;
    return n;
  }

  add(id, v, site = "") {
    const marks = new Map();
    for (const s of forms(v).flatMap((f) => [flat(f), tight(f)])) if (s.length >= LEAST) marks.set(this.#mac(s), { size: s.length, roll: this.#roll(s) });
    if (marks.size) this.#list.set(id, { marks, site, long: long(v) });
    else this.#list.delete(id);
  }

  #within(s, list) {
    const sizes = new Map();
    for (const { marks } of list) for (const [mac, { size, roll }] of marks) if (size <= s.length) (sizes.get(size) || sizes.set(size, []).get(size)).push({ mac, roll });
    for (const [size, marks] of sizes) {
      let top = 1;
      for (let i = 1; i < size; i++) top = (top * this.#base) % MOD;
      let n = this.#roll(s.slice(0, size));
      for (let i = 0; ; i++) {
        for (const m of marks) if (m.roll === n && this.#mac(s.slice(i, i + size)) === m.mac) return true;
        if (i + size >= s.length) break;
        n = (((n + MOD - ((s.charCodeAt(i) * top) % MOD)) % MOD) * this.#base + s.charCodeAt(i + size)) % MOD;
      }
    }
    return false;
  }

  has(text, list = [...this.#list.values()]) {
    const s = String(text ?? "").replace(/^> /gm, "");
    return list.length > 0 && s.length >= LEAST && (this.#within(flat(s), list) || this.#within(tight(s), list));
  }

  // on the site you typed it, and only if nobody could guess it
  on(text, near) {
    return this.has(text, [...this.#list.values()].filter((x) => x.long && near(x.site)));
  }

  // you looked and said the agent may see it
  pass(text) {
    for (const x of this.#list.values()) if (x.long && this.has(text, [x])) x.long = false;
  }

  sites() {
    return [...this.#list.values()].map((x) => x.site);
  }

  clean(text) {
    const s = String(text ?? "");
    const among = (list) => this.has(list.join("\n"));
    let lines = s.split("\n");
    if (!this.has(s)) return s;
    const hide = (l) => `${/^> /.test(l) ? "> " : ""}${HIDDEN}`;
    lines = lines.map((l) => (this.has(l) ? hide(l) : l));
    // a code can be spread over a few lines
    for (let i = lines.length - 1; i >= 0 && among(lines); i--) {
      const end = i + SPREAD;
      if (!among(lines.slice(i, end))) continue;
      let k = i + 1;
      while (!among(lines.slice(i, k))) k++;
      for (let j = i; j < k; j++) lines[j] = hide(lines[j]);
    }
    return lines.join("\n");
  }

  clear() {
    this.#list.clear();
  }
}
