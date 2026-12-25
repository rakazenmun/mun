import { app } from "../state.js";
import { long, $ } from "../text.js";
import { main, say } from "../draw.js";
import { pickMention, showMention, hideMention, fit, attach, tray } from "../composer.js";

document.addEventListener("mousedown", (ev) => {
  const row = ev.target.closest(".mention-row");
  if (!row) return;
  ev.preventDefault();
  pickMention(Number(row.dataset.mention));
});
document.addEventListener("click", (ev) => ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("keyup", (ev) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key) && ev.target.matches?.(".composer textarea") && showMention(ev.target, true));
document.addEventListener("focusout", (ev) => ev.target.matches?.(".composer textarea") && hideMention(ev.target.form));

addEventListener("resize", () => fit());
new ResizeObserver(() => document.body.style.setProperty("--bar", `${main.offsetWidth - main.clientWidth}px`)).observe(main);

document.addEventListener("paste", (ev) => {
  if (!ev.target.matches(".composer textarea")) return;
  if (ev.clipboardData.files.length) {
    ev.preventDefault();
    return attach(ev.target.form, [...ev.clipboardData.files]);
  }
  const text = ev.clipboardData.getData("text");
  if (!long(text)) return;
  ev.preventDefault();
  app.tray.push({ kind: "paste", text });
  $(".tray", ev.target.form).innerHTML = tray();
  say("Added pasted text");
});

document.addEventListener("dragover", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.types.includes("Files")) return;
  ev.preventDefault();
  form.classList.add("drop");
});

document.addEventListener("dragleave", (ev) => {
  if (!ev.relatedTarget) $(".composer form", main)?.classList.remove("drop");
});

document.addEventListener("drop", (ev) => {
  const form = $(".composer form", main);
  if (!form || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  form.classList.remove("drop");
  attach(form, [...ev.dataTransfer.files]);
});
