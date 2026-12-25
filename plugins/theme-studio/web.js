import presets from "./presets.js";

const groups = [
  ["Colors", [
    ["--bg", "Background"], ["--side", "Sidebar"], ["--panel", "Panels"], ["--card", "Cards"],
    ["--ink", "Text"], ["--ink2", "Soft text"], ["--ink3", "Faint text"], ["--line", "Lines"], ["--fill", "Fills"],
    ["--blue", "Accent"], ["--on-blue", "Text on accent"], ["--green", "Green"], ["--orange", "Orange"], ["--red", "Red"],
  ]],
  ["Chat", [
    ["--bubble", "Their bubbles"], ["--bubble-me", "Your bubbles"], ["--bubble-me-ink", "Your bubble text"], ["--code-bg", "Code blocks"],
    ["--t-key", "Code keywords"], ["--t-str", "Code strings"], ["--t-num", "Code numbers"], ["--t-com", "Code notes"], ["--t-fn", "Code functions"],
  ]],
  ["Sidebar", [["--side-on", "Selected item"], ["--side-w", "Width", 160, 360, 1, "px"]]],
  ["Text", [
    ["--font", "Font", "font"], ["--mono", "Code font", "font"],
    ["--text", "Size", 0.8, 1.4, 0.05], ["--leading", "Line height", 1.1, 2, 0.05], ["--tracking", "Letter spacing", -0.05, 0.1, 0.005, "em"],
  ]],
  ["Shape", [["--round", "Corners", 0, 3, 0.1], ["--space", "Spacing", 0.6, 1.6, 0.05], ["--border-w", "Borders", 0, 3, 0.5, "px"]]],
  ["Depth", [["--shadow", "Shadow", "text"], ["--shadow-lg", "Big shadow", "text"], ["--blur", "Glass blur", 0, 60, 1, "px"], ["--wall", "Wallpaper", "text"]]],
  ["Motion", [["--speed", "Speed", 0, 3, 0.1]]],
];

const fonts = [
  "-apple-system, BlinkMacSystemFont, \"Segoe UI\", system-ui, sans-serif",
  "ui-rounded, \"SF Pro Rounded\", Nunito, system-ui, sans-serif",
  "\"Iowan Old Style\", \"Palatino Linotype\", Georgia, serif",
  "Georgia, \"Times New Roman\", serif",
  "ui-monospace, \"SF Mono\", Menlo, Consolas, monospace",
  "\"Avenir Next\", Avenir, \"Segoe UI\", sans-serif",
  "\"Comic Sans MS\", \"Comic Neue\", cursive",
];

const sample = `<div class="card"><div class="top"><b>Builder</b><span class="dot working"></span></div><div class="meta">Writing the login page</div><div class="last">Form is done, starting on tests.</div></div>
  <div class="msg"><div class="bubble md">Can you check the tests?</div></div>
  <div class="msg mine"><div class="bubble md">Sure, running them now.</div></div>
  <div class="md"><div class="code"><pre><code><span class="t-key">const</span> <span class="t-fn">total</span> = <span class="t-num">42</span>;
<span class="t-key">return</span> <span class="t-str">"all good"</span>;
<span class="t-com">tests pass</span></code></pre></div></div>
  <div class="studio-btns"><button class="btn">Cancel</button><button class="btn blue">Save</button><button class="btn red">Delete</button></div>
  <div class="studio-dots"><span class="dot working"></span>Working<span class="dot waiting"></span>Waiting<span class="dot error"></span>Error<span class="dot paused"></span>Paused</div>`;

