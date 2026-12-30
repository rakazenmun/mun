import { app, session, systemPreferences } from "electron";

const allowed = () => process.platform !== "darwin" || app.commandLine.hasSwitch("use-fake-device-for-media-stream") || systemPreferences.askForMediaAccess("microphone").catch(() => false);

// the message box takes sound, and nothing in mun uses a camera
export function letHear(win) {
  session.defaultSession.setPermissionRequestHandler(async (wc, what, done, { mediaTypes = [], isMainFrame }) => {
    if (what !== "media") return done(true);
    done(wc === win()?.webContents && isMainFrame && mediaTypes.every((t) => t === "audio") && (await allowed()));
  });
}
