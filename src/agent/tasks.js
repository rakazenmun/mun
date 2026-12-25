import * as store from "../store.js";
import { send } from "../bus.js";
import { indent } from "../output.js";
import { members, pid } from "./runners.js";
import { who, post } from "./chat.js";

export function addTask({ title, notes, to, by = "user", hop = 0, project = "main", trail }) {
  title = String(title || "").trim();
  if (!title) throw new Error("Give the task a title.");
  const target = to ? who(to, project) : "";
  if (target === null) throw new Error(`No one is called '${to}'.`);
  const task = store.addTask({ title, notes: String(notes || "").trim(), to: target === "user" ? "" : target, by, project });
  send({ op: "task", task });
  if (task.to) post({ from: by, to: task.to, text: `New task #${task.id}: ${title}${task.notes ? `\n${task.notes}` : ""}`, hop, project, task: task.id, trail });
  return task;
}

export function changeTask(id, patch, by = "user", hop = 0) {
  const old = store.listTasks().find((t) => t.id === String(id).replace(/^#/, ""));
  if (!old) throw new Error(`There is no task #${id}.`);
  const was = old.to;
  const clean = {};
  if (["todo", "doing", "done"].includes(patch.status)) clean.status = patch.status;
  if (patch.title?.trim()) clean.title = patch.title.trim();
  if (typeof patch.to === "string") {
    const target = patch.to ? who(patch.to, old.project || "main") : "";
    if (target === null) throw new Error(`No one is called '${patch.to}'.`);
    clean.to = target === "user" ? "" : target;
  }
  const task = store.updateTask(old.id, clean);
  send({ op: "task", task });
  if (task.to && task.to !== was) post({ from: by, to: task.to, text: `Task #${task.id} is yours now: ${task.title}${task.notes ? `\n${task.notes}` : ""}`, hop, project: old.project || "main", task: task.id });
  return task;
}

export function dropTask(id) {
  store.removeTask(id);
  send({ op: "task-removed", id });
}

export function board(p) {
  const open = store.listTasks().filter((t) => t.status !== "done" && store.inProject(t, p));
  return open.length ? open.map((t) => indent(`#${t.id} [${t.status}] ${t.title} (for ${t.to || "no one yet"}, from ${t.by})`)).join("\n") : "The board has no open tasks.";
}

// a done task still counts so the tool list stays the same while an agent works and the cache holds
export const hasBoard = (r) => members(pid(r)).length > 1 || store.listTasks().some((t) => store.inProject(t, pid(r)));
