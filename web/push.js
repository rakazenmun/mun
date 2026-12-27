import { app, api, agentById } from "./state.js";
import { open } from "./notify.js";
import { apple, phone } from "./phone.js";

const works = "PushManager" in window && "serviceWorker" in navigator;
const carrier = apple ? "Apple" : /Firefox/.test(navigator.userAgent) ? "Mozilla" : "Google";
const on = () => !!app.devices.find((d) => d.id === app.device)?.alerts;

export function pushHtml() {
  if (!phone || !app.pushKey) return "";
  if (!works) return apple && !navigator.standalone ? `<div class="row muted"><span>For alerts on this ${/iPhone/.test(navigator.userAgent) ? "iPhone" : "iPad"}, press New Link in <a class="link" href="#/settings/devices">Other Devices</a> and copy it. Then tap Share, Add to Home Screen, open mun from there and paste the link to sign in.</span></div>` : "";
  return `<label class="row check"><span class="grow">Tell me here when an agent needs my OK, messages me, hits an error or reaches its budget, even when mun is closed</span><input type="checkbox" data-push ${on() ? "checked" : ""}></label>
    <div class="row muted">${carrier} delivers these. It sees that an alert was sent, when, and from which internet address, but not what it says.</div>`;
}

export async function turn(want) {
  if (want && (await Notification.requestPermission()) !== "granted") throw new Error("Your browser blocks alerts from this page. Allow them in its site settings, then try again.");
  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  if (!want) {
    await api("DELETE", "/api/push");
    await old?.unsubscribe();
    return false;
  }
  const same = old && btoa(String.fromCharCode(...new Uint8Array(old.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "") === app.pushKey;
  if (old && !same) await old.unsubscribe();
  const sub = same ? old : await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: app.pushKey });
  await api("POST", "/api/push", sub.toJSON());
  return true;
}

const clear = async () => document.hidden || (await (await navigator.serviceWorker.getRegistration())?.getNotifications())?.forEach((n) => n.close());

let done = false;

// browsers give a phone a new address for its alerts now and then
export async function keepPush() {
  if (done || !works || !on()) return;
  done = true;
  await turn(Notification.permission === "granted");
  clear();
}

if (works && phone) {
  document.addEventListener("visibilitychange", () => clear().catch(() => {}));
  navigator.serviceWorker.addEventListener("message", ({ data }) => {
    const { hash } = new URL(data.open);
    open(hash, agentById(hash.split("/")[2])?.project).catch(() => {});
  });
}
