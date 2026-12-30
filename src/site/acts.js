import crypto from "node:crypto";

const strong = /\b(send|submit|post|publish|share|reply|comment|tweet|buy|pay|purchase|order|check ?out|subscribe|unsubscribe|donate|bid|book|reserve|transfer|withdraw|deposit|delete|remove|discard|erase|clear|cancel|close (account|issue|pull)|deactivate|disable|revoke|reset|block|ban|report|confirm|accept|agree|approve|authori[sz]e|allow|grant|sign|apply|save|update|change|create|add|invite|merge|deploy|follow|unfollow|like|vote|rate|review|join|leave|register|log ?out|sign ?out|destroy|trash|claim|redeem|retweet|repost|refund|renew|upgrade|downgrade|sell|trade|terminate|suspend|restore|mark|star|pin|done|ok|okay|yes|next|continue|finish|complete|proceed|start|enable|activate|upload|import|move|archive|assign|enviar|publicar|comprar|pagar|eliminar|borrar|envoyer|acheter|payer|supprimer|senden|kaufen|bezahlen|löschen)\b/i;
const reading = /^(search|find|go|filter|filters|sort|sort by.*|(show|see|view|load|read) (more|all|less|older|newer|details|results|comments|replies).*|more|less|older|newer|(next|previous) (page|month|week|day|photo|image|slide)|prev(ious)?|page \d+|\d{1,4}|expand( all)?|collapse( all)?|details|menu|open menu|close menu|refresh|play|pause|mute|unmute|zoom (in|out)|today|day|week|month|year|list|grid|map)$/i;
const words = "delete|remove|destroy|erase|unsubscribe|cancel|confirm|approve|accept|decline|reject|logout|signout|purchase|buy|pay|checkout|transfer|withdraw|send|publish|post|vote|like|follow|unfollow|activate|deactivate|disable|enable|revoke|reset|verify|authorize|authorise|merge|join|leave|rsvp|optout|optin|subscribe|clear|empty|add|create|update|save|submit|close|archive";
const act = new RegExp(`^(${words})$`, "i");
const soft = /^(post|checkout|like|close|follow|join|add|create|update|save|archive|leave|empty|clear|pay|enable|send)$/i;

const split = (s) => s.replace(/([a-z])([A-Z])/g, "$1-$2").replace(/log[-_ ]?out/gi, "logout").replace(/sign[-_ ]?out/gi, "signout").replace(/opt[-_ ]?(in|out)/gi, "opt$1").split(/[-_.+\s]+/).filter(Boolean);
const read = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// an address that does something when it's opened, like /unsubscribe?u=1 or ?action=delete
export function acts(url) {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  const parts = u.pathname.split("/").filter(Boolean).map(read);
  const last = split(parts.at(-1) || "");
  const before = split(parts.at(-2) || "");
  const own = last.length < (u.search ? 4 : 2) && last.some((w) => act.test(w) && !(soft.test(w) && !u.search && parts.length < 3));
  const up = before.length === 1 && act.test(before[0]) && !soft.test(before[0]) && /\d|^.{16,}$/.test(parts.at(-1));
  const asked = [...u.searchParams].some(([k, v]) => (act.test(k) && !soft.test(k)) || (/^(action|act|do|op|cmd|command|method|_method|task|event|mode)$/i.test(k) && split(v).some((w) => act.test(w))));
  return own || up || asked;
}

export const strict = (name) => !name || strong.test(name) || /[^\x00-\x7f]/.test(name.replace(/[…•·×→←“”‘’–—©®™]/g, ""));
const sure = "delete|remove|erase|unsubscribe|cancel|confirm|approve|accept|decline|reject|buy|pay|purchase|order|donate|bid|book|transfer|withdraw|send|publish|post|submit|vote|upvote|downvote|like|follow|unfollow|block|report|redeem|claim|subscribe|check ?out|log ?out|sign ?out";
const press = new RegExp(`^\\W*(yes,? |i |place |complete )?(${sure})\\b`, "i");
const bare = new RegExp(`^\\W*(yes,? |i |place |complete )?(${sure})( (it|this|now|all|me|my|the|an?|here|order|item|post|comment|message|account|subscription|booking|purchase|payment|request|invite|changes))*\\W*$`, "i");

// a name that says it does something, so even a plain load after it is worth an ask
export const hard = (name, at) => (at.tag === "a" ? bare.test(name) : press.test(name) && name.split(/\s+/).length < 6 && !(at.get && /^\W*submit/i.test(name)));
export const reads = (name) => reading.test(name.trim()) && !/^(next|continue)$/i.test(name.trim());

