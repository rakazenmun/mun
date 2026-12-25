import { asking, focusAsk } from "../ask.js";
import { app } from "../state.js";
import { $ } from "../text.js";
import { palKey, sheet } from "../draw.js";
import { typing, tab } from "../focus.js";
import { closeSheet } from "../sheet.js";
import { leaveFull } from "../screen.js";
import { ment, showMention, pickMention, hideMention, fit } from "../composer.js";
import { stopPlay, showStep } from "../pages/replay.js";
import { closePalette, pal, drawPalette, runPalette } from "./palette.js";

document.addEventListener("keydown", (ev) => {
  if (palKey(ev)) return;
  if (sheet.dataset.pal) {
    if (ev.key === "Escape") return closePalette();
    if (ev.key === "Tab") return ev.preventDefault();
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      pal.at += ev.key === "ArrowDown" ? 1 : -1;
      return drawPalette();
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      return runPalette(pal.at);
    }
    return;
  }
  if (ment.box === ev.target && $(".mention", ev.target.form) && !ev.isComposing) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      ment.at = (ment.at + (ev.key === "ArrowDown" ? 1 : -1) + ment.list.length) % ment.list.length;
      return showMention(ev.target, true);
    }
    if ((ev.key === "Enter" && !ev.shiftKey) || ev.key === "Tab") {
      ev.preventDefault();
      return pickMention(ment.at);
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      return hideMention(ev.target.form);
    }
  }
  if (ev.key === "Enter" && !ev.shiftKey && ev.target.matches(".composer textarea")) {
    ev.preventDefault();
    ev.target.form.requestSubmit();
  }
  if (ev.key.length === 1) typing();
  if (ev.key === "Tab" && asking()) return ev.preventDefault(), focusAsk();
  if (ev.key === "Tab" && !sheet.hidden) return tab(ev);
  if (ev.key === "Escape" && !sheet.hidden) closeSheet();
  if (ev.key === "Escape" && document.fullscreenElement && !ev.target.matches?.(".screen.held")) {
    ev.preventDefault();
    leaveFull().catch(() => {});
  }
  if (app.replay && app.view?.endsWith("/replay") && sheet.hidden && ["ArrowLeft", "ArrowRight"].includes(ev.key) && !ev.target.matches("input, select, textarea")) {
    stopPlay();
    showStep(app.replay.step + (ev.key === "ArrowRight" ? 1 : -1));
  }
});

document.addEventListener("input", (ev) => {
  if (ev.target.id === "pal-q") {
    pal.at = 0;
    return drawPalette();
  }
  if (ev.target.id === "step") {
    stopPlay();
    showStep(Number(ev.target.value));
  }
  if (ev.target.matches(".composer textarea")) {
    fit(ev.target);
    showMention(ev.target);
  }
});
