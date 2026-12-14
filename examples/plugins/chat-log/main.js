import fs from "node:fs";
import path from "node:path";

export function activate(mun) {
  const where = () => mun.settings.get("folder") || path.join(mun.dataDir, "logs");
  const day = (t) => new Date(t).toISOString().slice(0, 10);

  mun.on("message", (msg) => {
    if (!mun.settings.get("agents") && msg.from !== "user" && msg.to !== "user") return;
    const dir = where();
    fs.mkdirSync(dir, { recursive: true });
    const time = new Date(msg.at || Date.now()).toLocaleTimeString();
    fs.appendFileSync(path.join(dir, `${day(msg.at || Date.now())}.md`), `**${msg.from} → ${msg.to}** · ${time}\n\n${msg.text}\n\n`);
  });

  mun.routes.add("GET", "days", () => {
    const dir = where();
    if (!fs.existsSync(dir)) return { days: [] };
    return { days: fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort().reverse() };
  });

  mun.routes.add("GET", "day", (body, query) => {
    const file = path.join(where(), `${String(query.d).replace(/[^\d-]/g, "")}.md`);
    return { text: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "" };
  });

  mun.log(`Saving chats to ${where()}`);
}