export default async function (mun) {
  let theme = null;
  let themes = [];
  let page = null;
  let timer;
  const pen = document.createElement("canvas").getContext("2d");

  const now = (k) => theme?.vars[k] ?? getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  const copy = (t) => (t ? JSON.parse(JSON.stringify(t)) : null);

  function hex(v) {
    pen.fillStyle = "#000000";
    pen.fillStyle = v;
    const c = pen.fillStyle;
    if (c.startsWith("#")) return c;
    return "#" + (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  }

  function apply() {
    let tag = document.getElementById("studio-theme");
    if (!theme) return tag?.remove();
    if (!tag) tag = document.head.appendChild(Object.assign(document.createElement("style"), { id: "studio-theme" }));
    const vars = Object.entries(theme.vars).map(([k, v]) => `  ${k}: ${v};`).join("\n");
    tag.textContent = `:root:root {\n${theme.scheme ? `  color-scheme: ${theme.scheme};\n` : ""}${vars}\n}\n${theme.css || ""}`;
  }

  function keep(wait = 400) {
    clearTimeout(timer);
    timer = setTimeout(() => mun.call("POST", "use", { theme }).catch((e) => mun.toast(e.message)), wait);
  }

  function use(t) {
    theme = copy(t);
    apply();
    keep(0);
    if (page?.isConnected) draw(page);
  }

  function edit(k, v) {
    theme ||= { name: "My Theme", scheme: "", vars: {}, css: "" };
    theme.vars[k] = v;
    if (k === "--blue") for (const old of ["--blue-ink", "--icon"]) delete theme.vars[old];
    apply();
    keep();
  }

  function download(t) {
    const blob = new Blob([JSON.stringify({ mun: "theme", ...t }, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${t.name.replace(/[^\w -]/g, "").trim() || "theme"}.mun-theme.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function bring(file) {
    let t;
    try {
      t = JSON.parse(await file.text());
    } catch {}
    if (!t?.vars || typeof t.vars !== "object") return mun.toast("That file isn't a mun theme.");
    const vars = Object.fromEntries(Object.entries(t.vars).filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => [k, String(v)]));
    const got = { name: String(t.name || file.name.replace(/(\.mun-theme)?\.json$/, "")), scheme: ["light", "dark"].includes(t.scheme) ? t.scheme : "", vars, css: String(t.css || "") };
    themes = (await mun.call("POST", "save", { theme: got })).themes;
    use(got);
    mun.toast(`Added ${got.name}.`);
  }

  function field([k, label, a, b, step, unit = ""]) {
    const v = now(k);
    if (typeof a === "number") {
      const n = parseFloat(v);
      return `<label class="row"><span class="grow">${label}</span><input type="range" data-var="${k}" data-unit="${unit}" min="${a}" max="${b}" step="${step}" value="${isNaN(n) ? a : n}"><span class="studio-num">${mun.esc(v)}</span></label>`;
    }
    if (a === "font") return `<label class="row"><span>${label}</span><input class="studio-text" data-var="${k}" value="${mun.esc(v)}" list="studio-fonts" spellcheck="false"></label>`;
    if (a === "text") return `<label class="row"><span>${label}</span><input class="studio-text" data-var="${k}" value="${mun.esc(v)}" spellcheck="false" placeholder="none"></label>`;
    return `<label class="row"><span class="grow">${label}</span><input type="color" data-pick="${k}" aria-label="${label} color" value="${hex(v)}"><input class="studio-val" data-var="${k}" aria-label="${label} value" value="${mun.esc(v)}" spellcheck="false"></label>`;
  }

  function swatch(p) {
    const v = p.vars;
    return `<span class="studio-swatch" style="background: ${v["--bg"]}"><i style="background: ${v["--card"]}"></i><i style="background: ${v["--blue"]}"></i><i style="background: ${v["--ink"]}"></i></span>`;
  }

  function draw(el) {
    page = el;
    const mode = theme?.scheme || "";
    el.innerHTML = `<div class="head"><div><h1>Theme Studio</h1><div class="sub">Change anything about how mun looks. Every change shows right away.</div></div>
      <div class="studio-tools"><button class="btn" data-do="import">Import</button><button class="btn" data-do="export">Export</button><button class="btn" data-do="reset">Back to mun</button><button class="btn blue" data-do="save">Save</button></div></div>
      <input type="file" accept=".json,application/json" hidden>
      <datalist id="studio-fonts">${fonts.map((f) => `<option value="${mun.esc(f)}">`).join("")}</datalist>
      <div class="studio">
        <div>
          <section class="group"><div class="group-head"><h2>Presets</h2></div><div class="studio-presets">${presets.map((p, i) => `<button class="studio-preset${theme?.name === p.name ? " on" : ""}" data-preset="${i}" aria-pressed="${theme?.name === p.name}">${swatch(p)}${mun.esc(p.name)}</button>`).join("")}</div></section>
          <section class="group"><div class="group-head"><h2>Your Themes</h2></div><div class="list">${themes.length ? themes.map((t, i) => `<div class="row"><span class="grow">${mun.esc(t.name)}${theme?.name === t.name ? ` <span class="muted">· in use</span>` : ""}</span><button class="btn small" data-use="${i}" aria-label="Use ${mun.esc(t.name)}">Use</button><button class="btn small" data-out="${i}" aria-label="Export ${mun.esc(t.name)}">Export</button><button class="btn small red" data-drop="${i}" aria-label="Delete ${mun.esc(t.name)}">Delete</button></div>`).join("") : `<div class="row muted">Save a theme and it shows up here.</div>`}</div></section>
          <section class="group"><div class="group-head"><h2>Editing</h2></div><div class="list">
            <label class="row"><span>Name</span><input class="studio-text" data-name value="${mun.esc(theme?.name || "My Theme")}"></label>
            <div class="row"><span class="grow">Fields and scrollbars</span><div class="seg" role="group" aria-label="Fields and scrollbars">${[["", "System"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button data-mode="${v}" class="${mode === v ? "on" : ""}" aria-pressed="${mode === v}">${l}</button>`).join("")}</div></div>
          </div></section>
          ${groups.map(([title, items]) => `<section class="group"><div class="group-head"><h2>${title}</h2></div><div class="list">${items.map(field).join("")}</div></section>`).join("")}
          <section class="group"><div class="group-head"><h2>Custom CSS</h2></div><textarea class="studio-css" data-css aria-label="Custom CSS" spellcheck="false" placeholder=".side { border-right: 0; }">${mun.esc(theme?.css || "")}</textarea></section>
        </div>
        <aside class="studio-preview" aria-label="Preview">${sample}</aside>
      </div>`;
  }

  function render(el) {
    draw(el);
    const file = () => el.querySelector('input[type="file"]');
    el.oninput = (ev) => {
      const t = ev.target;
      if (t.dataset.pick) {
        edit(t.dataset.pick, t.value);
        t.nextElementSibling.value = t.value;
      } else if (t.type === "range") {
        const v = t.value + t.dataset.unit;
        edit(t.dataset.var, v);
        t.nextElementSibling.textContent = v;
      } else if (t.dataset.var) {
        edit(t.dataset.var, t.value);
        if (t.previousElementSibling?.dataset.pick) t.previousElementSibling.value = hex(t.value);
      } else if ("name" in t.dataset) {
        theme ||= { name: "", scheme: "", vars: {}, css: "" };
        theme.name = t.value;
        keep();
      } else if ("css" in t.dataset) {
        theme ||= { name: "My Theme", scheme: "", vars: {}, css: "" };
        theme.css = t.value;
        apply();
        keep();
      }
    };
    el.onchange = (ev) => ev.target.type === "file" && ev.target.files[0] && bring(ev.target.files[0]).finally(() => (file().value = ""));
    el.onclick = async (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      const d = b.dataset;
      if (d.preset) use(presets[d.preset]);
      else if (d.use) use(themes[d.use]);
      else if (d.out) download(themes[d.out]);
      else if (d.drop) {
        themes = (await mun.call("POST", "remove", { name: themes[d.drop].name })).themes;
        draw(el);
      } else if ("mode" in d) {
        theme ||= { name: "My Theme", scheme: "", vars: {}, css: "" };
        theme.scheme = d.mode;
        apply();
        keep(0);
        el.querySelectorAll("[data-mode]").forEach((x) => x.setAttribute("aria-pressed", x.classList.toggle("on", x === b)));
      } else if (d.do === "import") file().click();
      else if (d.do === "export") theme ? download(theme) : mun.toast("Pick a preset or change something first.");
      else if (d.do === "reset") use(null);
      else if (d.do === "save") {
        if (!theme) return mun.toast("Pick a preset or change something first.");
        theme.name = theme.name.trim() || "My Theme";
        themes = (await mun.call("POST", "save", { theme: copy(theme) })).themes;
        keep(0);
        draw(el);
        mun.toast(`Saved ${theme.name}.`);
      }
    };
  }

  const st = await mun.call("GET", "state");
  themes = st.themes;
  theme = st.active;
  apply();

  mun.page({
    id: "studio",
    title: "Theme Studio",
    icon: `<circle cx="10" cy="10" r="7"/><circle cx="7.5" cy="8" r="1"/><circle cx="11" cy="6.5" r="1"/><circle cx="13.5" cy="9.5" r="1"/><path d="M10 17a2 2 0 0 1 0-4h1.5"/>`,
    render,
  });
  mun.on("theme", (p) => p.theme && theme && use(null));
  mun.command({ title: "Theme: mun", hint: "Theme Studio", run: () => use(null) });
  for (const p of presets) mun.command({ title: `Theme: ${p.name}`, hint: "Theme Studio", run: () => use(p) });
  mun.settings({
    title: "Theme Studio",
    render: (el) => {
      el.innerHTML = `<div class="list"><div class="row"><span class="grow">Theme</span><span class="muted">${mun.esc(theme?.name || "mun")}</span><button class="btn small">Open Theme Studio</button></div></div>`;
      el.querySelector("button").onclick = () => mun.go("p/theme-studio/studio");
    },
  });

  return () => {
    clearTimeout(timer);
    document.getElementById("studio-theme")?.remove();
  };
}
