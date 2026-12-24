import { app, Notification } from "electron";
import { bus } from "../src/bus.js";
import * as store from "../src/store.js";

const waiting = new Set();
const was = new Map();
const racing = new Set();

const asks = { web: (r) => `wants to reach ${r.target}`, command: () => "wants to run a command", net: () => "wants the internet for a command" };
const cut = (s) => (s.length > 140 ? s.slice(0, 139) + "…" : s);

export function alerts(show) {
  const say = (title, body, hash) => {
    if (store.settings().alerts === false || !Notification.isSupported() || show.focused()) return;
    const n = new Notification({ title, body });
    n.on("click", () => show.open(hash));
    n.show();
  };

  bus.on("out", (p) => {
    if (p.op === "request") {
      waiting.add(p.request.id);
      const r = p.request;
      say(`${r.agent} needs your OK`, (asks[r.kind] || (() => `wants to ${r.detail || "use"} outside its folder`))(r), r.race ? "#/race" : `#/agent/${r.agentId}`);
    }
    if (p.op === "answered") waiting.delete(p.id);
    if (p.op === "request" || p.op === "answered") app.setBadgeCount(waiting.size);
    if (p.op === "chat" && p.msg.to === "user" && p.msg.from !== "user") say(p.msg.from, cut(p.msg.text), "#/chat");
    if (p.op === "race") {
      const on = p.race.status === "open" && p.race.lanes.some((l) => ["ready", "running"].includes(l.state));
      if (racing.delete(p.race.id) && !on && p.race.status === "open") say("The race is done", "Pick the copy to keep.", "#/race");
      if (on) racing.add(p.race.id);
    }
    if (p.op === "demo" && p.demo.status === "ready") say("The demo team is ready", "Its model finished downloading.", "#/chat");
    if (p.op === "demo" && p.demo.status === "failed") say("The demo team's download stopped", cut(p.demo.error), "#/chat");
    if (p.op === "pr") say(`${p.name}'s pull request`, `${p.text}.`, `#/agent/${p.agentId}`);
    if (p.op === "budget") say("Budget", p.text, "#/projects");
    if (p.op === "agent") {
      const a = p.agent;
      const at = a.race ? "#/race" : `#/agent/${a.id}`;
      const before = was.get(a.id);
      was.set(a.id, a.status);
      if (before === a.status) return;
      if (a.status === "error") say(`${a.name} hit an error`, cut(a.last || "Open it to see what went wrong."), at);
      if (a.status === "budget") say(`${a.name} stopped`, "It reached its budget.", at);
    }
  });
}
