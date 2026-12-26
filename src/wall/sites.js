import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { mine, reach, spot } from "../page/gate.js";
import { name as nameIn } from "./hello.js";
import { user } from "./places.js";

const packages = new Set(`registry.npmjs.org registry.yarnpkg.com repo.yarnpkg.com npm.jsr.io jsr.io deno.land dl.deno.land esm.sh nodejs.org bun.sh
pypi.org files.pythonhosted.org bootstrap.pypa.io conda.anaconda.org repo.anaconda.com
crates.io static.crates.io index.crates.io static.rust-lang.org
proxy.golang.org sum.golang.org go.dev dl.google.com golang.org
rubygems.org index.rubygems.org cache.ruby-lang.org packagist.org repo.packagist.org getcomposer.org
repo.maven.apache.org repo1.maven.org plugins.gradle.org plugins-artifacts.gradle.org services.gradle.org downloads.gradle.org maven.google.com
api.nuget.org www.nuget.org builds.dotnet.microsoft.com hex.pm repo.hex.pm builds.hex.pm cdn.cocoapods.org pub.dev
github.com api.github.com codeload.github.com raw.githubusercontent.com objects.githubusercontent.com release-assets.githubusercontent.com gitlab.com bitbucket.org codeberg.org
cdn.playwright.dev playwright.download.prss.microsoft.com googlechromelabs.github.io binaries.prisma.sh binaries.sonarsource.com
deb.debian.org archive.ubuntu.com security.ubuntu.com ports.ubuntu.com dl-cdn.alpinelinux.org formulae.brew.sh`.split(/\s+/));

const settings = [".npmrc", ".yarnrc", ".yarnrc.yml", ".pip/pip.conf", ".config/pip/pip.conf", ".config/uv/uv.toml", ".cargo/config.toml", ".cargo/config", ".m2/settings.xml", ".bundle/config", ".gemrc", ".config/composer/config.json", "Library/Application Support/pip/pip.conf"];

