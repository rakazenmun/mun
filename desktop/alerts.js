import { app, Notification } from "electron";
import { bus, send } from "../src/bus.js";
import * as store from "../src/store.js";
import { alerts as hear } from "../web/alerts.js";

export function alerts(show) {
  const say = (title, body, hash, project) => {
    if (store.settings().alerts === false || !Notification.isSupported() || show.focused()) return;
    const n = new Notification({ title, body });
    n.on("click", () => {
      if (store.getProject(project) && project !== store.current()) {
        store.setSettings({ project });
        send({ op: "projects", projects: store.listProjects(), project, by: "app" });
      }
      show.open(hash);
    });
    n.show();
  };
  bus.on("out", hear({ say, projectOf: (id) => store.getAgentData(id)?.project, count: (n) => app.setBadgeCount(n) }));
}
