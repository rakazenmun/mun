export function aim(x, y, up) {
  const me = (globalThis.munSpot ??= {});
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const view = globalThis.visualViewport;
  const zoom = view?.scale || 1;
  const [left, top] = [view?.offsetLeft || 0, view?.offsetTop || 0];

  const under = (doc, px, py) => {
    let el = doc.elementFromPoint(px, py);
    while (el?.shadowRoot) {
      const deep = el.shadowRoot.elementFromPoint(px, py);
      if (!deep || deep === el) break;
      el = deep;
    }
    const inside = el && /^i?frame$/.test(el.localName) && el.contentDocument;
    if (!inside) return el;
    const f = el.getBoundingClientRect();
    return under(inside, px - f.x - el.clientLeft, py - f.y - el.clientTop) || el;
  };
  const above = (el) => el.parentElement || el.getRootNode().host || el.ownerDocument.defaultView?.frameElement;

  let el = up ? me.el : under(document, x / zoom + left, y / zoom + top);
  if (up && el) el = above(el) || el;
  if (!el?.isConnected) return null;
  const inner = el.closest("svg");
  if (inner && inner !== el) el = inner;
  if (/^(html|body)$/.test(el.localName) && !up) el = document.body;
  me.el = el;

  const kinds = { a: "link", button: "button", img: "picture", p: "text", span: "text", input: "box", textarea: "text box", select: "choice", li: "list item", ul: "list", ol: "list", nav: "menu", svg: "icon", video: "video", canvas: "canvas", table: "table", form: "form", header: "header", footer: "footer", section: "section", label: "label", body: "page", td: "cell", th: "cell", tr: "row", iframe: "frame" };
  const kind = /^h[1-6]$/.test(el.localName) ? "heading" : el.localName === "input" && /^(submit|button|reset)$/.test(el.type) ? "button" : kinds[el.localName] || el.localName;
  const own = flat([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(" "));
  const all = flat(el.innerText ?? el.textContent);
  const name = own || (all.length <= 60 && el.childElementCount < 2 && all) || flat(el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || el.getAttribute("title"));
  const tag = (e) => `${e.localName}${e.id ? `#${e.id}` : ""}${[...e.classList].slice(0, 3).map((c) => `.${c}`).join("")}`;

  const r = el.getBoundingClientRect();
  let [ox, oy] = [r.x, r.y];
  for (let w = el.ownerDocument.defaultView; w && w !== globalThis && w.frameElement; w = w.parent) {
    const f = w.frameElement.getBoundingClientRect();
    ox += f.x + w.frameElement.clientLeft;
    oy += f.y + w.frameElement.clientTop;
  }
  const rect = { x: (ox - left) * zoom, y: (oy - top) * zoom, w: r.width * zoom, h: r.height * zoom };
  const out = { rect, kind, name: cut(name, 60), tag: cut(tag(el), 80), top: !above(el) || el === document.body };
  if (up === undefined) return out;

  const way = [];
  for (let e = el; e && way.length < 6 && e.localName !== "html"; e = above(e)) way.unshift(tag(e));
  const s = getComputedStyle(el);
  const whole = el.outerHTML;
  const attrs = Object.fromEntries(["id", "class", "href", "src", "alt", "placeholder", "name", "aria-label", "title", "for", "data-testid"].filter((k) => el.getAttribute(k)).map((k) => [k, cut(el.getAttribute(k), 300)]));
  const styles = [];
  const match = (list, from) => {
    for (const rule of list) {
      if (rule.selectorText && !/^[*,:\sa-z]*$/.test(rule.selectorText) && el.matches(rule.selectorText)) styles.push([cut(rule.selectorText, 100), from]);
      if (rule.cssRules?.length) match(rule.cssRules, from);
    }
  };
  for (const sheet of [...el.ownerDocument.styleSheets].slice(0, 60)) {
    try {
      match(sheet.cssRules, sheet.ownerNode?.getAttribute?.("data-vite-dev-id") || sheet.href || "");
    } catch {}
  }
  const lead = flat([...el.querySelectorAll("*")].slice(0, 200).map((e) => flat([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(" "))).find((t) => t.length > 2));
  return { ...out, way: way.map((w) => cut(w, 80)).join(" > "), html: cut(flat(whole), 500), text: cut(all, 300), own: cut(own || lead, 200), attrs, styles: styles.slice(-4), look: { size: `${Math.round(r.width)}x${Math.round(r.height)}`, font: `${s.fontSize} ${s.fontWeight}`, color: s.color, background: s.backgroundColor } };
}

export function made(x, y, ups) {
  try {
    const view = visualViewport;
    let el = document.elementFromPoint(x / view.scale + view.offsetLeft, y / view.scale + view.offsetTop);
    while (el?.shadowRoot?.elementFromPoint(x, y)) el = el.shadowRoot.elementFromPoint(x, y);
    for (let i = 0; i < ups && el?.parentElement; i++) el = el.parentElement;
    const names = [];
    const files = [];
    const add = (list, v) => typeof v === "string" && v && !list.includes(v) && list.length < 4 && list.push(v.slice(0, 300));
    const at = (file, line) => typeof file === "string" && add(files, line ? `${file}:${Number(line)}` : file);
    for (let e = el, n = 0; e && n < 30; e = e.parentElement, n++) {
      const src = e.closest("[data-astro-source-file]");
      if (src) at(src.getAttribute("data-astro-source-file"), Number.parseInt(src.getAttribute("data-astro-source-loc")));
      const s = e.__svelte_meta?.loc;
      if (s) at(s.file, s.line);
      for (let v = e.__vueParentComponent; v && names.length < 4; v = v.parent) at(v.type?.__file), add(names, v.type?.name || v.type?.__name);
      const key = Object.keys(e).find((k) => k.startsWith("__reactFiber$"));
      for (let f = key && e[key]; f && names.length < 4; f = f.return) {
        if (f._debugSource) at(f._debugSource.fileName, f._debugSource.lineNumber);
        if (typeof f.type === "function") add(names, f.type.displayName || f.type.name);
      }
      if (names.length || files.length) break;
    }
    return { names, files };
  } catch {
    return { names: [], files: [] };
  }
}

export function feel(x, y) {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot?.elementFromPoint(x, y)) el = el.shadowRoot.elementFromPoint(x, y);
  const on = document.activeElement;
  const types = (e) => !!e && (e.isContentEditable || e.localName === "textarea" || (e.localName === "input" && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(e.type)));
  const text = el && !types(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
  const css = el ? getComputedStyle(el).cursor : "default";
  return { cursor: css === "auto" ? (types(el) || text ? "text" : "default") : /^[a-z-]+$/.test(css) ? css : "default", types: types(on) };
}

export function boxes() {
  const out = [];
  const { scale: z, offsetLeft: left, offsetTop: top } = visualViewport;
  for (const e of document.querySelectorAll("input, textarea, [contenteditable]")) {
    if (out.length > 40) break;
    if (/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(e.type) || e.disabled || e.readOnly) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height && r.bottom > 0 && r.top < innerHeight) out.push([(r.x - left) * z, (r.y - top) * z, r.width * z, r.height * z].map(Math.round));
  }
  return out;
}

export const picked = () => String(getSelection());
