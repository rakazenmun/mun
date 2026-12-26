const plain = [
  [/\bENOENT\b/, (name) => (name === "list_files" ? "no such folder" : "no such file")],
  [/^There is no .+\. (?:Did you mean|Files here:)/, () => "no such file"],
  [/\b(EACCES|EPERM)\b/, () => "no permission"],
  [/\bEISDIR\b/, () => "that's a folder"],
  [/\bENOTDIR\b/, () => "that's not a folder"],
  [/\bENOSPC\b/, () => "disk full"],
  [/^\w+ needs '?\w+'? as text|^The tool input was not valid JSON|^old is empty/, () => "the model left something out"],
  [/^There is no tool called/, () => "no such tool"],
  [/^Couldn't find old in/, () => "couldn't find the text to change"],
  [/^old appears \d+ times/, () => "that text is in there more than once"],
  [/^Stopped by the user/, () => "stopped"],
  [/^mun closed before/, () => "mun closed"],
  [/fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN/, () => "couldn't reach it"],
];

export function why(name, text) {
  const s = String(text || "");
  return plain.find(([re]) => re.test(s))?.[1](name) || "";
}

export function absent(output) {
  const [, at, bin] = /^\[(\w+)[^\]]*\]\nexit code 127\n[^]*?([\w.+-]+): (?:command )?not found/.exec(output || "") || [];
  return bin ? `no ${bin} ${at === "box" ? "in the box" : "on this computer"}` : "";
}

// the error names the first folder that's missing, so the path it asked for comes from the label
export function more(e, short) {
  const s = String(e.output || "");
  if (/^no such/.test(why(e.name, s)) && e.label) {
    const away = /^([\\/~]|\.\.|[A-Za-z]:)/.test(e.label);
    return `There's no ${away ? `${e.name === "list_files" ? "folder" : "file"} at ${short(e.label)}` : `${e.label} in this agent's own folder`}. If it's somewhere else on this computer, attach it or give its full path.`;
  }
  if (why("", s) === "the model left something out") return "The model left out part of this step, so nothing was changed.";
  return "";
}