const hostsIn = (text) => [...text.matchAll(/https?:\/\/(?:[^\s"'<>/@]*@)?([^\s"'<>/:,\])]+)(:\d+)?/g)].map(([, h, port]) => spot(`https://${h}${port || ""}`).key);
const text = (f) => {
  try {
    return fs.readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

let yours = { at: 0, hosts: new Set() };

function own() {
  if (Date.now() - yours.at < 60000) return yours.hosts;
  yours = { at: Date.now(), hosts: new Set([...settings.map((f) => text(path.join(user, f))), process.env.npm_config_registry || "", process.env.PIP_INDEX_URL || "", process.env.GOPROXY || ""].flatMap(hostsIn)) };
  return yours.hosts;
}

const remotes = (git) => {
  const all = text(path.join(git, "config"));
  return [...hostsIn(all.split("\n").filter((l) => /^\s*(url|pushurl)\s*=/.test(l)).join("\n"))];
};

const clear = (key) => key.replace(/:(443|80|22)$/, "");
export const free = (key) => packages.has(key) || own().has(key);

// who
const all = new Map();
const byKey = new Map();
let server;

export function pass(key, who) {
  const had = byKey.get(key);
  if (had) return Object.assign(had, who);
  const x = { once: new Set(), no: new Map(), waits: new Map(), late: false, token: crypto.randomBytes(12).toString("hex"), ...who };
  byKey.set(key, x);
  all.set(x.token, x);
  return x;
}

export function forget(test) {
  for (const [key, x] of byKey) if (test(key)) byKey.delete(key), all.delete(x.token);
}

const MOST = 3;

const named = (who, key) => (who.saw ? hostsIn(who.command).includes(key) : false);

const no = (who, key) => {
  who.noes = (who.noes || 0) + 1;
  who.lastNo = key;
  if (who.no.size < 50) who.no.set(key, true);
  return false;
};

async function may(who, key, url) {
  const rule = who.says?.(key);
  if (rule?.how === "never") return no(who, key);
  if (!rule && (free(key) || who.once.has(key) || who.git?.some((g) => remotes(g).includes(key)) || named(who, key) || who.has?.(key))) return true;
  if (!who.ask) return no(who, key);
  if (who.no.has(key) || who.no.size >= MOST) return no(who, key);
  if (!who.waits.has(key)) {
    const go = async () => {
      who.hold?.(true);
      const yes = await Promise.resolve(who.ask(key, url, rule)).catch(() => false).finally(() => who.hold?.(false));
      if (yes) who.once.add(key);
      else no(who, key);
      return yes;
    };
    who.waits.set(key, (who.last = (who.last || Promise.resolve()).then(go)).finally(() => who.waits.delete(key)));
  }
  return who.waits.get(key);
}

const vars = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"];

export const doors = () => [53, ...new Set(vars.map((k) => process.env[k]).filter((v) => v && URL.canParse(v)).map((v) => new URL(v)).filter((u) => spot(`http://${u.hostname}`).own).map((u) => Number(u.port) || 80))];

function upstream(name) {
  const at = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (!at || !URL.canParse(at) || !/^https?:$/.test(new URL(at).protocol)) return null;
  const skip = String(process.env.NO_PROXY || process.env.no_proxy || "").split(/[\s,]+/).filter(Boolean);
  return skip.some((s) => s === "*" || name === s.replace(/^\*?\./, "") || name.endsWith(`.${s.replace(/^\*?\./, "")}`)) ? null : new URL(at);
}

function tunnel(up, name, port) {
  return new Promise((done, fail) => {
    const opts = { host: up.hostname, port: Number(up.port) || (up.protocol === "https:" ? 443 : 80) };
    const s = up.protocol === "https:" ? tls.connect({ ...opts, servername: up.hostname }) : net.connect(opts);
    s.on("error", fail);
    s.setTimeout(30000, () => s.destroy(new Error("timeout")));
    const auth = up.username ? `proxy-authorization: Basic ${Buffer.from(`${decodeURIComponent(up.username)}:${decodeURIComponent(up.password)}`).toString("base64")}\r\n` : "";
    s.once(up.protocol === "https:" ? "secureConnect" : "connect", () => s.write(`CONNECT ${name}:${port} HTTP/1.1\r\nhost: ${name}:${port}\r\n${auth}\r\n`));
    let got = Buffer.alloc(0);
    const read = (d) => {
      got = Buffer.concat([got, d]);
      const end = got.indexOf("\r\n\r\n");
      if (end < 0) return got.length > 65536 && s.destroy(new Error("bad proxy"));
      s.off("data", read);
      s.pause();
      s.setTimeout(0);
      if (!/^HTTP\/1\.\d 2/.test(got.toString("latin1", 0, 16))) return s.destroy(new Error("The proxy said no."));
      if (got.length > end + 4) s.unshift(got.subarray(end + 4));
      done(s);
    };
    s.on("data", read);
  });
}

const dial = (at) => {
  const up = !at.own && !net.isIP(at.name) && upstream(at.name);
  return up ? tunnel(up, at.name, at.port) : reach(at);
};

const whoIs = (req) => {
  const [, code] = /^Basic (.+)$/i.exec(req.headers["proxy-authorization"] || "") || [];
  return code && all.get(Buffer.from(code, "base64").toString().split(":")[1]);
};

const REFUSED = "mun: this site isn't allowed for this program.\n";

async function through(req, url, gone) {
  const at = spot(url);
  const key = clear(at.key);
  const who = whoIs(req);
  if (at.own) return mine.has(at.port) || doors().includes(at.port) ? { no: 403 } : { own: true, socket: await reach(at) };
  if (!who) return free(key) ? { socket: await dial(at) } : { no: 407 };
  if (!(await may(who, key, url))) return { no: 403 };
  if (gone()) return (who.late = true), { no: 403 };
  return { socket: await dial(at) };
}

function first(client, socket, { name, key }, plain) {
  const strict = free(clear(key));
  let got = Buffer.alloc(0);
  const gone = () => client.destroy();
  client.once("end", gone);
  const read = (d) => {
    got = Buffer.concat([got, d]);
    const said = nameIn(got);
    if (said === null) return;
    client.off("data", read);
    client.off("end", gone);
    client.pause();
    if (said && said !== name) return client.destroy();
    const start = got.toString("latin1", 0, 20);
    if (said === undefined && !/^SSH-/.test(start) && (strict || /^\s*[a-z]+ /i.test(start))) return socket.destroy(), client.unshift(got), plain(client);
    socket.write(got);
    client.pipe(socket);
  };
  client.on("data", read);
}

const open = new Set();
const keep = (s) => {
  open.add(s);
  s.unref();
  s.on("error", () => {});
  s.on("close", () => open.delete(s));
  return s;
};

function make() {
  const s = http.createServer(async (req, res) => {
    const { to } = req.socket;
    const at = to ? req.url[0] === "/" && `http://${to.host}:${to.port}${req.url}` : req.url;
    if (!URL.canParse(at) || !/^http:/.test(at)) return res.writeHead(400).end();
    const url = new URL(at);
    const got = await (to ? dial(to).then((socket) => ({ socket })) : through(req, url.href, () => res.destroyed)).catch((err) => ({ no: 502, err }));
    if (!got.socket) return res.destroyed || res.writeHead(got.no, { ...(got.no === 407 && { "proxy-authenticate": 'Basic realm="mun"' }), "x-mun": "no" }).end(got.no === 403 ? REFUSED : "");
    keep(got.socket);
    const no = () => (res.headersSent ? res.destroy() : res.writeHead(502).end());
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("proxy-")));
    const out = http.request({ createConnection: () => got.socket, method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host, connection: "close" } }, (back) => {
      back.on("error", no);
      res.writeHead(back.statusCode, back.statusMessage, back.rawHeaders);
      back.pipe(res);
    });
    out.on("socket", (x) => x.resume());
    out.on("error", no);
    res.on("close", () => got.socket.destroy());
    req.pipe(out);
  });
  s.on("connect", async (req, client, head) => {
    keep(client);
    const url = `https://${req.url.replace(/:443$/, "")}`;
    const got = URL.canParse(url) ? await through(req, url, () => client.destroyed).catch((err) => ({ no: 502, err })) : { no: 400 };
    if (!got.socket) return client.end(`HTTP/1.1 ${got.no} ${got.no === 407 ? "Who" : "No"}\r\n${got.no === 407 ? 'proxy-authenticate: Basic realm="mun"\r\n' : ""}x-mun: no\r\ncontent-length: ${got.no === 403 ? REFUSED.length : 0}\r\n\r\n${got.no === 403 ? REFUSED : ""}`);
    const socket = keep(got.socket);
    client.write("HTTP/1.1 200 OK\r\n\r\n");
    if (head.length) client.unshift(head);
    socket.pipe(client);
    if (got.own) client.pipe(socket);
    else first(client, socket, spot(url), () => {
      client.to = { ...spot(url), host: new URL(url).hostname };
      s.emit("connection", client);
      client.resume();
    });
    client.on("close", () => socket.destroy());
    socket.on("close", () => client.to || client.destroy());
  });
  s.on("connection", keep);
  s.on("clientError", (err, c) => c.destroy());
  s.keepAliveTimeout = 60000;
  s.requestTimeout = 0;
  s.headersTimeout = 60000;
  return s;
}

export async function listen(file) {
  if (server) return server;
  const s = make();
  await new Promise((done, fail) => {
    s.once("error", fail);
    s.listen(...(file ? [file] : [0, "127.0.0.1"]), done);
  });
  s.unref();
  if (!file) mine.add(s.address().port);
  server = { port: file ? 0 : s.address().port };
  return server;
}

const local = "localhost,127.0.0.1,::1";

export function envFor(who, port, way) {
  const url = `http://mun:${who.token}@127.0.0.1:${port}`;
  const java = `-Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=${port} -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=${port} -Dhttp.nonProxyHosts=localhost|127.0.0.1`;
  const both = (k, v) => ({ [k]: v, [k.toLowerCase()]: v });
  return {
    ...both("HTTP_PROXY", url), ...both("HTTPS_PROXY", url), ...both("NO_PROXY", local),
    npm_config_noproxy: local,
    MUN_WAY: url,
    NODE_OPTIONS: `--require=${/\s/.test(way) ? JSON.stringify(way) : way}`,
    java,
  };
}
