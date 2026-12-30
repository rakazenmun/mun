import { Menu, clipboard, shell } from "electron";

const web = /^https?:\/\//;

export function rightClick(wc, url) {
  wc.on("context-menu", (ev, p) => {
    const { editFlags: can, selectionText, isEditable, linkURL, srcURL, mediaType, misspelledWord, dictionarySuggestions } = p;
    const rows = [];
    const line = () => rows.length && rows.at(-1).type !== "separator" && rows.push({ type: "separator" });
    if (misspelledWord) {
      for (const word of dictionarySuggestions.slice(0, 5)) rows.push({ label: word, click: () => wc.replaceMisspelling(word) });
      if (!dictionarySuggestions.length) rows.push({ label: "No Suggestions", enabled: false });
      rows.push({ label: "Add to Dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(misspelledWord) });
    }
    if (web.test(linkURL) && !linkURL.startsWith(url)) {
      line();
      rows.push({ label: "Open Link", click: () => shell.openExternal(linkURL) }, { label: "Copy Link", click: () => clipboard.writeText(linkURL) });
    }
    if (mediaType === "image" && p.hasImageContents) {
      line();
      rows.push({ label: "Copy Picture", click: () => wc.copyImageAt(p.x, p.y) }, { label: "Save Picture…", click: () => wc.downloadURL(srcURL.startsWith(`${url}api/`) ? `${srcURL}&save=1` : srcURL) });
    }
    if (isEditable) {
      line();
      rows.push({ role: "undo", enabled: can.canUndo }, { role: "redo", enabled: can.canRedo }, { type: "separator" }, { role: "cut", enabled: can.canCut }, { role: "copy", enabled: can.canCopy }, { role: "paste", enabled: can.canPaste }, { role: "selectAll", enabled: can.canSelectAll });
    } else if (selectionText.trim() && mediaType !== "image") {
      line();
      rows.push({ role: "copy" });
    }
    while (rows.at(-1)?.type === "separator") rows.pop();
    if (rows.length) Menu.buildFromTemplate(rows).popup({ frame: p.frame });
  });
}
