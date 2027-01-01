import http from "node:http";
import net from "node:net";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import * as agents from "./agent.js";
import * as broker from "./broker.js";
import * as rules from "./rules.js";
import { find } from "./within.js";
import * as kinds from "./kinds.js";
import * as undo from "./undo.js";
import * as back from "./back.js";
import * as editor from "./editor.js";
import * as terminal from "./terminal.js";
import * as git from "./git.js";
import * as schedule from "./schedule.js";
import * as trigger from "./trigger.js";
import * as bridge from "./bridge.js";
import * as plugins from "./plugins.js";
import * as shelf from "./shelf.js";
import * as mcp from "./mcp.js";
import * as team from "./team.js";
import * as share from "./share.js";
import { page as reportPage } from "./report.js";
import { oops, refused, opened, door, sudden, forget, log } from "./log.js";
import * as debate from "./debate.js";
import * as race from "./race.js";
import * as fix from "./merge/fix.js";
import { clashes } from "./merge/near.js";
import * as line from "./merge/line.js";
import * as land from "./land.js";
import * as jobs from "./jobs.js";
import * as left from "./left.js";
import * as scores from "./scores.js";
import * as goal from "./goal.js";
import * as guide from "./guide.js";
import * as skills from "./skills.js";
import * as local from "./local.js";
import * as old from "./old.js";
import * as imports from "./import.js";
import { sweep as unlook } from "./old/copy.js";
import { search } from "./find.js";
import * as box from "./box.js";
import * as wall from "./wall/wall.js";
import * as demo from "./demo.js";
import * as router from "./agent/router.js";
import { editSaid } from "./agent/said.js";
import * as clis from "./clis.js";
import { names as appNames } from "./providers/apps/list.js";
import { unplug } from "./providers/apps/plug.js";
import { closeOn } from "./providers/apps/session.js";
import { shut } from "./providers/apps/codex.js";
import { words } from "./shown.js";
import * as pr from "./pr.js";
import * as hosts from "./hosts/list.js";
import * as branch from "./branch.js";
import * as paint from "./paint.js";
import * as devices from "./devices.js";
import * as prep from "./ready.js";
import * as voice from "./voice/voice.js";
import * as saves from "./saves.js";
import * as push from "./push.js";
import * as once from "./once.js";
import { busy, leave, cancel, quitting } from "./leave.js";
import * as drafts from "./drafts.js";
import * as archive from "./archive.js";
import * as catchup from "./catchup.js";
import * as comments from "./comments.js";
import * as issue from "./issue.js";
import * as follow from "./follow.js";
import * as term from "./term/serve.js";
import * as far from "./far.js";
import * as install from "./term/install.js";
import { pull, pulls } from "./pull.js";
import { bus, clean, send, tellProjects } from "./bus.js";
import { explain, disk } from "./errors.js";
import * as chatgpt from "./chatgpt.js";
import { trees, sweep, glance } from "./tools.js";
import * as files from "./give.js";
import * as pdf from "./pdf.js";
import { roots } from "./roots.js";
import { provider, providers, extraNames, chats, best } from "./providers/index.js";
import { setCap } from "./providers/ollama.js";
import * as picks from "./picks.js";
import * as advice from "./advice.js";
import * as good from "./good.js";
import { computer } from "./computer.js";
import { address } from "./providers/chat.js";
import { guard, user } from "./who.js";
import { viewer, within } from "./viewer.js";
import { hints } from "./folders.js";
import { mine } from "./page/gate.js";
import * as doc from "./page/doc.js";
import * as live from "./page/live.js";
import * as sites from "./site/show.js";
import * as shells from "./shell/keys.js";
import { csp } from "./shell/csp.js";
import { serve as serveShell } from "./shell/serve.js";
import { begin } from "./agent/begin.js";
import * as crew from "./term/crew.js";
import * as boss from "./boss/desk.js";
import { looksKey } from "../web/secret.js";
import { theirs } from "../web/asks.js";

// node gives an address 250 ms to connect, so a busy mun or a slow network lost a call that was on its way
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
let version = pkg.version;
if (fs.existsSync(path.join(root, ".git"))) {
  try {
    version += " · " + execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {}
}

const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2" };

function body(req, max = 2e6) {
  return new Promise((done, fail) => {
    let data = "";
    let size = 0;
    req.setEncoding("utf8").on("data", (c) => {
      size += c.length;
      if (size > max * 20) req.destroy();
      data = size > max ? "" : data + c;
    });
    req.on("end", () => {
      // cutting the line here made the page say it couldn't reach mun
      if (size > max) return fail(new Error("That's too long for mun to take at once. Save it as a file and attach that."));
      try {
        done(data ? JSON.parse(data) : {});
      } catch {
        fail(new Error("Bad JSON"));
      }
    });
  });
}

function raw(req, max = 5e6) {
  return new Promise((done) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > max) return req.destroy();
      parts.push(c);
    });
    req.on("end", () => done(Buffer.concat(parts)));
  });
}

function resting(id) {
  const r = agents.get(id);
  if (!r) throw new Error("No such agent.");
  if (["working", "waiting", "limit", "paused"].includes(r.status) || r.paused || goal.checking(id)) throw new Error(`Stop ${r.data.name} first. Undo only runs while it isn't working.`);
  return r;
}

function reply(res, code, text) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(text);
}

const json = (res, code, data) => reply(res, code, JSON.stringify(data));

// one thing mun couldn't look up used to cost you the whole page
function part(get, other) {
  try {
    return get();
  } catch (err) {
    log("error", `The page opened without one part. ${err.message}`);
    return other;
  }
}

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const titles = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", openrouter: "OpenRouter" };
const kindOf = (secret) => (secret.startsWith("sk-ant-") ? "anthropic" : /^(?:AIza|AQ\.)/.test(secret) ? "gemini" : secret.startsWith("sk-or-") ? "openrouter" : secret.startsWith("sk-") ? "openai" : "");
const unsure = "mun can't tell which company this key is from. Add it in API Keys and pick the company there.";

