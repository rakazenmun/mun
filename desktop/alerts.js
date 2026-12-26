import { app, Notification } from "electron";
import { bus, send } from "../src/bus.js";
import * as store from "../src/store.js";
import { askLine, unhide } from "../web/asks.js";

const waiting = new Set();
const was = new Map();
const racing = new Set();

const cut = (s) => (s.length > 140 ? s.slice(0, 139) + "…" : s);

export function alerts(show) {
  const say = (title, body, hash, project) => {
    if (store.settings().alerts === false || !Notification.isSupported() || show.focused()) return;
    const n = new Notification({ title, body });
    n.on("click", () => {
      if (store.getProject(project) && project !== store.current()) {
        store.setSettings({ project });
        send({ op: "projects", projects: store.listProjects(), project });
      }
      show.open(hash);
    });
    n.show();
  };

  bus.on("out", (p) => {
    if (p.op === "request") {
      waiting.add(p.request.id);
      const r = p.request;
      say(`${r.agent} needs your OK`, cut(askLine(unhide(r))), r.race ? "#/race" : `#/agent/${r.agentId}`, store.getAgentData(r.agentId)?.project);
    }
    if (p.op === "answered") waiting.delete(p.id);
    if (p.op === "request" || p.op === "answered") app.setBadgeCount(waiting.size);
    if (p.op === "chat" && p.msg.to === "user" && p.msg.from !== "user") say(p.msg.from, cut(p.msg.text), "#/chat", p.msg.project);
    if (p.op === "race") {
      const on = p.race.status === "open" && p.race.lanes.some((l) => ["ready", "running"].includes(l.state));
      if (racing.delete(p.race.id) && !on && p.race.status === "open") say("The race is done", "Pick the copy to keep.", "#/race", p.race.project);
      if (on) racing.add(p.race.id);
    }
    if (p.op === "demo" && p.demo.status === "ready") say("The demo team is ready", "Its model finished downloading.", "#/chat", p.demo.project);
    if (p.op === "demo" && p.demo.status === "failed") say("The demo team's download stopped", cut(p.demo.error), "#/chat", p.demo.project);
    if (p.op === "pr") say(`${p.name}'s ${p.what || "pull request"}`, `${p.text}.`, `#/agent/${p.agentId}`);
    if (p.op === "budget") say("Budget", p.text, "#/projects");
    if (p.op === "agent") {
      const a = p.agent;
      const at = [a.race ? "#/race" : `#/agent/${a.id}`, a.project];
      const before = was.get(a.id);
      was.set(a.id, a.status);
      if (before === a.status) return;
      if (a.status === "error") say(`${a.name} hit an error`, cut(a.last || "Open it to see what went wrong."), ...at);
      if (a.status === "budget") say(`${a.name} stopped`, "It reached its budget.", ...at);
    }
  });
}
