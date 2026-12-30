import os from "node:os";
import * as agents from "../agent/runners.js";
import { spot } from "../page/gate.js";

const ends = (list) => new RegExp(`(^|\\.)(${list.replaceAll(".", "\\.")})$`);
// a program on this computer can open one of these in a second
const tunnels = ends("trycloudflare.com|ngrok.io|ngrok.app|ngrok.dev|ngrok-free.app|ngrok-free.dev|loca.lt|localhost.run|lhr.life|lhr.rocks|serveo.net|serveousercontent.com|pinggy.io|pinggy.link|pinggy.online|tunnelmole.net|bore.pub|zrok.io|localxpose.io|loclx.io|telebit.io|devtunnels.ms|app.github.dev|gitpod.io|csb.app|webcontainer.io|webcontainer-api.io|nip.io|sslip.io|xip.io|localtest.me|lvh.me");
// anyone can put a page up here in a minute
const shared = ends("github.io|gitlab.io|vercel.app|netlify.app|pages.dev|workers.dev|herokuapp.com|web.app|firebaseapp.com|run.app|blogspot.com|onrender.com|fly.dev|railway.app|amazonaws.com|azurewebsites.net|azurestaticapps.net|cloudfront.net|surge.sh|glitch.me|replit.dev|replit.app|repl.co|lovable.app|bolt.host|v0.app|hf.space|streamlit.app|deno.dev|val.run|ts.net|duckdns.org|neocities.org|000webhostapp.com|weebly.com|wixsite.com|webflow.io|framer.app|framer.website|carrd.co|static.app|tiiny.site|codepen.io|jsfiddle.net|stackblitz.io|githubusercontent.com|r2.dev|vercel.sh");

const name = (key) => spot(`http://${key}`).name;
const own = () => Object.values(os.networkInterfaces()).flat().map((n) => n.address.toLowerCase());

export function local(at) {
  const me = os.hostname().toLowerCase();
  return at.own || own().includes(at.name) || [me, `${me}.local`, `${me.split(".")[0]}.local`].includes(at.name);
}

// you wrote the address yourself
export function named(id, key) {
  const it = new RegExp(`(^|[^\\w.@-])(www\\.)?${key.replace(/^www\./, "").replace(/[.[\]]/g, "\\$&")}(?![\\w-]|\\.\\w)`, "i");
  return !!agents.get(id)?.events.some((e) => e.type === "msg" && e.dir === "in" && e.typed && it.test(e.text));
}

// "never" when no real account can be there, "ask" when you have to name it first
export function made(key) {
  const host = name(key);
  if (tunnels.test(host)) return "never";
  return shared.test(host) || /^[\d.]+$|:/.test(host) ? "ask" : "";
}