// copied from a note, a page or a .env file a key comes with a line break, curly quotes or the words before it
const tidy = (text) => String(text || "").replace(/[\r\n\u200b\ufeff]+/g, "").trim().replace(/^(?:export\s+|set\s+|\$env:)?[A-Z][A-Z0-9_]*\s*=\s*(?=["'“‘]?[\w.-]{8})/, "").replace(/^bearer\s+/i, "").replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "");
const odd = (secret) => {
  const [c] = /[^\x20-\x7e]/.exec(secret) || [];
  if (c) throw new Error(`There's a ${c} in that key, and keys don't have those. Copy the key again.`);
};

// a company that's down or a key that can't list models still gets added, only a clear no stops it
async function vet(key) {
  if (!titles[key.provider]) return;
  let timer;
  const late = new Promise((ok) => (timer = setTimeout(ok, 8000)));
  try {
    await Promise.race([provider(key).models(), late]);
  } catch (err) {
    const why = explain(err, key);
    if (why.way !== "key" || err.status === 403 || /scope|permission/i.test(why.raw)) return;
    const real = titles[kindOf(key.secret)];
    throw new Error(real && real !== titles[key.provider] ? `${why.line} It looks like one from ${real}. Pick ${real} above.` : `${why.line} Copy the whole key again, or make a new one on their site.`);
  } finally {
    clearTimeout(timer);
  }
}
const BEHIND = 2e7;

const locals = ["localhost", "127.0.0.1", "[::1]"];
const passed = ["x-forwarded-for", "x-forwarded-host", "forwarded", "via"];

export function start({ port = 4747, quiet = false, at = null } = {}) {
  const fixed = !!at;
  const token = crypto.randomBytes(24).toString("hex");
  const passOf = (id = "") => crypto.createHash("sha256").update(`files ${token} ${id}`).digest("hex");
  if (!quiet) install.fresh();
  if (!quiet) opened(`mun ${version} on ${process.platform} ${process.arch}`, !!process.versions.electron);
  store.hide("door", [token]);
  saves.boot();
  picks.boot();
  sweep();
  unlook();
  git.mend((text) => router.warn("main", text)).catch((err) => oops("Merge", err));
  prep.boot();
  agents.boot();
  archive.boot();
  agents.bootSetup();
  race.boot();
  fix.boot();
  land.boot();
  jobs.boot(store.live().map((a) => agents.get(a.id)), race.all());
  goal.boot();
  boss.boot();
  back.boot();
  box.boot();
  wall.ready();
  pr.boot();
  term.boot(quiet);
  crew.boot(quiet);
  shells.boot();
  if (!quiet) for (const x of [debate, local, demo, bridge, push, router]) x.boot();
  const ready = plugins.boot().catch(() => {});
  const open = Promise.race([ready, new Promise((r) => setTimeout(r, plugins.WAIT).unref())]);
  // asking for the graphics card can take a few seconds
  let room = store.settings().cap || 10;
  setCap(room);
  computer().then((c) => setCap((room = advice.capOf(c) / 1e9)));
  const told = (err) => send({ op: "toast", text: clean(disk(err) || `A scheduled run or trigger couldn't start. ${err.message}`) });
  let set = false;
  const due = () => {
    if (!set) return;
    try {
      schedule.tick((s) => {
        const r = agents.get(s.agentId);
        if (r) agents.timed(r, s.text);
      });
    } catch (err) {
      told(err);
    }
  };
  const fire = (t, text) => {
    const r = agents.get(t.agentId);
    if (!r) return;
    agents.post({ from: "user", to: r.data.name, text, project: r.data.project || "main" });
    t.last = Date.now();
  };
  const watch = () => trigger.tick(fire).catch(told);
  if (!quiet) {
    setInterval(due, 15000).unref();
    setTimeout(watch, 3000).unref();
    setInterval(watch, 60000).unref();
    setInterval(() => follow.tick(), 15000).unref();
  }

  const routes = [
    ["GET", /^\/api\/state$/, () => ({
      providers,
      names: { ...appNames, ...extraNames() },
      plugins: plugins.list(),
      version,
      pass: viewer().pass,
      devices: devices.view(),
      device: viewer().device,
      pushKey: viewer().far ? push.key() : "",
      at: at?.origin || "",
      hooks: at?.origin || `http://localhost:${server.address().port}`,
      host: os.hostname(),
      user: user(),
      keys: store.listKeys(),
      home: os.homedir(),
      agents: agents.all(),
      archived: archive.list(),
      boss: boss.view(),
      chat: store.chatLog(),
      waiting: router.waiting(),
      projects: store.listProjects(),
      bridge: bridge.view(),
      command: part(install.view, null),
      project: store.current(),
      requests: broker.list(),
      tasks: store.listTasks(),
      templates: store.listTemplates(),
      teams: team.builtin(),
      editors: viewer().device ? [] : part(editor.list, []),
      settings: { models: picks.list(), cap: room, ...store.settings() },
      memory: os.totalmem(),
      local: local.info(),
      pulls: pulls(),
      voice: voice.info(),
      demo: demo.info(),
      shell: { why: shells.why(viewer().device) },
      python: part(demo.python, ""),
      sudden: sudden(),
      catchup: catchup.view(),
      saves: saves.view(),
      quitting: quitting(),
      drafts: drafts.all(),
      clis: part(clis.list, {}),
      left: left.view(),
      box: box.info(),
      wall: wall.info(),
      mcp: mcp.list(),
      debates: debate.all(),
      races: race.all(),
      merges: fix.list(),
      lines: line.list(),
      goals: goal.all(),
      ...rules.view(),
    })],
    ["POST", /^\/api\/devices\/code$/, (b) => ({ ...devices.code(b, viewer().device), at: at?.origin || "" })],
    ["DELETE", /^\/api\/devices\/(\w+)$/, (b, id) => ({ more: devices.drop(id) })],
    ["GET", /^\/api\/once\/([\w-]+)$/, async (b, id) => ({ done: await once.landed(id) })],
    ["POST", /^\/api\/push$/, (b) => (push.add(viewer().device, b, viewer().origin), {})],
    ["DELETE", /^\/api\/push$/, () => (push.remove(viewer().device), {})],
    ["POST", /^\/api\/here$/, () => (push.seen(), { catchup: catchup.here() })],
    ["POST", /^\/api\/catchup\/seen$/, () => (catchup.seen(), {})],
    ["POST", /^\/api\/catchup\/close$/, () => (catchup.close(), {})],
    ["POST", /^\/api\/news$/, () => catchup.news()],
    ["POST", /^\/api\/alive$/, () => (send({ op: "alive" }), {})],
    ["POST", /^\/api\/folders$/, (b) => ({ folders: hints(b.at) })],
    ["POST", /^\/api\/oops$/, ({ name, message, stack }) => (oops("Page", { name, message, stack }), {})],
    ["DELETE", /^\/api\/oops$/, () => (forget(), {})],
    ["DELETE", /^\/api\/quit$/, () => (cancel(), {})],
    ["DELETE", /^\/api\/saves$/, () => (saves.calm(), {})],
    ["GET", /^\/api\/rules$/, () => ({ ...rules.view(), kinds: kinds.all(), guide: guide.view(), skills: skills.view(), allowed: Object.fromEntries(agents.all().map((a) => [a.id, store.rulesFor(a.id)])) })],
    ["POST", /^\/api\/rules$/, (b) => rules.add(b)],
    ["DELETE", /^\/api\/kinds\/(\w+)$/, (b, id) => (kinds.remove(id), {})],
    ["DELETE", /^\/api\/rules\/(\w+)$/, (b, id) => (rules.remove(id), {})],
    ["POST", /^\/api\/offers\/(\w+)$/, (b, id) => (rules.answer(id, b), {})],
    ["GET", /^\/api\/agents\/(\w+)\/guide$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return guide.forAgent(r.data, r.told);
    }],
    ["GET", /^\/api\/agents\/(\w+)\/skills$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return skills.forAgent(r.data, r.told);
    }],
    ["POST", /^\/api\/agents\/(\w+)\/find$/, async (b, id) => ({ files: await find(agents.get(id).data, b.q) })],
    ["GET", /^\/api\/agents\/(\w+)\/commands$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return { commands: skills.menu(r.data, r.told) };
    }],
    ["GET", /^\/api\/projects\/(\w+)\/commands$/, (b, id) => {
      const all = agents.all().filter((a) => (a.project || "main") === id).flatMap((a) => skills.menu(a, agents.get(a.id).told));
      return { commands: [...new Map(all.toReversed().map((c) => [c.name, c])).values()].reverse() };
    }],
    ["PATCH", /^\/api\/skills$/, (b) => (skills.turn(b.at, b.off === true), {})],
    ["DELETE", /^\/api\/skills$/, (b) => (skills.forget(b.at, [b.path]), {})],
    ["POST", /^\/api\/guide$/, (b) => (guide.keep([{ name: b.name, text: b.text }]), {})],
    ["PATCH", /^\/api\/guide$/, (b) => (guide.turn(b.at, b.off === true), {})],
    ["DELETE", /^\/api\/guide$/, (b) => (guide.forget(b.at, b.path), {})],
    ["POST", /^\/api\/mcp$/, async (b) => ({ servers: await mcp.add(b) })],
    ["POST", /^\/api\/mcp\/look$/, () => ({ apps: mcp.lookAround() })],
    ["POST", /^\/api\/mcp\/bring$/, (b) => ({ servers: mcp.bring(b.picks) })],
    ["DELETE", /^\/api\/mcp\/(\w+)$/, (b, id) => ({ servers: mcp.remove(id) })],
    ["PATCH", /^\/api\/mcp\/(\w+)$/, async (b, id) => ({ servers: b.all === undefined ? await mcp.change(id, b) : mcp.forAll(id, b.all) })],
    ["POST", /^\/api\/mcp\/(\w+)\/retry$/, async (b, id) => ({ servers: await mcp.retry(id) })],
    ["POST", /^\/api\/box\/cancel$/, () => (box.cancel(), box.info())],
    ["POST", /^\/api\/box\/look$/, async () => (await box.remeasure(), {})],
    ["GET", /^\/api\/box\/log$/, () => ({ log: box.history() })],
    ["POST", /^\/api\/wall$/, async () => (await wall.ready(true), wall.info())],
    ["POST", /^\/api\/box$/, () => {
      box.ready().catch(() => {});
      return box.info();
    }],
    ["GET", /^\/api\/keys\/(\w+)\/advice$/, (b, id) => {
      if (store.getKey(id)?.provider !== "ollama") throw new Error("Only Ollama has local models.");
      return advice.view(id);
    }],
    ["POST", /^\/api\/keys\/(\w+)\/pull$/, (b, id) => {
      const key = store.getKey(id);
      if (key?.provider !== "ollama") throw new Error("Only Ollama can download models.");
      const model = String(b.model || "").trim();
      if (!model) throw new Error("Give a model tag.");
      pull(id, model).catch(() => {});
      return {};
    }],
    ["POST", /^\/api\/clis$/, async () => {
      const now = await clis.check();
      left.look();
      return { clis: now };
    }],
    ["POST", /^\/api\/accounts$/, async (b) => {
      const { id } = clis.account(b);
      await clis.checkOne(id);
      return { id };
    }],
    ["POST", /^\/api\/left$/, () => (left.look(), {})],
    ["POST", /^\/api\/clis\/add$/, async (b) => {
      const name = String(b.name || "").trim();
      const line = String(b.command || "").trim();
      if (!name) throw new Error("Give the agent a name.");
      if (store.listKeys().some((k) => k.app && k.label.toLowerCase() === name.toLowerCase())) throw new Error(`There is already an agent app called ${name}.`);
      if (!line) throw new Error("Give the command that starts it.");
      const homes = String(b.homes || "").split(",").map((x) => x.trim()).filter(Boolean).map((x) => path.resolve(x.replace(/^~(?=[\\/]|$)/, os.homedir())));
      for (const x of homes) {
        if (!fs.existsSync(x)) throw new Error(`There's nothing at ${x}.`);
        if (store.within(x, os.homedir())) throw new Error("That's your whole home folder. Give only the folder the agent keeps its settings in.");
      }
      const id = store.addApp({ name, parts: words(line), paid: !!b.paid, wall: b.wall !== false, homes });
      provider(store.getKey(id));
      await clis.checkOne(id);
      return { id, clis: clis.list() };
    }],
    ["POST", /^\/api\/demo$/, () => demo.start()],
    ["POST", /^\/api\/demo\/retry$/, () => ({ demo: demo.retry() })],
    ["POST", /^\/api\/local$/, () => {
      local.ready({ install: true }).catch(() => {});
      return {};
    }],
    ["POST", /^\/api\/voice\/get$/, () => ({ voice: voice.start() })],
    ["DELETE", /^\/api\/voice\/get$/, async () => ({ voice: await voice.cancel() })],
    ["DELETE", /^\/api\/voice$/, async () => ({ voice: await voice.remove() })],
    ["POST", /^\/api\/voice$/, (b) => voice.open({ rate: Number(b.rate), names: agents.all().map((a) => a.name) }, viewer().device)],
    ["POST", /^\/api\/voice\/(\w+)\/hear$/, (b, id) => voice.hear(id, b, viewer().device)],
    ["POST", /^\/api\/voice\/(\w+)\/end$/, (b, id) => voice.end(id, viewer().device)],
    ["DELETE", /^\/api\/voice\/(\w+)$/, (b, id) => voice.drop(id, viewer().device)],
    ["GET", /^\/api\/router$/, () => ({ log: store.listRoutes() })],
    ["GET", /^\/api\/memory$/, async () => {
      const list = [];
      for (const k of store.listKeys().filter((k) => k.provider === "ollama")) list.push(...((await provider(store.getKey(k.id)).memory().catch(() => null))?.models || []));
      await box.remeasure();
      const b = box.info();
      return { mun: process.memoryUsage().rss, models: list, vm: b.vm, boxes: b.boxes, cap: (store.settings().cap || room) * 1e9 };
    }],
    ["PATCH", /^\/api\/settings$/, async (b) => {
      if (b.at !== undefined && viewer().far) throw new Error("You're using mun through this address. Change it on the computer mun runs on or over SSH.");
      if (b.farShell !== undefined) {
        if (viewer().far) throw new Error("You're using mun through its https address. Change this on the computer mun runs on or over SSH.");
        store.setSettings({ farShell: b.farShell === true });
        shells.check();
        return store.settings();
      }
      if (b.router?.keyId && !store.getKey(b.router.keyId)) throw new Error("Pick one of your keys.");
      if (b.router?.keyId && !String(b.router.model || "").trim()) throw new Error("Pick a model for the router.");
      if (Array.isArray(b.models)) return store.setSettings({ models: b.models.map((m) => ({ name: String(m.name), tag: String(m.tag).trim(), size: Number(m.size) || 0, note: String(m.note || "") })) });
      if (b.alerts !== undefined) return store.setSettings({ alerts: b.alerts === true });
      if (b.pin !== undefined) return store.setSettings({ pins: { ...store.settings().pins, [String(b.pin).slice(0, 200)]: b.on === true } });
      if (b.sound !== undefined) return store.setSettings({ sound: ["tune", "name", "off"].includes(b.sound) ? b.sound : "tune" });
      if (b.words !== undefined) return store.setSettings({ words: b.words === true });
      if (b.merge !== undefined) return store.setSettings({ merge: b.merge === "all" ? "all" : "one" });
      if (b.editor !== undefined) return store.setSettings({ editor: String(b.editor || "") });
      if (b.keys !== undefined) return store.setSettings({ keys: ["cursor", "vscode"].includes(b.keys) ? b.keys : "" });
      if (b.askReads !== undefined) return store.setSettings({ askReads: b.askReads === true });
      if (b.boxNet !== undefined) return store.setSettings({ boxNet: b.boxNet === true });
      if (b.wallFree !== undefined) return store.setSettings({ wallFree: b.wallFree === true });
      if (b.wallNet !== undefined) return wall.change({ wallNet: { any: true, true: true, off: false, false: false }[b.wallNet] ?? "ask" });
      if (b.walls !== undefined) {
        const s = await wall.change({ walls: b.walls === true });
        mcp.boot();
        return s;
      }
      if (b.boxes !== undefined) {
        const s = store.setSettings({ boxes: b.boxes === true, boxMemory: Math.min(16, Math.max(0.25, Number(b.boxMemory) || 1)) });
        if (s.boxes) box.ready().catch(() => {});
        return s;
      }
      if (b.at !== undefined) {
        if (fixed) throw new Error("mun was started with --at, so change it there.");
        const next = b.at ? far.read(b.at) : null;
        await face(next);
        return store.setSettings({ at: next?.origin || "" });
      }
      if (b.theme !== undefined) return store.setSettings({ theme: String(b.theme || "") });
      if (b.developer !== undefined) return store.setSettings({ developer: b.developer === true });
      if (b.skipSmall !== undefined) return store.setSettings({ skipSmall: b.skipSmall === true });
      if (b.cap !== undefined) {
        const cap = Number(b.cap);
        if (!(cap >= 1 && cap <= 1024)) throw new Error("Give the cap in GB, like 10.");
        setCap(cap);
        for (const k of store.listKeys().filter((k) => k.provider === "ollama")) await provider(store.getKey(k.id)).trim().catch(() => {});
        return store.setSettings({ cap });
      }
      const no = b.router?.keyId && good.why(store.getKey(b.router.keyId), String(b.router.model).trim(), "router");
      if (no) throw new Error(no);
      if (looksKey(b.router?.model)) throw new Error("That's an API key, not a model. Add it with Add API Key, then pick a model.");
      return store.setSettings({ router: b.router?.keyId ? { keyId: b.router.keyId, model: b.router.model.trim() } : null });
    }],
    ["POST", /^\/api\/tasks$/, (b) => agents.addTask({ title: b.title, notes: b.notes, to: b.to, project: store.current() })],
    ["POST", /^\/api\/projects$/, (b) => {
      const name = String(b.name || "").trim();
      if (!name) throw new Error("Give the project a name.");
      const p = store.addProject(name);
      store.openProject(p.id);
      tellProjects();
      return p;
    }],
    ["PATCH", /^\/api\/projects\/(\w+)$/, (b, id) => {
      if (!store.getProject(id)) throw new Error("That project is gone.");
      if (b.current) store.openProject(id);
      if (String(b.name || "").trim()) store.setProject(id, { name: b.name.trim() });
      if (b.cap !== undefined) {
        store.setProject(id, { cap: Number(b.cap) > 0 ? Number(b.cap) : 0, before: undefined });
        agents.unblock(id);
      }
      tellProjects();
      return {};
    }],
    ["POST", /^\/api\/projects\/(\w+)\/(stop|pause|resume)$/, (b, id, act) => (agents.every(id, act), {})],
    ["DELETE", /^\/api\/projects\/(\w+)$/, (b, id) => {
      agents.dropProject(id);
      tellProjects();
      return {};
    }],
    ["PATCH", /^\/api\/tasks\/(\w+)$/, (b, id) => agents.changeTask(id, b)],
    ["DELETE", /^\/api\/tasks\/(\w+)$/, (b, id) => (agents.dropTask(id), {})],
    ["POST", /^\/api\/keys$/, async (b) => {
      const secret = tidy(b.secret);
      odd(secret);
      b = { ...b, secret };
      if (b.guess) {
        const old = store.listKeys().find((k) => store.getKey(k.id)?.secret === secret);
        if (old) return { id: old.id };
        b = { ...b, provider: kindOf(secret) };
        if (!b.provider) throw new Error(unsure);
      }
      if (!providers.includes(b.provider) || b.provider === "test" || clis.apps[b.provider]) throw new Error("Pick a provider.");
      if (b.provider === "ollama") {
        const url = String(b.url || "").trim() || "http://localhost:11434";
        if (!/^https?:\/\/[^\s/]+/.test(url)) throw new Error("Give Ollama's address, like http://localhost:11434.");
        return { id: store.addKey({ provider: "ollama", label: b.label || "Ollama", url: url.replace(/\/+$/, "") }) };
      }
      if (b.provider === "lmstudio" || b.provider === "custom") {
        const own = b.provider === "custom";
        const url = address(b.url || (own ? "" : "http://localhost:1234"), b.secret);
        return { id: store.addKey({ provider: b.provider, label: b.label || (own ? new URL(url).hostname : "LM Studio"), secret: b.secret, url, free: own && !!b.free }) };
      }
      if (!b.secret || b.secret.trim().length < 10) throw new Error("Paste the full API key.");
      if (b.check) await vet({ provider: b.provider, secret: b.secret.trim() });
      return { id: store.addKey({ provider: b.provider, label: b.label || titles[b.provider], secret: b.secret }) };
    }],
    ["POST", /^\/api\/chatgpt$/, async (b) => {
      const url = await chatgpt.signIn(b.keyId, (err, key) => send(err ? { op: "signin", error: err.message } : { op: "signin", key: { id: key.id, label: key.label, plan: key.plan } }));
      return { url };
    }],
    ["DELETE", /^\/api\/keys\/(\w+)$/, async (b, id) => {
      const added = clis.apps[id]?.other;
      if (id === "local" || id === "test" || (clis.apps[id] && !added)) throw new Error("This one is built in.");
      if (store.live().some((a) => a.keyId === id && !a.boss)) throw new Error(added ? "Remove or move its agents first." : `Remove or move this ${clis.list()[id] ? "account" : "key"}'s agents first.`);
      if (added) {
        closeOn(id);
        store.removeApp(id);
        clis.drop(id);
        unplug(id);
        return {};
      }
      if (store.getKey(id)?.provider === "chatgpt") await chatgpt.signOut(id);
      closeOn(id);
      shut(id);
      store.removeKey(id);
      left.forget(id);
      return {};
    }],
    ["GET", /^\/api\/keys\/(\w+)\/models$/, async (b, id) => {
      const key = store.getKey(id);
      if (!key) throw new Error("No such key.");
      if (key.local && (["downloading", "checking", "unpacking", "starting"].includes(local.info().status) || (local.busy() && !local.info().installed))) return { models: [] };
      if (key.local && !local.info().installed && !(await local.ready().catch(() => null))) return { models: [] };
      const list = await provider(key).models().catch((err) => {
        if (!chats.includes(key.provider)) throw err;
        const why = explain(err, key);
        throw new Error(`${why.line} ${why.fix.replace(", then send the message again", "")}`.trim());
      });
      return { models: list.sort(), best: best(list) || (list.length === 1 ? list[0] : "") };
    }],
    ["POST", /^\/api\/try$/, async (b) => {
      const secret = tidy(b.secret);
      odd(secret);
      const kind = kindOf(secret);
      if (!b.keyId && !kind) throw new Error(unsure);
      const keyId = b.keyId || store.addKey({ provider: kind, label: titles[kind], secret });
      const key = store.getKey(keyId);
      if (!key) throw new Error("No such key.");
      const list = await provider(key).models().catch((err) => {
        if (!b.keyId) store.removeKey(keyId);
        const why = explain(err, key);
        // offline isn't the key's fault
        if (why.lost) throw new Error(`${why.line} ${why.fix.replace(/send the message again/i, (t) => (t[0] === "S" ? "Try again" : "try again"))}`.trim());
        throw new Error(`This key didn't work. ${why.line}${why.way === "key" ? " Copy the whole key again, or make a new one on their site." : ""}`);
      });
      const model = best(list) || list.sort()[0];
      if (!model) throw new Error("This key has no models mun can use.");
      const taken = new Set(store.listAgents().map((a) => a.name.toLowerCase()));
      let name = "Ada";
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Ada ${n}`;
      return agents.create({ keyId, name, model, role: "A general helper. Works in its own folder and asks before going outside it." });
    }],
    ["POST", /^\/api\/agents$/, (b) => begin(b)],
    ["POST", /^\/api\/ready$/, (b) => prep.look(b)],
    ["POST", /^\/api\/agents\/(\w+)\/setup$/, (b, id) => (agents.setUpAgain(id, b.folder, b.loose), {})],
    ["POST", /^\/api\/agents\/(\w+)\/folders$/, async (b, id) => (await prep.keep(b.ready), agents.addFolder(id, b.folder, { branch: b.branch }))],
    ["DELETE", /^\/api\/agents\/(\w+)\/folders\/([\w.-]+)$/, (b, id, name) => agents.dropFolder(id, name)],
    ["GET", /^\/api\/agents\/(\w+)\/git(?:\/([\w.-]+))?$/, async (b, id, repo) => {
      const g = await follow.info(id, repo);
      return { ...g, ...(await clashes(id, repo, g)) };
    }],
    ["POST", /^\/api\/agents\/(\w+)\/git\/merge$/, (b, id) => agents.merge(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/git\/look$/, async (b, id) => {
      const p = await agents.lookMerge(id, b.spot);
      if ((await fix.state(id, b.spot, true)).landed) throw new Error(`There's nothing left to merge. ${p.base} has all of it already.`);
      return p;
    }],
    ["POST", /^\/api\/agents\/(\w+)\/git\/words$/, (b, id) => agents.wordsFor(id, b.spot, b.for, b.skip)],
    ["POST", /^\/api\/agents\/(\w+)\/git\/unmerge$/, (b, id) => agents.unmerge(id, b.spot)],
    ["POST", /^\/api\/agents\/(\w+)\/git\/fix$/, (b, id) => fix.begin(id, b)],
    ["GET", /^\/api\/merges\/(\w+)$/, (b, id) => fix.show(id)],
    ["GET", /^\/api\/merges\/(\w+)\/events$/, (b, id) => fix.events(id)],
    ["GET", /^\/api\/merges\/(\w+)\/test$/, (b, id) => fix.output(id)],
    ["POST", /^\/api\/merges\/(\w+)\/pick$/, (b, id) => fix.pick(id, b)],
    ["POST", /^\/api\/merges\/(\w+)\/leave$/, (b, id) => fix.leave(id, b)],
    ["POST", /^\/api\/merges\/(\w+)\/test$/, (b, id) => fix.run(id, b)],
    ["POST", /^\/api\/merges\/(\w+)\/again$/, (b, id) => fix.again(id, b)],
    ["POST", /^\/api\/merges\/(\w+)\/stop$/, (b, id) => fix.stop(id)],
    ["POST", /^\/api\/merges\/(\w+)\/keep$/, (b, id) => fix.keep(id)],
    ["POST", /^\/api\/merges\/(\w+)\/drop$/, (b, id) => fix.drop(id)],
    ["GET", /^\/api\/projects\/(\w+)\/branches$/, (b, id) => line.ready(id)],
    ["POST", /^\/api\/projects\/(\w+)\/branches$/, (b, id) => line.begin({ ...b, project: id })],
    ["POST", /^\/api\/projects\/(\w+)\/branches\/more$/, (b, id) => line.more(id)],
    ["POST", /^\/api\/projects\/(\w+)\/branches\/stop$/, (b, id) => line.stop(id)],
    ["POST", /^\/api\/agents\/(\w+)\/pr$/, (b, id) => agents.lookPr(id, b.into, b.spot, b.one === undefined ? {} : { all: b.one !== true })],
    ["POST", /^\/api\/agents\/(\w+)\/switch$/, async (b, id) => {
      const key = store.getKey(b.keyId);
      if (!key) throw new Error("Pick an API key.");
      if (!agents.get(id)) throw new Error("No such agent.");
      const list = b.model ? [] : await provider(key).models().catch((err) => {
        throw new Error(explain(err, key).line);
      });
      const model = b.model || best(list) || list.sort()[0];
      if (!model) throw new Error("This key has no models mun can use.");
      agents.edit(id, { keyId: key.id, model, cheap: "", ...(key.provider === "ollama" && good.score(model) && { think: good.score(model).think }) });
      agents.retry(id);
      return {};
    }],
    ["GET", /^\/api\/agents\/(\w+)\/pr\/(\w+)\/(\d+)(?:\/(\d+))?$/, async (b, id, look, n, near) => branch.shown(id, await pr.lines(id, look, Number(n), near && Number(near)))],
    ["GET", /^\/api\/agents\/(\w+)\/(branch|last)(?:\/([\w.-]+))?$/, (b, id, kind, repo) => branch.look(id, repo, kind)],
    ["GET", /^\/api\/agents\/(\w+)\/branch\/(\w+)\/(\d+)(?:\/(\d+))?$/, (b, id, look, n, near) => branch.lines(id, look, Number(n), near && Number(near))],
    ["POST", /^\/api\/agents\/(\w+)\/branch\/(\w+)\/(\d+)\/viewed$/, (b, id, look, n) => branch.view(id, look, Number(n), b)],
    ["POST", /^\/api\/agents\/(\w+)\/branch\/(\w+)\/(\d+)\/undo$/, async (b, id, look, n) => {
      await undo.late(resting(id).data);
      return branch.cut(id, look, Number(n), b.part);
    }],
    ["GET", /^\/api\/paint\/(\w+)\/(\d+)\/(\d+)$/, (b, id, from, to) => paint.rows(id, Number(from), Number(to))],
    ["POST", /^\/api\/shell$/, () => shells.make()],
    ["GET", /^\/api\/agents\/(\w+)\/page$/, (b, id) => live.look(id)],
    ["POST", /^\/api\/agents\/(\w+)\/page$/, (b, id) => live.go(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/doc$/, (b, id) => doc.open(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/doc\/note$/, (b, id) => doc.note(id, b)],
    ["GET", /^\/api\/uploads\/(\w+)\/doc$/, (b, id) => doc.sent(id)],
    ["DELETE", /^\/api\/agents\/(\w+)\/page$/, (b, id) => (live.shut(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/page\/input$/, (b, id) => live.input(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/page\/point$/, (b, id) => live.point(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/page\/copy$/, (b, id) => live.copied(id)],
    ["POST", /^\/api\/agents\/(\w+)\/page\/note$/, (b, id) => live.note(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/page\/allow$/, (b, id) => live.letIn(id, b)],
    ["GET", /^\/api\/agents\/(\w+)\/site$/, (b, id) => sites.look(id)],
    ["DELETE", /^\/api\/agents\/(\w+)\/site$/, (b, id) => sites.forget(id)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/input$/, (b, id) => sites.input(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/control$/, (b, id) => sites.control(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/size$/, (b, id) => sites.size(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/go$/, (b, id) => sites.go(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/reload$/, (b, id) => sites.reload(id)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/copy$/, (b, id) => sites.copied(id)],
    ["POST", /^\/api\/agents\/(\w+)\/site\/reply$/, (b, id) => sites.reply(id, b)],
    ["GET", /^\/api\/agents\/(\w+)\/comments$/, (b, id) => ({ comments: comments.view(id) })],
    ["POST", /^\/api\/agents\/(\w+)\/comments$/, (b, id) => comments.add(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/comments\/send$/, (b, id) => comments.send(id)],
    ["PATCH", /^\/api\/agents\/(\w+)\/comments\/(\w+)$/, (b, id, c) => comments.edit(id, c, b)],
    ["DELETE", /^\/api\/agents\/(\w+)\/comments\/(\w+)$/, (b, id, c) => comments.remove(id, c)],
    ["GET", /^\/api\/agents\/(\w+)\/pr\/(\w+)\/files$/, (b, id, look) => pr.files(id, look)],
    ["GET", /^\/api\/agents\/(\w+)\/pr\/(\w+)\/(past|older)\/(\d+)$/, (b, id, look, kind, n) => pr.older(id, look, kind, Number(n))],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/send$/, (b, id) => follow.send(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/check$/, (b, id) => follow.check(id, b.all === true, b.spot)],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/read$/, (b, id) => follow.read(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/fix$/, (b, id) => follow.fix(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/coming$/, (b, id) => agents.comingPr(id, b.spot)],
    ["POST", /^\/api\/agents\/(\w+)\/pr\/take$/, (b, id) => agents.takePr(id, b).catch((err) => {
      if (!err.clash) throw err;
      return fix.begin(id, { spot: b.spot, how: "get" });
    })],
    ["POST", /^\/api\/term\/command$/, async () => ({ command: await install.add() })],
    ["DELETE", /^\/api\/term\/command$/, async () => ({ command: await install.remove() })],
    ["GET", /^\/api\/term\/models$/, () => term.models()],
    ["POST", /^\/api\/term\/undo$/, (b) => term.undoLast(b.folder)],
    ["POST", /^\/api\/term\/(\w+)\/stop$/, (b, id) => term.stop(id)],
    ["GET", /^\/api\/term\/agents$/, () => crew.list()],
    ["POST", /^\/api\/term\/start$/, (b) => crew.start(b)],
    ["POST", /^\/api\/term\/say$/, (b) => crew.say(b)],
    ["POST", /^\/api\/term\/diff$/, (b) => crew.changes(b)],
    ["POST", /^\/api\/term\/back$/, (b) => crew.back(b)],
    ["POST", /^\/api\/term\/look$/, (b) => crew.look(b)],
    ["POST", /^\/api\/term\/halt$/, (b) => crew.halt(b)],
    ["POST", /^\/api\/issues$/, (b) => issue.look(b.link)],
    ["POST", /^\/api\/issues\/start$/, async (b) => (await prep.keep(b.ready), issue.start({ ...b, ready: undefined, project: store.getProject(b.project) ? b.project : store.current() }))],
    ["POST", /^\/api\/issues\/signin$/, (b) => issue.signIn(b)],
    ["DELETE", /^\/api\/issues\/signin$/, (b) => issue.signOut(b)],
    ["POST", /^\/api\/github$/, (b) => pr.signIn(b.token)],
    ["DELETE", /^\/api\/github$/, () => pr.signOut()],
    ["POST", /^\/api\/hosts$/, (b) => hosts.signIn(b)],
    ["POST", /^\/api\/hosts\/out$/, (b) => pr.signOut(String(b.url))],
    ["POST", /^\/api\/templates$/, (b) => {
      const a = store.getAgentData(b.agentId);
      if (!a) throw new Error("No such agent.");
      return store.addTemplate(a, String(b.name || "").trim() || a.name);
    }],
    ["POST", /^\/api\/teams$/, (b) => (b.check ? team.read(b.team) : team.unpack(b.team, b))],
    ["GET", /^\/api\/projects\/(\w+)\/team$/, (b, id) => team.pack(id)],
    ["DELETE", /^\/api\/templates\/(\w+)$/, (b, id) => (store.removeTemplate(id), {})],
    ["GET", /^\/api\/archived$/, () => archive.weights()],
    ["GET", /^\/api\/archived\/(\w+)$/, (b, id) => {
      const x = archive.read(id);
      if (!x) throw new Error("That agent isn't in the archive.");
      return x;
    }],
    ["GET", /^\/api\/agents\/(\w+)\/loss(?:\/([\w.-]+))?$/, (b, id, spot) => archive.look(id, spot)],
    ["POST", /^\/api\/agents\/(\w+)\/archive$/, (b, id) => archive.archive(id)],
    ["POST", /^\/api\/agents\/(\w+)\/unarchive$/, (b, id) => archive.back(id)],
    ["POST", /^\/api\/agents\/(\w+)\/free$/, (b, id) => archive.free(id)],
    ["GET", /^\/api\/agents\/(\w+)$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return { agent: agents.summary(r), events: r.events, older: r.events.length >= 400 && agents.older(id, r.events[0].n).events.length > 0, files: trees(r.data), rules: store.rulesFor(id), spend: r.spend, notes: agents.notes(r), guide: guide.forAgent(r.data, r.told), skills: skills.forAgent(r.data, r.told), command: goal.hint(id), ...(r.data.more && { commands: Object.fromEntries(roots(r.data).map((f) => [f.name, goal.hint(id, f.name)])) }), schedules: schedule.forAgent(id), triggers: trigger.forAgent(id) };
    }],
    ["GET", /^\/api\/agents\/(\w+)\/older\/(\d+)$/, (b, id, n) => agents.older(id, Number(n))],
    ["GET", /^\/api\/agents\/(\w+)\/files$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return { files: trees(r.data), rules: store.rulesFor(id) };
    }],
    ["POST", /^\/api\/agents\/(\w+)\/peek$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return paint.whole(String(b.path || ""), glance(r.data, String(b.path || "")));
    }],
    ["POST", /^\/api\/agents\/(\w+)\/named$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      return { files: files.find(r.data, Array.isArray(b.names) ? b.names : []) };
    }],
    ["GET", /^\/api\/agents\/(\w+)\/calls$/, (b, id) => {
      if (!agents.get(id)) throw new Error("No such agent.");
      return { calls: agents.calls(id) };
    }],
    ["GET", /^\/api\/agents\/(\w+)\/runs$/, (b, id) => {
      if (!agents.get(id)) throw new Error("No such agent.");
      return { runs: agents.runs(id) };
    }],
    ["PATCH", /^\/api\/agents\/(\w+)$/, async (b, id) => {
      const no = b.model && agents.get(id)?.data.boss && good.why(store.getKey(b.keyId || agents.get(id).data.keyId), String(b.model).trim(), "tools");
      if (no) throw new Error(no);
      const a = agents.edit(id, b);
      return b.repo?.trim() && !a.git ? prep.keep(b.ready).then(() => agents.useGit(id, b.repo, { branch: b.branch })) : a;
    }],
    ["GET", /^\/api\/agents\/(\w+)\/changes\/(\w+)\/(\d+)$/, (b, id, c, n) => comments.change(id, c, Number(n))],
    ["GET", /^\/api\/agents\/(\w+)\/changes$/, async (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      await undo.late(r.data);
      return { changes: undo.list(id) };
    }],
    ["GET", /^\/api\/agents\/(\w+)\/job$/, (b, id) => {
      if (!agents.get(id)) throw new Error("No such agent.");
      return { job: agents.lastJob(id) };
    }],
    ["POST", /^\/api\/agents\/(\w+)\/open$/, (b, id) => {
      if (viewer().device) throw new Error("Files only open on the computer mun runs on.");
      return editor.open(id, b);
    }],
    ["POST", /^\/api\/agents\/(\w+)\/terminal$/, (b, id) => {
      if (viewer().device) throw new Error("A terminal only opens on the computer mun runs on.");
      return terminal.open(id);
    }],
    ["POST", /^\/api\/agents\/(\w+)\/undo$/, async (b, id) => {
      const r = resting(id);
      await undo.late(r.data);
      const at = Date.now();
      const parts = [];
      try {
        if (b.file === undefined) return undo.undo(id, b.change, b.back === true);
        parts.push(...undo.undoPart(id, b.change, Number(b.file), b.part === undefined ? undefined : Number(b.part)));
        return { done: 1, skipped: [] };
      } finally {
        await git.undone([...parts, ...undo.list(id).filter((c) => c.undone >= at).flatMap((c) => c.files)]);
      }
    }],
    ["POST", /^\/api\/agents\/(\w+)\/schedules$/, (b, id) => ({ schedules: schedule.add(id, b) })],
    ["DELETE", /^\/api\/agents\/(\w+)\/schedules\/(\w+)$/, (b, id, sid) => ({ schedules: schedule.remove(id, sid) })],
    ["GET", /^\/api\/bridge$/, () => ({ bridge: bridge.view() })],
    ["POST", /^\/api\/bridge\/(telegram|discord)$/, async (b, kind) => ({ bridge: await bridge.connect(kind, b) })],
    ["DELETE", /^\/api\/bridge\/(telegram|discord)$/, (b, kind) => ({ bridge: bridge.disconnect(kind) })],
    ["POST", /^\/api\/agents\/(\w+)\/triggers$/, (b, id) => ({ triggers: trigger.add(id, b) })],
    ["DELETE", /^\/api\/agents\/(\w+)\/triggers\/(\w+)$/, (b, id, tid) => ({ triggers: trigger.remove(id, tid) })],
    ["POST", /^\/api\/agents\/(\w+)\/memory$/, (b, id) => ({ notes: agents.remember(id, b.note) })],
    ["DELETE", /^\/api\/agents\/(\w+)\/memory\/(\d+)$/, (b, id, n) => ({ notes: agents.forget(id, Number(n)) })],
    ["GET", /^\/api\/agents\/(\w+)\/export$/, (b, id) => agents.exportChat(id)],
    ["POST", /^\/api\/agents\/(\w+)\/share$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      const runs = agents.runs(id);
      const events = b.run === "all" ? runs.flatMap((x) => x.events) : runs.at(Number(b.run ?? -1))?.events;
      if (!events?.length) throw new Error("Nothing to share yet.");
      return share.page(r.data, events, { thinking: b.thinking, output: b.output });
    }],
    ["POST", /^\/api\/agents\/(\w+)\/reel$/, (b, id) => {
      const r = agents.get(id);
      if (!r) throw new Error("No such agent.");
      const runs = agents.runs(id);
      const events = b.run === "all" ? runs.flatMap((x) => x.events) : runs.at(Number(b.run ?? -1))?.events;
      if (!events?.length) throw new Error("Nothing to share yet.");
      return share.reel(r.data, events, { thinking: b.thinking, output: b.output });
    }],
    ["POST", /^\/api\/debates$/, (b) => debate.start({ ...b, project: store.getProject(b.project) ? b.project : store.current() })],
    ["POST", /^\/api\/debates\/(\w+)\/stop$/, (b, id) => debate.stop(id)],
    ["POST", /^\/api\/debates\/(\w+)\/share$/, (b, id) => share.debate(debate.get(id), { thinking: b.thinking, output: b.output })],
    ["POST", /^\/api\/races$/, async (b) => (await prep.keep(b.ready), race.begin({ ...b, project: store.getProject(b.project) ? b.project : store.current() }))],
    ["GET", /^\/api\/scores$/, () => scores.view()],
    ["GET", /^\/api\/races\/(\w+)\/events$/, (b, id) => race.events(id)],
    ["GET", /^\/api\/races\/(\w+)\/files\/(\d+)$/, (b, id, n) => race.files(id, Number(n))],
    ["GET", /^\/api\/races\/(\w+)\/diff\/(\d+)\/(\d+)$/, (b, id, n, i) => race.lines(id, Number(n), Number(i))],
    ["POST", /^\/api\/races\/(\w+)\/stop$/, (b, id) => race.stop(id)],
    ["POST", /^\/api\/races\/(\w+)\/drop$/, (b, id) => race.drop(id)],
    ["POST", /^\/api\/races\/(\w+)\/undo$/, (b, id) => race.back(id)],
    ["POST", /^\/api\/races\/(\w+)\/(\d+)\/test$/, (b, id, n) => race.check(id, Number(n))],
    ["DELETE", /^\/api\/races\/(\w+)\/(\d+)\/test$/, (b, id, n) => race.uncheck(id, Number(n))],
    ["GET", /^\/api\/races\/(\w+)\/(\d+)\/test$/, (b, id, n) => race.output(id, Number(n))],
    ["POST", /^\/api\/races\/(\w+)\/(\d+)\/retry$/, (b, id, n) => race.retry(id, Number(n))],
    ["POST", /^\/api\/races\/(\w+)\/(\d+)\/keep$/, (b, id, n) => race.keep(id, Number(n))],
    ["GET", /^\/api\/agents\/(\w+)\/log$/, (b, id) => {
      if (!agents.get(id)) throw new Error("No such agent.");
      return agents.readLog(id);
    }],
    ["DELETE", /^\/api\/agents\/(\w+)$/, (b, id) => (agents.remove(id), archive.forget(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/stop$/, (b, id) => (agents.stop(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/rewind$/, (b, id) => goal.rewind(id, Number(b.n), b.text)],
    ["POST", /^\/api\/agents\/(\w+)\/back\/look$/, (b, id) => back.look(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/back\/lines$/, (b, id) => back.lines(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/back$/, (b, id) => back.go(id, b)],
    ["POST", /^\/api\/agents\/(\w+)\/goal$/, async (b, id) => {
      const g = await goal.start(id, { ...b, files: (b.files || []).map((f) => store.getUpload(f)).filter(Boolean), typed: true, once: viewer().once });
      drafts.sent(String(b.text || "").trim());
      return g;
    }],
    ["POST", /^\/api\/agents\/(\w+)\/goal\/again$/, (b, id) => goal.again(id)],
    ["POST", /^\/api\/agents\/(\w+)\/retry$/, (b, id) => ({ again: agents.retry(id) })],
    ["POST", /^\/api\/agents\/(\w+)\/pause$/, (b, id) => (agents.pause(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/screen\/control$/, (b, id) => (agents.control(id, b.on === true), {})],
    ["POST", /^\/api\/agents\/(\w+)\/screen\/input$/, async (b, id) => {
      if (!box.holding(id)) throw new Error("Take control first.");
      await box.input(store.getAgentData(id), b);
      return {};
    }],
    ["POST", /^\/api\/agents\/(\w+)\/resume$/, (b, id) => (agents.resume(id), {})],
    ["POST", /^\/api\/agents\/(\w+)\/clear$/, (b, id) => (agents.clear(id), {})],
    ["DELETE", /^\/api\/agents\/(\w+)\/rules\/(\d+)$/, (b, id, i) => (store.removeRule(id, Number(i)), rules.tell(), { rules: store.rulesFor(id) })],
    ["POST", /^\/api\/uploads$/, (b) => {
      const { file, ...meta } = store.addUpload(b);
      return meta;
    }],
    ["POST", /^\/api\/search$/, (b) => search(b.q)],
    ["GET", /^\/api\/import$/, () => ({ apps: imports.apps() })],
    ["POST", /^\/api\/import\/look$/, (b) => imports.look(b.app)],
    ["POST", /^\/api\/import\/bring$/, (b) => imports.bring(b)],
    ["GET", /^\/api\/old$/, () => old.list()],
    ["DELETE", /^\/api\/old$/, () => (old.clear(), {})],
    ["POST", /^\/api\/old\/look$/, () => old.look()],
    ["POST", /^\/api\/old\/bring$/, (b) => old.bring(b.ids)],
    ["GET", /^\/api\/old\/(\w+)\/(\d+)$/, (b, id, from) => old.view(id, from)],
    ["DELETE", /^\/api\/old\/(\w+)$/, (b, id) => (old.remove(id), {})],
    ["POST", /^\/api\/old\/(\w+)\/go$/, (b, id) => old.goOn(id, b)],
    ["PUT", /^\/api\/drafts$/, (b) => (drafts.keep(b), {})],
    ["POST", /^\/api\/chat$/, (b) => {
      const files = (b.files || []).map((id) => store.getUpload(id)).filter(Boolean);
      if (!String(b.text || "").trim() && !files.length) throw new Error("Write a message first.");
      const project = store.getProject(b.project) ? b.project : store.current();
      if ((b.to || "everyone") === "everyone" && !agents.members(project).length) throw new Error("This project has no agents yet. Add one, then send this again.");
      const msg = agents.post({ from: "user", to: b.to || "everyone", text: String(b.text || "").trim(), hop: 0, files, typed: true, all: !!b.all, once: viewer().once, project });
      if (!msg) throw new Error("No agent has that name.");
      drafts.sent(msg.text);
      return msg;
    }],
    ["POST", /^\/api\/chat\/(\w+)$/, async (b, id) => (await editSaid(id, b.text), {})],
    ["POST", /^\/api\/boss$/, async (b) => {
      const files = (b.files || []).map((id) => store.getUpload(id)).filter(Boolean);
      const text = String(b.text || "").trim();
      if (!text && !files.length) throw new Error("Write a message first.");
      const msg = await boss.say({ text, files, once: viewer().once });
      drafts.sent(text);
      return msg;
    }],
    ["POST", /^\/api\/boss\/open$/, async () => (await boss.ready(), boss.view())],
    ["POST", /^\/api\/boss\/clear$/, () => (boss.clear(), {})],
    ["POST", /^\/api\/boss\/jobs\/(\w+)\/now$/, (b, id) => boss.now(id)],
    ["DELETE", /^\/api\/boss\/jobs\/(\w+)$/, (b, id) => (boss.drop(id), {})],
    ["GET", /^\/api\/plugins$/, () => ({ plugins: plugins.list() })],
    ["POST", /^\/api\/plugins\/inspect$/, (b) => plugins.inspect(b.from)],
    ["POST", /^\/api\/plugins\/install$/, (b) => plugins.install(b.stage)],
    ["GET", /^\/api\/shelf$/, () => shelf.open()],
    ["POST", /^\/api\/shelf$/, (b) => shelf.pick(b.id, b.commit)],
    ["DELETE", /^\/api\/plugins\/stage\/(\w+)$/, (b, id) => (plugins.cancel(id), {})],
    ["PATCH", /^\/api\/plugins\/([\w-]+)$/, async (b, id) => {
      if (b.settings) plugins.setValues(id, b.settings);
      if (typeof b.on === "boolean") await plugins.toggle(id, b.on);
      if (b.allow) await plugins.allow(id, b.allow);
      return { plugins: plugins.list() };
    }],
    ["DELETE", /^\/api\/plugins\/([\w-]+)$/, async (b, id) => (await plugins.remove(id), { plugins: plugins.list() })],
    ["POST", /^\/api\/requests\/(\w+)$/, (b, id) => {
      if (!["once", "always", "deny", "off"].includes(b.choice)) throw new Error("Bad choice.");
      if (b.script === true && b.choice !== "deny" && broker.list().some((r) => r.id === id && theirs(r))) throw new Error("A script can't allow this one. Open mun to answer it.");
      if (!broker.answer(id, b.choice, b.why, b.command, b.script !== true, b.wide === true)) throw new Error("That request already ended.");
      return {};
    }],
  ];

  const server = http.createServer(async (req, res) => {
    const hk = req.url.match(/^\/hook\/(\w+)(?:\?key=(\w+))?$/);
    if (hk && req.method === "POST") {
      // GitHub sends up to 25 MB for a big push
      const data = await raw(req, trigger.has(hk[1]) ? 26e6 : 1e6);
      try {
        const code = trigger.hook(hk[1], req.headers, data, fire, hk[2]);
        return json(res, code, code === 200 ? { ok: true } : { error: code === 404 ? "No trigger here." : "Wrong secret or signature." });
      } catch {
        return json(res, 400, { error: "Bad payload." });
      }
    }
    const { host = "" } = req.headers;
    const away = !!at && host === at.host;
    if (!away && !locals.includes(host.replace(/:\d+$/, ""))) return json(res, 403, { error: "mun only answers on localhost." });
    if (!away && req.socket.stranger) return json(res, 403, { error: "mun only answers to the user who opened it." });
    if (!away && passed.some((h) => req.headers[h])) return json(res, 403, { error: "This came through a proxy. Add the address you open mun with in Settings, or start it with mun serve --at." });
    const url = URL.canParse(req.url, "http://localhost") && new URL(req.url, "http://localhost");
    if (!url) return json(res, 400, { error: "Bad address." });
    const origin = away ? at.origin : `http://${host}`;
    if (req.method !== "GET" && req.headers.origin && req.headers.origin !== origin) return json(res, 403, { error: "Another site can't use mun. If this is your own address, add it in Settings under Other computers." });
    if (away) res.setHeader("strict-transport-security", "max-age=31536000");

    if (url.pathname === "/api/devices" && req.method === "POST") {
      const b = await body(req, 1000).catch(() => ({}));
      const key = devices.enter(b.code, devices.browser(req.headers["user-agent"]));
      return key ? json(res, 200, { token: key }) : json(res, 401, { error: "That code is wrong, used or older than 10 minutes. Get a new one with mun link." });
    }

    const given = req.headers["x-mun-token"];
    const root = !away && given === token;
    const device = root ? null : devices.find(given);
    const signed = root || !!device;
    const opens = (pass) => [{}, ...devices.view()].find((d) => passOf(d.id) === pass);
    const holder = signed ? device || {} : opens(url.searchParams.get("files"));
    const seen = !!holder;

    if (/^\/shell\/(run\/|[\w.]+$)/.test(url.pathname) && !(req.method === "GET" && fs.existsSync(path.join(web, url.pathname)))) return serveShell(req, res, url, body);

    if (pdf.isLib(url.pathname) && req.method === "GET") return pdf.serve(res, url.pathname);

    if (url.pathname === "/api/events") {
      if (!signed) return json(res, 401, { error: "Sign in again." });
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": hi\n\n");
      const out = (p) => (res.writableLength > BEHIND ? res.destroy() : res.write(`data: ${JSON.stringify(p)}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 20000);
      const off = device && devices.watch(device.id, () => res.destroy());
      bus.on("out", out);
      req.on("close", () => {
        clearInterval(ping);
        bus.off("out", out);
        off?.();
      });
      return;
    }

    if (url.pathname === "/api/quit" && req.method === "POST") {
      if (!root) return json(res, 401, { error: "Sign in again." });
      const b = await body(req).catch(() => ({}));
      const names = busy();
      if (names.length && !b.now) return json(res, 200, { busy: names });
      await leave();
      res.on("finish", () => process.exit());
      return json(res, 200, {});
    }

    const up = url.pathname.match(/^\/api\/uploads\/(\w+)$/);
    const its = url.pathname.match(/^\/api\/agents\/(\w+)\/file$/);
    if ((up || its) && ["GET", "HEAD"].includes(req.method)) {
      if (!seen) return json(res, 401, { error: "Sign in again." });
      let file = null;
      try {
        file = up ? files.upload(store.getUpload(up[1])) : files.own(store.getAgentData(its[1]), url.searchParams.get("path") || "");
      } catch {}
      if (!file) return json(res, 404, { error: "Not found." });
      return files.give(req, res, file, url.searchParams.has("save"));
    }

    const scr = url.pathname.match(/^\/api\/agents\/(\w+)\/screen$/);
    if (scr && req.method === "GET") {
      if (!seen) return json(res, 401, { error: "Sign in again." });
      const a = store.getAgentData(scr[1]);
      if (!a?.screen || !box.on()) return json(res, 404, { error: "This agent has no screen." });
      if (holder.id) res.on("close", devices.watch(holder.id, () => res.destroy()));
      return box.watchScreen(a, res).catch((err) => (res.headersSent ? res.end() : json(res, 503, { error: err.message })));
    }

    const pg = url.pathname.match(/^\/api\/agents\/(\w+)\/(page|site)\/live$/);
    if (pg && req.method === "GET") {
      if (!signed) return json(res, 401, { error: "Sign in again." });
      if (device) res.on("close", devices.watch(device.id, () => res.destroy()));
      try {
        return (pg[2] === "site" ? sites : live).watch(pg[1], res, String(url.searchParams.get("v") || "").slice(0, 40));
      } catch (err) {
        return json(res, 404, { error: err.message });
      }
    }

    if (url.pathname === "/auth/callback" && req.method === "GET") {
      const { code, text } = await chatgpt.finish(url.searchParams);
      res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
      return res.end(text);
    }

    if (url.pathname === "/mcp/callback" && req.method === "GET") {
      const page = (title, text) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
        res.end(`<!doctype html><meta charset="utf-8"><title>mun</title><body style="font:15px -apple-system,system-ui,sans-serif;max-width:420px;margin:80px auto;text-align:center;color:#333"><h2>${esc(title)}</h2><p>${esc(text)}</p></body>`);
      };
      if (url.searchParams.get("error")) return page("Sign-in cancelled", "Nothing was connected. You can try again from Settings in mun.");
      return mcp.finish(url.searchParams.get("state"), url.searchParams.get("code")).then(
        (name) => page(`Signed in to ${name}`, "You can close this tab and go back to mun."),
        (err) => page("Couldn't sign in", err.message),
      );
    }

    if (url.pathname === "/report" && req.method === "GET") {
            if (!seen) return json(res, 401, { error: "Sign in again." });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": `default-src 'none'; style-src ${origin}; script-src ${origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox` });
      return res.end(reportPage(version));
    }

    const pf = url.pathname.match(/^\/(?:plugins|look\/(\w+))\/([\w-]+)\/(.+)$/);
    if (pf && req.method === "GET") {
      if (!signed && !opens(pf[1])) return json(res, 401, { error: "Sign in again." });
      let full = null;
      try {
        full = plugins.file(pf[2], decodeURIComponent(pf[3]));
      } catch {}
      if (!full) return json(res, 404, { error: "Not found." });
      res.writeHead(200, { "content-type": types[path.extname(full)] || "application/octet-stream", "cache-control": "no-store", "content-security-policy": "sandbox allow-scripts allow-forms allow-popups" });
      return fs.createReadStream(full).pipe(res);
    }

    const pr = url.pathname.match(/^\/api\/p\/([\w-]+)\/(.*)$/);
    if (pr) {
      if (!signed) return json(res, 401, { error: "Sign in again." });
      try {
        const b = req.method === "GET" ? {} : await body(req);
        return json(res, 200, (await plugins.route(pr[1], req.method, pr[2], b, Object.fromEntries(url.searchParams))) ?? {});
      } catch (err) {
        return json(res, err.status || 400, { error: clean(err.message) });
      }
    }

    if (url.pathname.startsWith("/api/")) {
      if (!signed) return json(res, 401, { error: "Sign in again." });
      if (url.pathname === "/api/term" && req.method === "POST") return term.serve(res, await body(req).catch(() => ({})));
      if (url.pathname === "/api/term/hold" && req.method === "POST") return crew.hold(res);
      if (url.pathname === "/api/term/follow" && req.method === "POST") return crew.follow(res, await body(req).catch(() => ({})));
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) return json(res, 404, { error: "Not found." });
      try {
        const b = /^\/api\/voice\/\w+\/hear$/.test(url.pathname) ? await raw(req) : ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) ? await body(req, url.pathname === "/api/uploads" ? 3e7 : 2e6) : {};
        const from = { origin, far: away, tab: req.headers["x-mun-tab"], project: req.headers["x-mun-project"], pass: passOf(device?.id), device: device?.id, once: once.read(req.headers["x-mun-once"]) };
        const was = store.saved();
        const [, of, rest = ""] = url.pathname.match(/^\/api\/agents\/(\w+)(\/.*)?$/) || [];
        if (of && !store.getAgentData(of) && req.method !== "DELETE" && rest !== "/stop") throw new Error("No such agent.");
        if (/^\/(pause|resume|clear|retry|rewind|memory|find|export|screen\/control)$/.test(rest) && !agents.get(of)) throw new Error("No such agent.");
        const out = await within(from, () => once.once(from.once, `${req.method} ${url.pathname}`, () => route[2](b, ...url.pathname.match(route[1]).slice(1))));
        // as it was when it was asked, not after the wait for the disk
        const said = JSON.stringify(out ?? {});
        if (req.method !== "GET") await store.landed(1500, was);
        return reply(res, 200, said);
      } catch (err) {
        refused(`${req.method} ${route[1].source.replace(/\\|[\^$]/g, "").replace(/\([^)]*\)/g, "*")}`, err);
        return json(res, 400, { error: clean(disk(err) || err.message) });
      }
    }

    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const full = path.join(web, path.normalize(file));
    if (!full.startsWith(web) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return json(res, 404, { error: "Not found." });
    const head = { "content-type": types[path.extname(full)] || "application/octet-stream", "cache-control": "no-store" };
    if (file === "index.html") head["content-security-policy"] = "script-src 'self' 'unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    if (file === "pdf/index.html") head["content-security-policy"] = pdf.csp(origin);
    if (file === "pdf/view.js") head["access-control-allow-origin"] = "*";
    if (file === "shell/index.html") head["content-security-policy"] = csp("'self'");
    res.writeHead(200, head);
    res.end(fs.readFileSync(full));
  });

  // the usual 5 seconds cut a call that went out as the line closed
  server.keepAliveTimeout = 600000;

  async function face(next) {
    const side = await far.front(next, server);
    at = next;
    if (side) {
      mine.add(side.address().port);
      guard(side);
    }
    door({ out: at?.origin });
  }

  return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => {
    mcp.setHome(`http://127.0.0.1:${server.address().port}`);
    if (!quiet) Promise.race([Promise.all([ready, mcp.boot()]), new Promise((r) => setTimeout(r, 20000).unref())]).then(() => {
      set = true;
      due();
    });
    mine.add(server.address().port);
    server.token = token;
    door({ port: server.address().port, token, ...(!process.versions.electron && { shell: shells.forApp() }), version: pkg.version, out: at?.origin });
    guard(server);
    const want = at || (!quiet && store.settings().at ? far.read(store.settings().at) : null);
    (want ? open.then(() => face(want)).catch(told) : open).then(() => done(server));
  }));
}
