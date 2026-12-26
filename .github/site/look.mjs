import * as pw from "playwright";
import fs from "node:fs";
import { serve } from "./serve.mjs";

const [, , browser, part, root] = process.argv;
const all = {
  phone: [
    ["se", 320, 568, 1], ["i8", 375, 667, 1], ["i15", 390, 844, 1], ["max", 430, 932, 1], ["safari", 393, 745, 1], ["bars", 393, 659, 1], ["pixel", 412, 780, 1], ["land", 844, 390, 1], ["landse", 667, 320, 1],
  ],
  wide: [
    ["ipad", 768, 1024, 1], ["ipadland", 1024, 768, 1], ["mid", 901, 700, 0], ["laptop", 1280, 720, 0], ["mac", 1440, 813, 0], ["fhd", 1920, 1080, 0], ["qhd", 2560, 1300, 0], ["zoom200", 640, 400, 0], ["zoom200b", 720, 406, 0], ["short", 1280, 560, 0], ["book", 1366, 641, 0],
  ],
};
const shoot = { se: 1, i8: 1, safari: 1, land: 1, laptop: 1, mac: 1, book: 1, short: 1 };
const { url } = await serve(root);
const b = await pw[browser].launch();
const say = (...a) => console.log("@@", ...a);
const pic = (f, buf) => {
  const s = buf.toString("base64");
  for (let i = 0; i < s.length; i += 30000) console.log("%%", f, s.slice(i, i + 30000));
};

async function look([name, w, h, touch]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: !!touch, ...(browser === "firefox" ? {} : { isMobile: !!touch && w < 900 }) });
  for (const page of ["", "runs.html"]) {
    const p = await ctx.newPage();
    p.on("console", (m) => ["error", "warning"].includes(m.type()) && say(name, page || "home", "console", m.type(), m.text().slice(0, 200)));
    p.on("pageerror", (e) => say(name, page || "home", "pageerror", String(e).slice(0, 200)));
    p.on("response", (r) => r.status() >= 400 && say(name, page || "home", "status", r.status(), r.url()));
    await p.goto(url + page, { waitUntil: "load" });
    await p.waitForTimeout(2200);
    const over = await p.evaluate(() => {
      const de = document.documentElement;
      const out = [];
      if (de.scrollWidth > innerWidth) out.push("doc " + de.scrollWidth + ">" + innerWidth);
      return out;
    });
    if (over.length) say(name, page || "home", "sideways", over.join(" "));
    const n = await p.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; return document.querySelectorAll("body > header, section, .rn-room").length; });
    for (let i = 0; i < n; i++) {
      const info = await p.evaluate((i) => {
        const el = document.querySelectorAll("body > header, section, .rn-room")[i];
        const st = el.querySelector(":scope > .stick");
        const pin = !!st && getComputedStyle(st).position === "sticky" && el.offsetHeight > innerHeight * 1.2;
        const top = el.getBoundingClientRect().top + scrollY;
        return { pin, top, h: el.offsetHeight, name: el.className.split(" ").slice(0, 3).join(".") || el.tagName };
      }, i);
      const spots = info.pin ? [.3, .62, .97] : [];
      if (!info.pin) for (let y = 0; y < info.h - 80; y += h - 60) spots.push(y);
      let k = 0;
      for (const s of spots.slice(0, 5)) {
        const y = info.pin ? info.top + (info.h - h) * s : info.top + s - (page || i === 0 ? 0 : 0);
        await p.evaluate((y) => scrollTo(0, y), y);
        await p.waitForTimeout(browser === "webkit" ? 750 : 650);
        if (info.pin) {
          const got = await p.evaluate((i) => { const e = document.querySelectorAll("body > header, section, .rn-room")[i]; return [+e.style.getPropertyValue("--p"), -e.getBoundingClientRect().top / (e.offsetHeight - innerHeight)]; }, i);
          if (Math.abs(got[0] - got[1]) > .02) say(name, info.name, "late", got.join(" "));
          const cut = await p.evaluate((i) => {
            const st = document.querySelectorAll("body > header, section, .rn-room")[i].querySelector(".stick");
            const box = st.getBoundingClientRect();
            const bad = [];
            const texts = [];
            for (const t of st.querySelectorAll("h1,h2,h3,p,figcaption,.dl-btn,a.pill,.window,.win,.eyebrow,.choices div,.th-chips span,.rp-step,kbd,.db-sides,.sh-view,.sh-gif img,.f-cap span,.dots,.ask,.steps li")) {
              const cs = getComputedStyle(t);
              const r = t.getBoundingClientRect();
              if (!r.width || !r.height || cs.visibility === "hidden") continue;
              let o = 1; for (let e = t; e && e !== st; e = e.parentElement) o *= +getComputedStyle(e).opacity;
              if (o < .2) continue;
              if (t.closest(".win") && !t.matches(".win")) continue;
              if (t.closest(".ui") ) continue;
              const nav = 52;
              const id = t.tagName.toLowerCase() + "." + t.className.toString().split(" ")[0];
              const miss = Math.max(nav - r.top, r.bottom - Math.min(box.bottom, innerHeight), -r.left, r.right - innerWidth);
              if (miss > 4) bad.push(`${id} ${Math.round(miss)}px (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)})`);
              if (t.matches("h1,h2,p,.window,.win,.choices div,a.pill,.db-sides,.th-chips span,kbd,.rp-step")) texts.push([id, r, t]);
            }
            const hit = [];
            for (let a = 0; a < texts.length; a++) for (let c = a + 1; c < texts.length; c++) {
              const [n1, r1, t1] = texts[a], [n2, r2, t2] = texts[c];
              if (t1.contains(t2) || t2.contains(t1)) continue;
              const x = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left);
              const y = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
              if (x > 6 && y > 6) hit.push(`${n1}~${n2} ${Math.round(x)}x${Math.round(y)}`);
            }
            return { bad: bad.slice(0, 5), hit: hit.slice(0, 4) };
          }, i);
          if (cut.bad.length) say(name, info.name, "p" + s, "cut", cut.bad.join(" | "));
          if (cut.hit.length) say(name, info.name, "p" + s, "overlap", cut.hit.join(" | "));
        }
        if (shoot[name] && (!info.pin || s > .05)) pic(`${browser}/${name}/${page ? "runs" : "home"}-${String(i).padStart(2, "0")}-${info.name}-${k}.jpg`, await p.screenshot({ type: "jpeg", quality: 38, scale: "css" }));
        k++;
      }
    }
    await p.close();
  }
  await ctx.close();
}

