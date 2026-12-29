import fs from "node:fs";
import path from "node:path";

const shots = process.env.MUN_E2E_SHOTS;

// runs in the page
function faults() {
  const out = new Set();
  const doc = document.getElementById("ask")?.contentDocument || document;
  const win = doc.defaultView;
  const root = doc !== document ? doc.body : [...doc.querySelectorAll("#menu, #sheet")].find((el) => !el.hidden) || doc.body;
  const css = (el) => win.getComputedStyle(el);
  const tell = (what, el) => out.add(`${what}: ${el.localName}.${String(el.className.baseVal ?? el.className).replace(/\s+/g, ".")} "${el.textContent.trim().replace(/\s+/g, " ").slice(0, 60)}"`);
  const boxed = (s) => parseFloat(s.borderRightWidth) > 0 || s.backgroundColor !== "rgba(0, 0, 0, 0)";
  const bar = (el) => el.closest(".actions") && css(el.closest(".actions")).position === "sticky";
  const seen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const cut = (el, r) => {
    let [l, t, right, b] = [r.left, r.top, r.right, r.bottom];
    for (let p = el; p && p !== doc.documentElement; p = p.parentElement) {
      if (css(p).overflowX === "visible") continue;
      const q = p.getBoundingClientRect();
      [l, t, right, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(right, q.right), Math.min(b, q.bottom)];
    }
    return { left: l, top: t, right, bottom: b };
  };
  const face = (el) => {
    const s = css(el);
    const r = el.getBoundingClientRect();
    if (el.localName !== "button" || boxed(s)) return r;
    const [t, right, b, l] = ["Top", "Right", "Bottom", "Left"].map((k) => parseFloat(s[`padding${k}`]));
    return { left: r.left + l, top: r.top + t, right: r.right - right, bottom: r.bottom - b };
  };
  const pressed = [...root.querySelectorAll("button, a.btn, input:not([type=hidden]), select, textarea")].filter((el) => seen(el) && css(el).opacity !== "0" && !bar(el) && !el.closest(".sr, .skip, .composer, .head.sticky, .notes-bar, .asks, .money")).map((el) => [el, cut(el, face(el))]);
  const texts = [];
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const el = node.parentElement;
    if (!node.data.trim() || el.closest(".sr, script, style, option, svg, .skip, .bubble.long:not(.open), [aria-hidden=true]") || !seen(el)) continue;
    const range = doc.createRange();
    for (const { 0: word, index } of node.data.length < 400 && !el.closest("pre, code, .mono") ? node.data.matchAll(/(?<!\S)\p{L}{2,15}(?!\S)/gu) : []) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) tell(`"${word}" is broken in two`, el);
    }
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width < 1) continue;
      const v = cut(el, r);
      if (v.right - v.left > 2 && v.bottom - v.top > 2 && !bar(el) && !el.closest(".composer, .head.sticky, .notes-bar, .asks, #toast, #cut")) texts.push([v, el, node]);
      if (!bar(el) && !el.closest(".composer, .head.sticky, .notes-bar, .asks, #toast, #cut")) for (const [b, q] of pressed) if (Math.min(v.right, q.right) - Math.max(v.left, q.left) > 2 && Math.min(v.bottom, q.bottom) - Math.max(v.top, q.top) > 2 && !b.contains(el) && !el.contains(b)) tell(`on top of "${b.textContent.trim().slice(0, 20)}"`, el);
      if (css(el).display !== "inline" && css(el).overflowX === "visible" && r.right > el.getBoundingClientRect().right + (css(el).whiteSpace === "pre-wrap" ? parseFloat(css(el).fontSize) : 1)) tell("squeezed", el);
      for (let p = el; p && p !== doc.documentElement; p = p.parentElement) {
        const s = css(p);
        const b = p.getBoundingClientRect();
        if (/auto|scroll/.test(s.overflowX + s.overflowY)) {
          if (p.id === "main" && r.right > b.right + 1) tell("wider than the page", el);
          break;
        }
        if (s.position === "fixed" || s.position === "absolute") {
          if (r.right > win.innerWidth + 1 || r.left < -1) tell("off the window", el);
          break;
        }
        if (/hidden|clip/.test(s.overflowX)) {
          if (r.right > b.right + 1 && s.textOverflow !== "ellipsis") tell("cut on the right", el);
          if (r.bottom > b.bottom + 3 && s.webkitLineClamp === "none") tell("cut at the bottom", el);
          break;
        }
        if (s.display !== "inline" && boxed(s) && r.right > b.right + 1) tell(`sticks out of ${p.localName}.${p.className}`, el);
      }
    }
  }
  texts.sort((a, b) => a[0].top - b[0].top);
  texts.forEach(([a, el, node], i) => {
    for (let k = i + 1; k < texts.length && texts[k][0].top < a.bottom - 3; k++) {
      const [b, other, next] = texts[k];
      if (next !== node && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - b.top > 3) tell(`text on "${other.textContent.trim().slice(0, 30)}"`, el);
    }
  });
  for (const el of root.querySelectorAll("*")) if (/auto|scroll/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 1 && seen(el) && !el.matches("pre, textarea, .diff, table, .lanes, #main, .side, .diff *, .md *")) tell("scrolls sideways", el);
  const main = doc.getElementById("main");
  if (main && main.scrollWidth > main.clientWidth + 1) out.add(`the page scrolls sideways by ${main.scrollWidth - main.clientWidth}px`);
  for (const el of root.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")) {
    if (!seen(el) || el.disabled || el.closest(".sr, .skip, [inert]")) continue;
    if (/INPUT|SELECT/.test(el.tagName) && css(el).opacity === "0") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) tell("tiny", el);
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    let shown = x > 0 && y > 0 && x < win.innerWidth && y < win.innerHeight;
    for (let p = el.parentElement; shown && p; p = p.parentElement) {
      const b = p.getBoundingClientRect();
      if (/auto|scroll|hidden/.test(css(p).overflowY) && (y < b.top || y > b.bottom)) shown = false;
    }
    if (!shown) continue;
    const top = doc.elementFromPoint(x, y);
    if (top && !el.contains(top) && !top.contains(el) && !top.closest("label")?.contains(el) && !bar(top) && !top.closest(".composer, .head.sticky, .notes-bar, .asks, #toast, #cut")) tell(`under ${top.localName}.${top.className}`, el);
  }
  return [...out];
}

