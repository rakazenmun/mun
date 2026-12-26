import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const list = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".ips")) : [];
console.log(`${list.length} crash logs`);
for (const f of list) {
  const text = fs.readFileSync(path.join(dir, f), "utf8");
  const r = JSON.parse(text.slice(text.indexOf("\n")));
  const t = r.threads?.[r.faultingThread];
  console.log(`\n${f}\n${r.procName} ${r.pid}, started by ${r.parentProc} ${r.parentPid}, at ${r.captureTime}\n${JSON.stringify(r.exception)} ${JSON.stringify(r.termination || {})} ${JSON.stringify(r.asi || {})}\n${t?.name || t?.queue || ""}`);
  for (const x of t?.frames || []) {
    const lib = r.usedImages[x.imageIndex];
    console.log(`  ${lib?.name} ${lib?.uuid} +0x${x.imageOffset.toString(16)} ${x.symbol || ""}`);
  }
}
