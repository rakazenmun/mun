import { webkit } from "playwright";
import { serve } from "./serve.mjs";

const b = await webkit.launch();
for (const [name, root] of [["before", process.argv[2]], ["after", process.argv[3]]]) for (const [w, h] of [[1440, 813], [390, 844]]) {
  const { url, stop } = await serve(root);
  const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 900, hasTouch: w < 900 });
  const p = await c.newPage();
  await p.goto(url, { waitUntil: "load" });
  await p.waitForTimeout(2500);
  const r = await p.evaluate(async () => {
    document.documentElement.style.scrollBehavior = "auto";
    const d = [], late = [];
    let last = performance.now();
    const quit = last + 25000;
    await new Promise((done) => {
      const go = (t) => { const n = performance.now(); d.push(n - last); last = n; scrollBy(0, 150); n > quit || scrollY > document.body.scrollHeight - innerHeight - 5 ? done() : requestAnimationFrame(go); };
      requestAnimationFrame(go);
    });
    const end = Math.round(scrollY / document.body.scrollHeight * 100);
    for (const s of [".hero", ".debate", ".themes", ".feat"]) {
      const e = document.querySelector(s);
      scrollTo(0, e.offsetTop + (e.offsetHeight - innerHeight) * .5);
      const t = performance.now();
      while (Math.abs(+getComputedStyle(e).getPropertyValue("--p") - .5) > .02 && performance.now() - t < 4000) await new Promise((r) => setTimeout(r, 10));
      late.push(s + " " + Math.round(performance.now() - t));
    }
    d.sort((a, b) => a - b);
    return `reached ${end}%, frames ${d.length}, typical ${d[d.length >> 1].toFixed(0)} p95 ${d[Math.floor(d.length * .95)].toFixed(0)} worst ${d.at(-1).toFixed(0)} ms; catch up ${late.join(", ")} ms`;
  });
  console.log("@@ safari", name, w, r);
  await c.close();
  stop();
}
await b.close();
process.exit(0);