const todo = [...all[part]];
await Promise.all([1, 2, 3, 4, 5].map(async () => { while (todo.length) { const v = todo.shift(); try { await look(v); } catch (e) { say(v[0], "Error", String(e).slice(0, 300)); } } }));

if (part === "wide") {
  const still = await b.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const p = await still.newPage();
  await p.goto(url);
  await p.waitForTimeout(500);
  say("reduced motion", JSON.stringify(await p.evaluate(() => ({ smooth: getComputedStyle(document.documentElement).scrollBehavior, running: document.getAnimations().filter((a) => a.playState === "running").length, gif: document.querySelector(".sh-gif img").currentSrc }))));

  const keys = await b.newContext({ viewport: { width: 1280, height: 800 } });
  for (const page of ["", "runs.html"]) {
    const q = await keys.newPage();
    await q.goto(url + page);
    await q.waitForTimeout(800);
    const seen = [];
    for (let i = 0; i < 40; i++) {
      await q.keyboard.press(browser === "webkit" ? "Alt+Tab" : "Tab");
      await q.waitForTimeout(page ? 60 : 500);
      const f = await q.evaluate(() => {
        const a = document.activeElement;
        if (!a || a === document.body) return null;
        const r = a.getBoundingClientRect();
        const cs = getComputedStyle(a);
        let o = 1; for (let e = a; e; e = e.parentElement) o *= +getComputedStyle(e).opacity;
        return `${a.tagName.toLowerCase()} "${a.textContent.trim().replace(/\s+/g, " ").slice(0, 28)}" ring:${cs.outlineStyle}/${cs.outlineWidth}/${cs.outlineColor} seen:${r.bottom > 0 && r.top < innerHeight && r.width > 0} op:${o.toFixed(2)}${a.closest(".win") ? " FAKE" : ""}`;
      });
      if (!f) break;
      seen.push(f);
    }
    say("keys", page || "home", "\n   " + seen.join("\n   "));
    await q.close();
  }

  if (browser === "chromium" && part === "wide") {
    const axe = fs.readFileSync("/tmp/t/node_modules/axe-core/axe.min.js", "utf8");
    for (const [w, h] of [[1280, 800], [390, 844]]) for (const page of ["", "runs.html"]) {
      const c = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
      const q = await c.newPage();
      await q.goto(url + page);
      await q.addStyleTag({ content: ".fade{opacity:1!important}" });
      await q.evaluate(axe);
      const r = await q.evaluate(() => axe.run(document, { resultTypes: ["violations"] }));
      for (const v of r.violations) say("axe", w, page || "home", v.id, v.impact, v.nodes.length, v.nodes.slice(0, 5).map((n) => n.target.join(" ") + (n.any[0]?.data?.contrastRatio ? " " + n.any[0].data.contrastRatio : "")).join(" ; "));
      await c.close();
    }
  }
}

await b.close();
process.exit(0);
