import { api } from "./state.js";

const list = Object.assign(document.createElement("datalist"), { id: "folders" });
let asked = "";

document.addEventListener("input", hint);
document.addEventListener("focusin", hint);

async function hint(ev) {
  const el = ev.target;
  if (!el.matches?.('input[name="folder"], input[name="from"]')) return;
  const at = el.value;
  if (el.name === "from" && !/^[~/\\]|^[a-z]:/i.test(at)) return el.removeAttribute("list");
  if (!list.isConnected) document.body.append(list);
  el.setAttribute("list", list.id);
  const dir = at.replace(/[^\\/]*$/, "");
  if (asked === dir && list.children.length < 40 && at !== dir) return;
  asked = dir;
  const { folders } = await api("POST", "/api/folders", { at });
  if (el.value !== at) return;
  list.replaceChildren(...folders.map((value) => Object.assign(document.createElement("option"), { value })));
}