// asks for data that only look like sends
export function query(body) {
  let all;
  try {
    all = [].concat(JSON.parse(body));
  } catch {
    return false;
  }
  return all.length > 0 && all.every((x) => typeof x?.query === "string" && /^\s*(#[^\n]*\n\s*)*(query\b|\{)/.test(x.query) && !/\b(mutation|subscription)\b/.test(x.query));
}

export function shape({ method, url, postData = "" }) {
  const u = URL.canParse(url) ? new URL(url) : { host: "", pathname: url, searchParams: [] };
  const loose = (s) => String(s).replace(/[0-9a-f-]{12,}|\d+/gi, "#");
  return crypto.createHash("sha256").update([method, u.host, loose(u.pathname), [...u.searchParams].map(([k, v]) => `${k}=${loose(v)}`).join("&"), loose(postData.slice(0, 20000))].join("\n")).digest("base64");
}

// the same thing again with other words in it
export function kindOf({ method, url, postData = "" }) {
  const u = URL.canParse(url) ? new URL(url) : { host: "", pathname: url };
  if (method === "GET") return `GET ${url.replace(/\d{9,}/g, "#")}`;
  const [, op = ""] = /["&]?\b(?:operationName|method|action|op|type|event|cmd)\b"?\s*[:=]\s*"?([\w./:-]{1,60})/.exec(postData) || [];
  return `${method} ${u.host}${u.pathname.replace(/[0-9a-f-]{12,}|\d+/gi, "#")} ${op}`;
}

// runs in the page
export function about(x, y, own) {
  const me = globalThis.mun;
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const deep = (root) => {
    const el = root.activeElement;
    if (el?.shadowRoot?.activeElement) return deep(el.shadowRoot);
    if (el && /^i?frame$/.test(el.localName) && el.contentDocument) return deep(el.contentDocument);
    return el;
  };
  const under = (doc, x, y) => {
    let el = doc.elementFromPoint(x, y);
    while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) el = el.shadowRoot.elementFromPoint(x, y);
    if (el && /^i?frame$/.test(el.localName) && el.contentDocument) {
      const r = el.getBoundingClientRect();
      return under(el.contentDocument, x - r.x - el.clientLeft, y - r.y - el.clientTop) || el;
    }
    return el;
  };
  let el = own ? deep(document) : under(document, x, y);
  if (!el) return {};
  if (/^i?frame$/.test(el.localName) && !el.contentDocument) return { frame: cut(el.src || "another site", 200) };
  if (!own && me.at?.isConnected && (me.at.contains(el) || el.contains(me.at) || [...(me.at.labels || [])].some((l) => l.contains(el)))) el = me.at.contains(el) || !el.contains(me.at) ? me.at : el;
  const hot = el.closest('a[href],button,input,select,textarea,summary,label,[role],[onclick],[contenteditable=""],[contenteditable="true"]') || el;
  const it = hot.localName === "label" && hot.control ? hot.control : hot;
  const role = it.getAttribute("role") || "";
  const named = (e) => flat(e.getAttribute("aria-label") || [...(e.labels || [])].map((l) => l.innerText).join(" ") || e.placeholder || e.title || e.name || "");
  const box = /^(textarea|select)$/.test(it.localName) || it.isContentEditable || (it.localName === "input" && !/^(button|submit|reset|image|checkbox|radio)$/.test(it.type));
  const name = cut(box ? named(it) : flat(it.localName === "input" ? (/^(button|submit|reset)$/.test(it.type) ? it.value || it.type : named(it)) : it.getAttribute("aria-label") || it.innerText || it.title || it.querySelector?.("img[alt]")?.alt || ""), 80);
  const form = it.form || it.closest("form");
  const get = !!form && (form.getAttribute("method") || "get").toLowerCase() === "get";
  const boxes = (e) => [...e.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable="true"]')].filter((f) => f.getClientRects().length && !/^(button|submit|reset|image|hidden|search|password)$/.test(f.type || ""));
  let from = form || it.closest('dialog,[role="dialog"],[role="alertdialog"]');
  for (let up = it.localName === "a" ? null : it.parentElement, i = 0; !from && up && up.localName !== "body" && i < 6; up = up.parentElement, i++) if (boxes(up).length) from = up;
  const fields = (from ? boxes(from).slice(0, 14) : box ? [it] : []).map((f) => {
    const v = me.hid?.(f) ? (f.value ? "•••" : "") : /^(checkbox|radio)$/.test(f.type) ? (f.checked ? "on" : "") : f.localName === "select" ? flat(f.selectedOptions[0]?.label) : flat(f.isContentEditable ? f.innerText : f.value);
    return v && `${cut(named(f) || "Text", 60)}: ${cut(v, 600)}`;
  }).filter(Boolean);
  return {
    name,
    tag: it.localName,
    kind: it.type || "",
    hid: !!me.hid?.(it) || !!me.hid?.(el),
    box,
    edit: it.localName === "textarea" || it.isContentEditable,
    search: it.type === "search" || role === "searchbox" || role === "combobox" || !!it.closest('[role="search"],search') || /\b(search|find|filter)\b/i.test(`${named(it)} ${it.name || ""} ${it.id || ""}`),
    get,
    href: it.localName === "a" ? it.href : "",
    goes: it.localName === "a" && /^https?:/.test(it.href) && it.href.replace(/#.*$/, "") !== location.href.replace(/#.*$/, ""),
    tab: /^(tab|treeitem)$/.test(role) || it.localName === "summary" || it.hasAttribute("aria-haspopup") || it.hasAttribute("aria-expanded"),
    empty: it === document.body || it === document.documentElement,
    fields,
    row: cut(flat((it.closest('li,tr,article,[role="row"],[role="listitem"]') || (it.parentElement !== document.body && it.parentElement))?.innerText || ""), 200),
    said: cut(flat(it.closest('dialog,[role="dialog"],[role="alertdialog"]')?.innerText || ""), 300),
  };
}
