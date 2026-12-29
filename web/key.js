const NAME = "mun-key";
const box = () => (window.mun && !window.mun.far ? sessionStorage : localStorage);

function kept() {
  try {
    return box().getItem(NAME) || "";
  } catch {
    return "";
  }
}

function keep(key) {
  try {
    key ? box().setItem(NAME, key) : box().removeItem(NAME);
  } catch {}
  return key;
}

const tidy = (hash) => history.replaceState(null, "", location.pathname + hash);

async function trade(code) {
  if (!isSecureContext) throw new Error("This page came without https, so anyone on the way could read your code. Open mun's https address.");
  const res = await fetch("/api/devices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return keep(out.token);
}

function ask(why) {
  navigator.serviceWorker?.getRegistration().then((r) => r?.unregister()).catch(() => {});
  document.body.classList.add("out");
  document.title = "Sign in · mun";
  const main = document.getElementById("main");
  main.innerHTML = `<form class="door"><img src="icon.svg" alt=""><h1>This browser isn't signed in</h1>
    <p>Open mun with the link it printed when it started. For a new link, press New Link in Settings on the computer mun runs on, or type <span class="mono">mun link</span> there.</p>
    <label for="code">Or type the code from the link</label><input id="code" class="mono" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="abcde-12345" maxlength="300" required>
    <div class="err" role="alert"></div><button class="btn blue">Sign In</button></form>`;
  const form = main.querySelector("form");
  const err = main.querySelector(".err");
  err.textContent = why;
  err.hidden = !why;
  form.code.focus();
  return new Promise((done) => {
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const key = await trade(form.code.value.split("#in=").pop()).catch((e) => {
        err.textContent = e.message;
        err.hidden = false;
      });
      if (!key) return;
      document.body.classList.remove("out");
      main.innerHTML = "";
      done(key);
    };
  });
}

async function open() {
  const link = new URLSearchParams(location.search).get("k");
  const { hash } = location;
  if (link) {
    if (keep(link) === kept()) tidy(hash);
    return link;
  }
  const code = /^#in=(.+)$/.exec(hash)?.[1];
  if (!code) return kept() || ask("");
  tidy("");
  return trade(code).catch((err) => kept() || ask(err.message));
}

export const token = await open();
document.querySelector('meta[name="mun-token"]').content = token;

// what you typed while mun was gone has nowhere else to go until the page loads again
addEventListener("pagehide", () => {
  const text = document.querySelector(".composer textarea")?.value;
  if (text) sessionStorage.setItem("mun-draft", JSON.stringify([location.hash, text]));
});

export const reload = () => location.reload();

export function draft() {
  const [hash, text] = JSON.parse(sessionStorage.getItem("mun-draft") || "[]");
  sessionStorage.removeItem("mun-draft");
  return hash === location.hash ? text : "";
}

export function lost() {
  if (kept() === token) keep("");
  tidy(location.hash);
  reload();
}
