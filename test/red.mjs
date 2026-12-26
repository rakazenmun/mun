import path from "node:path";

const slim = (s) => String(s ?? "").replace(/\x1b\[[0-9;]*m/g, "");
const annotate = (s) => s.replaceAll("%", "%25").replaceAll("\r", "").replaceAll("\n", "%0A");

function why(err) {
  const e = err?.cause ?? err;
  return slim(e?.message ?? e).split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).slice(0, 6).join("\n");
}

export default async function* red(events) {
  const files = new Map();
  const slow = [];
  let ran = 0;
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const file = data.file ? path.relative(process.cwd(), data.file).replaceAll("\\", "/") : "";
    if (type === "test:fail" && data.details.error?.failureType !== "subtestsFailed") files.set(file, [...(files.get(file) || []), data]);
    if (path.resolve(data.name) === data.file) continue;
    ran++;
    slow.push([data.details.duration_ms, file, data.name]);
  }
  slow.sort((a, b) => b[0] - a[0]);
  yield `\nSlowest\n${slow.slice(0, 8).map(([ms, file, name]) => `${(ms / 1000).toFixed(1)}s  ${file}  ${name}`).join("\n")}\n`;
  if (!files.size) return yield `\nAll ${ran} passed\n`;
  yield `\nRED: ${[...files.values()].flat().length} of ${ran}, the first one in each file\n`;
  for (const [file, [first, ...rest]] of files) {
    const at = `${file}:${first.line}`;
    yield `\n${at}  ${first.name}  (${(first.details.duration_ms / 1000).toFixed(1)}s)\n${why(first.details.error).replace(/^/gm, "    ")}\n${rest.length ? `    then ${rest.length} more in this file: ${rest.slice(0, 6).map((r) => r.name).join(" | ")}\n` : ""}`;
    if (process.env.GITHUB_ACTIONS) yield `::error file=${file},line=${first.line},title=${annotate(first.name).replaceAll(",", "%2C").replaceAll(":", "%3A")}::${annotate(why(first.details.error))}\n`;
  }
}
