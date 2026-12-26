import { alerts } from "./alerts.js";
import { phone } from "./phone.js";
import { agentById, api, app } from "./state.js";

export const can = () => "Notification" in window && !window.mun && !phone;
export const on = () => (window.mun ? !!window.mun.far && app.settings.alerts !== false : can() && Notification.permission === "granted" && localStorage.getItem("mun-alerts") === "on");

export async function turn(want) {
  if (want && (await Notification.requestPermission()) !== "granted") throw new Error("Your browser blocks alerts from this page. Allow them in its site settings, then try again.");
  localStorage.setItem("mun-alerts", want ? "on" : "off");
}

export async function open(hash, project) {
  window.focus();
  if (project && project !== app.project && app.projects.some((p) => p.id === project)) await api("PATCH", `/api/projects/${project}`, { current: true });
  location.hash = hash;
}

// the page plays its own sound for these, and two at once is noise
function say(title, body, hash, project, rings) {
  if (!on() || (!document.hidden && document.hasFocus())) return;
  try {
    const n = new Notification(title, { body, tag: `${title} ${body}`, icon: "icon.svg", silent: !!rings || app.settings.sound === "off" });
    n.onclick = () => (n.close(), open(hash, project).catch(() => {}));
  } catch {}
}

export const notify = alerts({ say, projectOf: (id) => agentById(id)?.project });
