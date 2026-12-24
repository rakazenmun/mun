const REPO = "https://github.com/rakazenmun/mun";

function write(doing, text) {
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map((t) => t.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${doing.trim() ? `**What I was doing**\n\n${doing.trim()}\n\n` : ""}${text.trim() ? `${fence}text\n${text.trim()}\n${fence}` : ""}`.toWellFormed();
}

function link(title, body) {
  return `${REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

const size = (url) => `https://github.com/login?return_to=${encodeURIComponent(url)}`.length;

function fit(doing, text, { max, version }) {
  const [first] = doing.trim().split("\n");
  const title = (first.length > 70 ? `${first.slice(0, 69)}…` : first || `Problem in mun ${version}`).toWellFormed();
  const small = (d, t) => {
    const url = link(title, write(d, t));
    return (max > 2000 ? size(url) : url.length) <= max && url;
  };
  const whole = small(doing, text);
  if (whole) return { url: whole, cut: 0 };
  const lines = text.trim().split("\n");
  for (let n = lines.length - 1; n > 0; n--) {
    const url = small(doing, `${lines.slice(0, n).join("\n")}\n(${lines.length - n} more lines didn't fit)`);
    if (url) return { url, cut: lines.length - n };
  }
  const chars = [...doing];
  while (!small(chars.join(""), "")) chars.length = Math.floor(chars.length * 0.9);
  return { url: small(chars.join(""), ""), cut: lines.length, short: chars.length < [...doing].length };
}

function show(data) {
  const $ = (id) => document.getElementById(id);
  const draw = () => {
    const got = fit($("doing").value, $("text").value, data);
    $("open").href = got.url;
    $("cut").textContent = got.short ? "This is too long for a GitHub link, so it gets cut. Copy has all of it." : got.cut ? `The last ${got.cut === 1 ? "line doesn't" : `${got.cut} lines don't`} fit in a GitHub link and ${got.cut === 1 ? "is" : "are"} left out. Copy has all of it.` : "";
  };
  if (data.title) $("title").textContent = document.title = data.title;
  $("text").value = data.text;
  $("doing").oninput = $("text").oninput = draw;
  draw();
  $("copy").onclick = () => {
    const all = Object.assign(document.createElement("textarea"), { value: write($("doing").value, $("text").value) });
    document.body.append(all);
    all.select();
    document.execCommand("copy");
    all.remove();
    $("copy").focus();
    $("copy").textContent = "Copied";
    setTimeout(() => ($("copy").textContent = "Copy"), 1200);
  };
  const close = () => (parent === window ? window.close() : setTimeout(() => parent.postMessage("close-report", "*"), 100));
  $("close").onclick = close;
  document.onkeydown = (ev) => {
    if (ev.key === "Escape") close();
    const edge = ev.shiftKey ? $("doing") : $("open");
    if (ev.key !== "Tab" || document.activeElement !== edge) return;
    ev.preventDefault();
    $(ev.shiftKey ? "open" : "doing").focus();
  };
  window.onfocus = () => document.activeElement === document.body && $("doing").focus();
  if (parent === window) $("doing").focus();
}

const data = JSON.parse(document.getElementById("data").textContent);
if (data) show(data);