export function looker(it) {
  const found = [];
  const seen = new Set();
  const size = async (w, h) => {
    await (await it.app.browserWindow(it.page)).evaluate((win, [w, h]) => win.setSize(w, h), [w, h]);
    await it.page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, w);
  };

  async function snap(name) {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await it.page.screenshot({ path: path.join(shots, `${name}.png`) });
  }

  async function one(name, tag) {
    await it.page.waitForTimeout(120);
    await snap(`${name}-${tag}`);
    for (const f of await it.page.evaluate(faults)) {
      if (seen.has(`${tag} ${f}`)) continue;
      seen.add(`${tag} ${f}`);
      found.push(`${name} ${tag}: ${f}`);
    }
  }

  async function held(name) {
    const cdp = (it.cdp ||= await it.page.context().newCDPSession(it.page));
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    for (const [tag, width, height] of [["upright", 360, 740], ["sideways", 740, 360]]) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
      await it.page.waitForFunction((w) => innerWidth === w, width);
      await one(name, tag);
    }
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }

  async function look(name, { small = true } = {}) {
    await it.page.mouse.move(1, 1);
    await it.page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
    await one(name, "light");
    await it.page.emulateMedia({ colorScheme: "dark" });
    await one(name, "dark");
    await it.page.emulateMedia({ colorScheme: "light" });
    if (!small) return;
    await size(900, 600);
    await one(name, "small");
    await it.page.evaluate(() => [document, document.getElementById("ask")?.contentDocument].forEach((d) => d?.documentElement.style.setProperty("--text", "1.3")));
    await one(name, "big text");
    await it.page.evaluate(() => [document, document.getElementById("ask")?.contentDocument].forEach((d) => d?.documentElement.style.removeProperty("--text")));
    await size(1240, 820);
    await held(name);
    await size(1240, 820);
  }
  return { look, snap, found };
}
