import { app, Notification } from "electron";
import { bus, send } from "../src/bus.js";
import * as store from "../src/store.js";
import { alerts as hear } from "../web/alerts.js";

// electron lets go of one nobody holds, and pressing it then did nothing
const held = [];

export function alerts(show) {
  // the window plays its own sound for these, and two at once is noise
  const say = (title, body, hash, project, rings) => {
    if (store.settings().alerts === false || !Notification.isSupported() || show.focused()) return;
    const n = new Notification({ title, body, silent: store.settings().sound === "off" || (!!rings && show.up()) });
    n.on("click", () => {
      if (store.getProject(project)) {
        store.setSettings({ project });
        send({ op: "projects", projects: store.listProjects(), project, by: "app" });
      }
      show.open(hash);
    });
    n.show();
    if (held.push(n) > 50) held.shift();
  };
  bus.on("out", hear({ say, projectOf: (id) => store.getAgentData(id)?.project, count: (n) => app.setBadgeCount(n) }));
}
