import fs from "node:fs";
import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { fileURLToPath } from "node:url";
import { lines, tell } from "../src/log.js";
import { machine, most, recent } from "../src/machine.js";

const file = (name) => fileURLToPath(new URL(name, import.meta.url));

export function broken(err, icon) {
  const { version } = JSON.parse(fs.readFileSync(file("../package.json"), "utf8"));
  const text = `${machine(version).join("\n")}\n\nmun couldn't start\n${tell(err)}\n\n${recent(lines())}`;
  const win = new BrowserWindow({
    width: 620,
    height: 700,
    title: "mun",
    icon,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#2c2c2e" : "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://github.com/rakazenmun/mun/issues/new?")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (ev) => ev.preventDefault());
  win.webContents.once("did-finish-load", () => win.webContents.executeJavaScript(`show(${JSON.stringify({ title: "mun couldn't start", version, text, max: most })})`));
  win.on("closed", () => app.quit());
  win.loadFile(file("../web/report.html"));
}
