import { chromium } from "playwright";
import { serve } from "./serve.mjs";

const [, , before, after] = process.argv;
const b = await chromium.launch();
const nets = { cable: null, "4g": [1.6e6 / 8, 150], slow3g: [500e3 / 8, 400] };

async function load(root, w, h, net) {
  const { url, stop } = await serve(root);
  const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 900, hasTouch: w < 900, deviceScaleFactor: w < 900 ? 3 : 2 });
  const p = await c.newPage();
  const cdp = await c.newCDPSession(p);
  await cdp.send("Network.enable");
  let bytes = 0;
  const files = new Map();
  const names = new Map();
  cdp.on("Network.responseReceived", (e) => names.set(e.requestId, e.response.url));
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; files.set(names.get(e.requestId), e.encodedDataLength); });
  if (nets[net]) await cdp.send("Network.emulateNetworkConditions", { offline: false, downloadThroughput: nets[net][0], uploadThroughput: nets[net][0], latency: nets[net][1] });
  await p.addInitScript(() => {
    window.vit = { lcp: 0, cls: 0 };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.vit.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) { window.vit.cls += e.value; if (e.value > .01) (window.vit.who ??= []).push(e.value.toFixed(3) + " " + e.sources.slice(0, 2).map((s) => s.node?.parentElement?.className + ">" + (s.node?.className || s.node?.nodeName)).join(",")); } })).observe({ type: "layout-shift", buffered: true });
  });
  const t = Date.now();
  await p.goto(url, { waitUntil: "load" });
  const loaded = Date.now() - t;
  await p.waitForTimeout(3000);
  const v = await p.evaluate(() => ({ ...window.vit, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime }));
  const first = bytes;
  let total = 0;
  if (!nets[net]) {
    await p.evaluate(async () => { document.documentElement.style.scrollBehavior = "auto"; for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } });
    await p.waitForTimeout(1200);
    total = bytes;
    Object.assign(v, await p.evaluate(() => window.vit)); console.log("@@  shifts", (v.who || []).slice(0, 8).join(" ; "));
  }
  console.log("@@ load", net, w + "x" + h, `fcp ${Math.round(v.fcp)} lcp ${Math.round(v.lcp)} load ${loaded} ms, first ${(first / 1024).toFixed(0)} KB, whole page ${(total / 1024).toFixed(0)} KB, files ${files.size}, cls ${v.cls.toFixed(4)}`);
  if (net === "4g" ) console.log("@@   first files", [...files].map(([u, n]) => u?.split("/").pop() + ":" + Math.round(n / 1024)).join(" "));
  await c.close();
  stop();
}

async function smooth(root, w, h) {
  const { url, stop } = await serve(root);
  const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 900, hasTouch: w < 900 });
  const p = await c.newPage();
  await p.goto(url, { waitUntil: "load" });
  await p.waitForTimeout(1500);
  const cdp = await c.newCDPSession(p);
  await cdp.send("Performance.enable");
  const get = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  await p.evaluate(async () => { document.documentElement.style.scrollBehavior = "auto"; for (let y = 0; y < document.body.scrollHeight; y += innerHeight) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); });
  await p.waitForTimeout(1500);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const a = await get();
  const r = await p.evaluate(async () => {
    const d = [];
    const quit = performance.now() + 25000;
    let last = performance.now();
    const end = document.body.scrollHeight - innerHeight;
    await new Promise((done) => {
      const go = (t) => { d.push(t - last); last = t; scrollBy(0, 150); scrollY >= end - 2 || performance.now() > quit ? done() : requestAnimationFrame(go); };
      requestAnimationFrame(go);
    });
    d.shift();
    d.sort((x, y) => x - y);
    return { n: d.length, mid: d[d.length >> 1], p95: d[Math.floor(d.length * .95)], worst: d.at(-1), slow: d.filter((x) => x > 34).length };
  });
  const z = await get();
  const per = (k) => ((z[k] - a[k]) * 1000 / r.n).toFixed(2);
  console.log("@@ scroll", w + "x" + h, `frames ${r.n}, typical ${r.mid.toFixed(1)}, p95 ${r.p95.toFixed(1)}, worst ${r.worst.toFixed(0)} ms, over 34ms ${r.slow}; each frame: script ${per("ScriptDuration")} style ${per("RecalcStyleDuration")} layout ${per("LayoutDuration")} ms, style passes ${((z.RecalcStyleCount - a.RecalcStyleCount) / r.n).toFixed(1)}, layouts ${((z.LayoutCount - a.LayoutCount) / r.n).toFixed(1)}`);
  await c.close();
  stop();
}

for (const [name, root] of [["BEFORE", before], ["AFTER", after]]) {
  console.log("@@ ==", name);
  for (const net of ["cable", "4g", "slow3g"]) for (const [w, h] of [[1440, 813], [390, 844]]) await load(root, w, h, net);
  for (const [w, h] of [[1440, 813], [390, 844]]) await smooth(root, w, h);
}
await b.close();
process.exit(0);
