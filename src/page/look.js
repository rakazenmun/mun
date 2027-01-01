export function look() {
  const me = (globalThis.mun ??= { n: 0, ids: new WeakMap(), els: new Map() });
  const LINES = 4000;
  const lines = [];
  const notes = [];
  const faint = [];
  const broken = [];
  let line = "";
  let left = 20000;

  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const named = (el) => cut(`${el.localName}${el.id ? `#${el.id}` : el.classList[0] ? `.${el.classList[0]}` : ""}`, 50);
  const end = () => {
    const s = line.replace(/ +/g, " ").trim();
    line = "";
    if (s && !/^(-|#+|\|)$/.test(s) && lines.length < LINES) lines.push(s);
  };
  const say = (s) => (line += s);

  const id = (el) => {
    if (!me.ids.has(el)) {
      me.ids.set(el, ++me.n);
      me.els.set(me.n, el);
    }
    return me.ids.get(el);
  };

  // names
  const label = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((x) => x && flat(el.getRootNode().getElementById?.(x)?.textContent)).filter(Boolean).join(" ");
    return cut(flat(el.getAttribute("aria-label") || by || [...(el.labels || [])].map((l) => [...l.childNodes].filter((n) => n !== el && !n.contains(el)).map((n) => n.textContent).join(" ")).join(" ") || el.placeholder || el.title || el.name || ""));
  };
  const words = (el) => cut(flat(el.innerText) || label(el) || flat([...el.querySelectorAll("img[alt],svg title")].map((x) => x.alt || x.textContent).join(" ")) || "(no name)");

  const kinds = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", file: "file picker" };
  const roles = ["button", "link", "checkbox", "tab", "menuitem", "switch", "option", "radio", "combobox", "textbox"];

  const held = (el) => (!me.hid?.(el) ? null : (el.isContentEditable ? el.textContent : el.value) ? " (filled in, only the user can see it)" : " (only the user can fill this in)");

  const state = (el) => [
    (el.checked || el.getAttribute("aria-checked") === "true") && "on",
    (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true") && "picked",
    el.getAttribute("aria-expanded") && (el.getAttribute("aria-expanded") === "true" ? "open" : "closed"),
    (el.disabled || el.getAttribute("aria-disabled") === "true") && "disabled",
    el.willValidate && !el.validity.valid && el.value && "not valid",
  ].filter(Boolean).map((s) => `, ${s}`).join("");

  function control(el) {
    const tag = el.localName;
    if (tag === "input") {
      const kind = kinds[el.type] || (el.type === "text" ? "text box" : `${el.type} box`);
      if (kind === "button") return `button ${flat(el.value || el.alt) || label(el) || el.type}`;
      if (held(el)) return `${kind} ${label(el) || "(no name)"}${held(el)}`;
      const value = ["checkbox", "radio", "file"].includes(el.type) || !el.value ? "" : ` = "${el.type === "password" ? "•".repeat(el.value.length) : cut(flat(el.value))}"`;
      return `${kind} ${label(el) || "(no name)"}${value}`;
    }
    if ((tag === "textarea" || el.isContentEditable) && held(el)) return `text box ${label(el) || "(no name)"}${held(el)}`;
    if (tag === "textarea") return `text box ${label(el) || "(no name)"}${el.value ? ` = "${cut(flat(el.value), 200)}"` : ""}`;
    if (tag === "select") return `choice ${label(el) || "(no name)"} = "${flat(el.selectedOptions[0]?.label)}" of ${cut([...el.options].map((o) => flat(o.label)).join(" / "), 160)}`;
    if (tag === "summary") return `button ${words(el)}, ${el.parentElement.open ? "open" : "closed"}`;
    if (tag === "a") return `link ${words(el)}`;
    if (tag === "button") return `button ${words(el)}`;
    if (el.isContentEditable) return `text box ${label(el) || "(no name)"}${flat(el.innerText) ? ` = "${cut(flat(el.innerText), 200)}"` : ""}`;
    return `${el.getAttribute("role") || "button"} ${words(el)}`;
  }

  const real = (el) => Element.prototype.matches.call(el, 'a[href],button,input:not([type="hidden"]),select,textarea,summary') || roles.includes(el.getAttribute("role")) || el.hasAttribute("onclick") || (el.isContentEditable && !el.parentElement?.isContentEditable);

  // colors
  const rgb = (s) => {
    const [r, g, b, a = 1] = (s.match(/^rgba?\((.*)\)$/)?.[1] || "").split(/[ ,/]+/).map(Number);
    return Number.isFinite(b) ? { c: [r, g, b], a } : null;
  };
  const light = ({ c }) => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => {
    for (let x = el; x; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.backgroundImage !== "none" || s.position === "absolute" || s.position === "fixed" || s.filter !== "none") return null;
      const c = rgb(s.backgroundColor);
      if (!c || (c.a > 0 && c.a < 1)) return null;
      if (c.a === 1) return c;
    }
    return { c: [255, 255, 255], a: 1 };
  };
  const unseen = (el, text) => {
    if (faint.length > 4 || text.length < 2) return;
    const s = getComputedStyle(el);
    const c = rgb(s.color);
    if (!c || s.textShadow !== "none" || s.webkitTextFillColor !== s.color || s.webkitBackgroundClip === "text") return;
    const b = behind(el);
    if (!b) return;
    const [x, y] = [light(c) * c.a + light(b) * (1 - c.a), light(b)].sort((p, q) => q - p);
    if ((x + 0.05) / (y + 0.05) < 1.2) faint.push(`"${cut(text, 40)}" in ${named(el)}`);
  };

  // walk
  const block = /^(block|flex|grid|table|list-item|flow-root|table-row|table-caption)$/;

  function kids(el) {
    if (el.localName === "slot" && el.assignedNodes().length) return el.assignedNodes();
    return (el.shadowRoot || el).childNodes;
  }

  function walk(node, hush) {
    if (left-- < 0 || lines.length >= LINES) return;
    if (node.nodeType === 3) {
      const host = node.parentElement || node.getRootNode().host;
      if (hush || !node.nodeValue.trim()) return !hush && line && say(" ");
      if (/^pre/.test(getComputedStyle(host).whiteSpace) && node.nodeValue.includes("\n")) for (const l of node.nodeValue.split("\n")) (say(l), end());
      else say(node.nodeValue.replace(/\s+/g, " "));
      return unseen(host, flat(node.nodeValue));
    }
    if (node.nodeType !== 1 || /^(script|style|noscript|template|head|option|datalist)$/.test(node.localName)) return;
    const el = node;
    const s = getComputedStyle(el);
    if (Number(s.opacity) === 0 || (s.display !== "contents" && !el.checkVisibility())) return;
    const none = s.visibility !== "visible" || (s.display !== "contents" && el.getClientRects().length === 0);
    const wide = block.test(s.display);
    const hand = !none && s.cursor === "pointer" && getComputedStyle(el.parentElement || el).cursor !== "pointer" && !el.closest("label");
    const box = el.localName === "label" && /^(checkbox|radio)$/.test(el.control?.type) && !none && el.control;
    if (box && (!box.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || box.offsetWidth < 2 || getComputedStyle(box).clipPath !== "none")) return say(` [${id(el)}] ${control(box)}${state(box)} `);
    if (el.localName === "canvas" && !none) {
      const r = el.getBoundingClientRect();
      return say(` [${id(el)}] canvas ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.x)},${Math.round(r.y)} `);
    }
    if (!none && (real(el) || hand)) {
      if (wide && el.localName !== "input") end();
      const inner = !real(el) && (el.querySelector("a[href],button,input,select,textarea") || flat(el.innerText).length > 120);
      say(` [${id(el)}] ${inner ? "" : `${control(el)}${state(el)} `}`);
      if (inner) for (const k of kids(el)) walk(k, hush);
      if (wide) end();
      return;
    }
    if (el.localName === "br") return end();
    if (el.localName === "img") {
      if (el.complete && !el.naturalWidth && el.getAttribute("src")) broken.push(el.src);
      return !none && el.alt && say(` (picture: ${cut(flat(el.alt))}) `);
    }
    if (["video", "audio"].includes(el.localName)) {
      const r = el.getBoundingClientRect();
      return !none && say(` (${el.localName} ${Math.round(r.width)}x${Math.round(r.height)}) `);
    }
    if (el.localName === "svg") return;
    if (["iframe", "frame"].includes(el.localName)) {
      end();
      const inside = !none && el.contentDocument?.body;
      if (inside) walk(inside);
      else if (!none) say(`(a frame from ${cut(el.src, 100)})`);
      return end();
    }
    const cell = /^(td|th)$/.test(el.localName);
    if (wide) end();
    const h = /^h([1-6])$/.exec(el.localName);
    if (h) say(`${"#".repeat(h[1])} `);
    if (s.display === "list-item") say("- ");
    if (cell && line.trim()) say(" | ");
    const quiet = hush || none || (el.localName === "label" && !!el.control && el.control.getClientRects().length > 0 && getComputedStyle(el.control).opacity !== "0");
    for (const k of kids(el)) walk(k, quiet);
    if (!cell && !wide) return;
    if (wide) end();
  }

  if (document.body) walk(document.body);
  end();

  // looks
  const top = document.scrollingElement || document.documentElement;
  if (!top) return { title: "", lines, notes, broken };
  const over = top.scrollWidth - innerWidth;
  if (over > 1 && !/hidden|clip/.test(getComputedStyle(document.documentElement).overflowX + (document.body ? getComputedStyle(document.body).overflowX : ""))) {
    let worst;
    for (const el of [...document.body.querySelectorAll("*")].slice(0, 5000)) {
      const right = el.getBoundingClientRect().right + scrollX;
      if (right > innerWidth + 1 && right > (worst?.right || 0) + 1) worst = { el, right };
    }
    notes.push(`The page is ${Math.round(over)} pixels wider than the window${worst ? `, because of ${named(worst.el)}` : ""}.`);
  }
  if (faint.length) notes.push(`Text nobody can see, its color is the same as what's behind it: ${faint.join(", ")}`);
  const covers = {};
  let covered = 0;
  for (const [n, el] of me.els) {
    if (!el.isConnected) {
      me.els.delete(n);
      continue;
    }
    if (covered > 9 || el.ownerDocument !== document) continue;
    const r = el.getBoundingClientRect();
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    if (!r.width || !r.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = el.getRootNode().elementFromPoint(x, y);
    if (!hit || el.contains(hit) || hit.contains(el) || [...(el.labels || [])].some((l) => l.contains(hit)) || getComputedStyle(el).pointerEvents === "none") continue;
    covered++;
    (covers[named(hit)] ??= []).push(`[${n}]`);
  }
  for (const [name, list] of Object.entries(covers)) notes.push(`${name} is on top of ${list.join(", ")}, so ${list.length > 1 ? "they" : "it"} can't be clicked.`);
  return { title: flat(document.title), lines, notes, broken };
}

export function find(want) {
  const me = globalThis.mun;
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const seen = (el) => el.isConnected && el.getClientRects().length > 0;
  let el;
  if (/^\d+$/.test(want)) {
    el = me.els.get(Number(want));
    if (!el || !el.isConnected) return { no: `There's no [${want}] on the page now.` };
  } else {
    const w = flat(want);
    if (!w) return { no: "Say which one, by its number or its name." };
    const all = [...me.els].filter(([, e]) => seen(e)).map(([n, e]) => [n, e, [e.innerText, me.hid?.(e) ? "" : e.value, e.placeholder, e.title, e.name, e.id, e.getAttribute("aria-label"), ...[...(e.labels || [])].map((l) => l.innerText)].map(flat)]);
    const hits = [all.filter(([, , t]) => t.includes(w)), all.filter(([, , t]) => t.some((x) => x.includes(w)))].find((l) => l.length) || [];
    if (hits.length > 1) return { no: `"${want}" fits ${hits.slice(0, 6).map(([n]) => `[${n}]`).join(", ")}. Give the number.` };
    el = hits[0]?.[1];
    if (!el) {
      const words = [...document.querySelectorAll("body *")].filter((e) => !e.children.length && flat(e.textContent) === w && seen(e));
      el = words[0];
    }
    if (!el) return { no: `Nothing on the page is called "${want}".` };
  }
  if (!seen(el)) return { no: `[${want}] is on the page but hidden now.` };
  const view = el.ownerDocument.defaultView;
  const spot = () => [...el.getClientRects()].find((r) => r.width && r.height) || el.getBoundingClientRect();
  let r = spot();
  if (view !== globalThis || r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    r = spot();
  }
  let x = (Math.max(0, r.left) + Math.min(view.innerWidth, r.right)) / 2;
  let y = (Math.max(0, r.top) + Math.min(view.innerHeight, r.bottom)) / 2;
  const hit = el.getRootNode().elementFromPoint(x, y);
  for (let w = view; w !== globalThis && w.frameElement; w = w.parent) {
    const f = w.frameElement.getBoundingClientRect();
    x += f.x + w.frameElement.clientLeft;
    y += f.y + w.frameElement.clientTop;
  }
  const over = hit && !el.contains(hit) && !hit.contains(el) && ![...(el.labels || [])].some((l) => l.contains(hit));
  me.at = el;
  return { x, y, tag: el.localName, type: el.type || "", off: !!el.disabled, over: over ? `${hit.localName}${hit.id ? `#${hit.id}` : hit.classList[0] ? `.${hit.classList[0]}` : ""}` : "" };
}

export function put(value) {
  const el = globalThis.mun.at;
  if (el.localName === "select") {
    const w = value.trim().toLowerCase();
    const o = [...el.options].find((o) => [o.label, o.value].some((x) => x.trim().toLowerCase() === w)) || [...el.options].find((o) => o.label.toLowerCase().includes(w));
    if (!o) return `There's no "${value}" to pick. It has ${[...el.options].map((o) => o.label.trim()).slice(0, 30).join(" / ")}.`;
    el.value = o.value;
    o.selected = true;
  } else {
    el.value = value;
    if (value && !el.value) return `A ${el.type} box can't hold "${value}".`;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return "";
}

export function boxes() {
  const me = globalThis.mun;
  // the text of a label around a list has everything you can pick in it
  const text = (l, e) => [...l.childNodes].filter((n) => n !== e && !n.contains(e)).map((n) => n.textContent).join(" ").replace(/\s+/g, " ");
  const names = [...me.els].filter(([, e]) => e.isConnected && (/^(input|textarea|select)$/.test(e.localName) || e.isContentEditable)).flatMap(([n, e]) => [e.getAttribute("aria-label"), e.placeholder, e.name, e.id, ...[...(e.labels || [])].map((l) => text(l, e))].filter(Boolean).map((s) => [s.trim().toLowerCase(), n]));
  const at = document.activeElement;
  return { names, on: !!at && at !== document.body };
}

export function clear() {
  const el = globalThis.mun.at;
  el.focus();
  if (el.select) el.select();
  else getSelection().selectAllChildren(el);
}
