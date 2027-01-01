const { app, BrowserWindow } = require("electron");

// tabs of one browser: only the last one you opened is in sight
app.setPath("userData", process.env.TABS_DIR);
app.on("window-all-closed", () => {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (w, code, most = 3000) => Promise.race([w.webContents.executeJavaScript(code).catch((e) => e.message), wait(most).then(() => "")]);

async function shows(w, want) {
  let got = "";
  for (const end = Date.now() + 25000; Date.now() < end; await wait(200)) if ((got = String(await ask(w, 'document.querySelector("main")?.innerText || ""'))).includes(want)) return want;
  return `not ${want}: ${got.slice(0, 200)}`;
}

app.whenReady().then(async () => {
  const tabs = [];
  for (let i = 0; i < 8; i++) {
    tabs.at(-1)?.hide();
    tabs.push(new BrowserWindow({ width: 900, height: 700 }));
    tabs.at(-1).loadURL(process.env.TABS_URL).catch(() => {});
    await wait(800);
  }
  const out = [await shows(tabs[7], "No agents yet")];
  // the tabs behind it give their lines back after a few seconds
  out.push(await ask(tabs[7], `fetch("/api/projects", { method: "POST", headers: { "x-mun-token": document.querySelector('meta[name="mun-token"]').content, "content-type": "application/json" }, body: JSON.stringify({ name: "Made in tab 8" }) }).then((r) => r.status)`, 15000));
  await wait(6000);
  tabs[7].hide();
  tabs[3].show();
  void ask(tabs[3], 'location.hash = "#/projects"');
  out.push(await shows(tabs[3], "Made in tab 8"));
  console.log(`GOT ${JSON.stringify(out)}`);
  app.exit();
});
