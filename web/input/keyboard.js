import { asking, focusAsk, pressAsk } from "../ask.js";
import { app } from "../state.js";
import { $ } from "../text.js";
import { main, palKey, nextKey, sheet } from "../draw.js";
import { typing, tab } from "../focus.js";
import { closeSheet, later } from "../sheet.js";
import { leaveFull } from "../screen.js";
import { touch } from "../phone.js";
import { closeFind, finding } from "../find.js";
import { ment, showMention, pickMention, hideMention, fit } from "../composer.js";
import { untilRow } from "../pages/agent.js";
import { stopPlay, showStep, sayStep } from "../pages/replay.js";
import { backKey, keyPress, leaveKey, stopKey } from "./keys.js";
import { closePalette, pal, typePalette, movePalette, runPalette } from "./palette.js";

document.addEventListener("keydown", (ev) => {
  const was = sheet.hidden;
  if (ev.repeat && ev.key === "Enter" && ev.target.matches("button, a, summary")) return ev.preventDefault();
  if (palKey(ev) || nextKey(ev) || keyPress(ev) || backKey(ev)) return;
  // with words in the box this only brings you to the ask, so a message sent this way can't allow it
  if (asking() && (ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
    ev.preventDefault();
    if (ev.repeat) return;
    return ev.target.value?.trim() ? focusAsk(`Press it again to ${ev.shiftKey ? "always allow this" : "allow this"}.`) : pressAsk(ev.shiftKey ? "always" : "once");
  }
  if (ev.key === "Escape" && asking() && asking() !== "sure") {
    ev.preventDefault();
    return ev.repeat || ev.isComposing || later();
  }
  if (!sheet.hidden && !sheet.dataset.pal && (ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && !ev.isComposing && ev.target.closest?.("form")) {
    ev.preventDefault();
    return ev.repeat || ev.target.closest("form").requestSubmit();
  }
  if (["Enter", " "].includes(ev.key) && ev.target.matches(".file-link")) {
    ev.preventDefault();
    return ev.target.click();
  }
  if (sheet.dataset.pal) {
    if (ev.key === "Escape") return closePalette();
    if (ev.key === "Tab") return ev.preventDefault();
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      return movePalette(ev.key === "ArrowDown" ? 1 : -1);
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
    if (ev.key === "Enter" && !ev.shiftKey && ment.whole) hideMention(ev.target.form);
    else if ((ev.key === "Enter" && !ev.shiftKey) || ev.key === "Tab") {
      ev.preventDefault();
      return pickMention(ment.at);
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      return hideMention(ev.target.form);
    }
  }
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.target.matches(".composer textarea") && !touch.matches) {
    ev.preventDefault();
    ev.target.form.requestSubmit();
  }
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.target.matches('textarea[name="task"]') && !touch.matches) {
    ev.preventDefault();
    return ev.target.form.requestSubmit();
  }
  if (["PageUp", "PageDown"].includes(ev.key) && ev.target.matches(".composer textarea")) {
    ev.preventDefault();
    main.scrollBy(0, main.clientHeight * (ev.key === "PageUp" ? -0.8 : 0.8));
  }
  if (ev.key === "Escape" && sheet.hidden && ev.target.closest("#until")) {
    untilRow(false);
    $(".until-open", main).focus();
  }
  if (ev.key.length === 1) typing();
  if (ev.key === "Tab" && asking()) return ev.preventDefault(), focusAsk();
  if (ev.key === "Tab" && !sheet.hidden) return tab(ev);
  if (ev.key === "Escape" && !sheet.hidden) closeSheet();
  if (ev.key === "Escape" && document.fullscreenElement && !ev.target.matches?.(".screen.held")) {
    ev.preventDefault();
    leaveFull().catch(() => {});
  }
  if (ev.key === "Escape" && sheet.hidden && finding()) return closeFind();
  if (was && leaveKey(ev)) return;
  if (stopKey(ev)) return;
  if (app.replay && app.view?.endsWith("/replay") && sheet.hidden && ["ArrowLeft", "ArrowRight"].includes(ev.key) && !ev.target.matches("input, select, textarea")) {
    stopPlay();
    showStep(app.replay.step + (ev.key === "ArrowRight" ? 1 : -1));
    sayStep();
  }
});

document.addEventListener("mouseup", (ev) => {
  if (ev.button !== 3 || !window.mun) return;
  ev.preventDefault();
  if (sheet.hidden && !asking()) history.back();
});

document.addEventListener("input", (ev) => {
  if (ev.target.id === "pal-q") return typePalette();
  if (ev.target.id === "step") {
    stopPlay();
    showStep(Number(ev.target.value));
  }
  if (ev.target.matches(".composer textarea")) {
    fit(ev.target);
    showMention(ev.target);
  }
});
