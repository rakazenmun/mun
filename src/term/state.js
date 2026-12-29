import { when } from "../../web/left.js";
import { span } from "./text.js";

const words = { idle: "Idle", working: "Working", waiting: "Waiting on you", paused: "Paused", error: "Error", limit: "Waiting", budget: "Over budget", testing: "Testing", checking: "Being checked" };
const rests = { new: "New", passed: "Done", said: "Answered", empty: "No changes", asked: "Asked you", check: "Check its test", undone: "Not done", stopped: "Stopped" };
const acts = { list_files: "Looking in", read_file: "Reading", search_files: "Searching for", write_file: "Writing", edit_file: "Editing", delete_file: "Deleting", run_command: "Running", fetch_url: "Opening", web_search: "Searching the web for", view_page: "Looking at", make_agent: "Making", computer: "Using the screen:" };

export const wordOf = (a) => rests[a.ended] || words[a.status] || a.status;

function doing(n) {
  if (n.kind === "tool") return n.label && n.label !== "." ? `${acts[n.name] || `Using ${n.name.replaceAll("_", " ")}:`} ${n.label}` : n.name === "list_files" ? "Looking in its folder" : `Using ${n.name.replaceAll("_", " ")}`;
  return { start: "Getting ready", line: "Waiting for its turn, another agent is using the local model", model: `Waiting for ${n.model} to answer`, answer: `${n.model} is answering`, sum: "Shortening the older part of this chat", budget: "Waiting for another answer to finish, to stay under the budget" }[n.kind] || "";
}

export function nowText(a) {
  if (a.status === "limit") return a.until ? `Goes on ${when(a.until)}` : "Waits for its limit to reset";
  if (a.status !== "working" || !a.now) return "";
  const text = doing(a.now);
  return text && `${text}, ${span(Date.now() - a.now.at)}`;
}
