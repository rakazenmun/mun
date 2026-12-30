import crypto from "node:crypto";
import * as store from "./store.js";
import * as devices from "./devices.js";
import { bus, clean } from "./bus.js";
import { log } from "./log.js";

const DAY = 86400000;
const AWAY = Number(process.env.MUN_TEST_AWAY ?? 60000);
const SOON = AWAY / 12;
const SIZE = 600;
const hosts = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com)$/;
const b64 = (x) => Buffer.from(x).toString("base64url");
const hkdf = (key, salt, info, size) => Buffer.from(crypto.hkdfSync("sha256", key, salt, info, size));

// key
let pair;
function mine() {
  pair ||= store.load("push.json", null);
  if (!pair) store.save("push.json", (pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" })));
  store.hide("push", [pair.d]);
  return pair;
}

export const key = () => b64(Buffer.concat([Buffer.from([4]), Buffer.from(mine().x, "base64url"), Buffer.from(mine().y, "base64url")]));

function pass(origin) {
  const text = [{ typ: "JWT", alg: "ES256" }, { aud: origin, exp: Math.floor((Date.now() + DAY / 2) / 1000), sub: "https://mun.wnbase.com" }].map((x) => b64(JSON.stringify(x))).join(".");
  const sign = crypto.sign("sha256", text, { key: crypto.createPrivateKey({ key: mine(), format: "jwk" }), dsaEncoding: "ieee-p1363" });
  return `vapid t=${text}.${b64(sign)}, k=${key()}`;
}

// every alert is padded to one size, so its length doesn't tell which agent it is about
export function seal(text, to, { salt = crypto.randomBytes(16), own, pad = SIZE } = {}) {
  const ec = crypto.createECDH("prime256v1");
  if (own) ec.setPrivateKey(own);
  else ec.generateKeys();
  const theirs = Buffer.from(to.key, "base64url");
  const ikm = hkdf(ec.computeSecret(theirs), Buffer.from(to.auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ec.getPublicKey()]), 32);
  const aes = crypto.createCipheriv("aes-128-gcm", hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(ikm, salt, "Content-Encoding: nonce\0", 12));
  const plain = Buffer.from(text);
  const head = Buffer.alloc(21);
  salt.copy(head);
  head.writeUInt32BE(4096, 16);
  head[20] = 65;
  return Buffer.concat([head, ec.getPublicKey(), aes.update(plain), aes.update(Buffer.concat([Buffer.from([2]), Buffer.alloc(Math.max(0, pad - plain.length))])), aes.final(), aes.getAuthTag()]);
}

// phones
export function add(id, b, origin) {
  const url = URL.canParse(b.endpoint) ? new URL(b.endpoint) : null;
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || !hosts.test(url.hostname) || url.href.length > 2000) throw new Error("mun doesn't know the service that carries this browser's alerts.");
  const to = { at: url.href, key: String(b.keys?.p256dh || ""), auth: String(b.keys?.auth || ""), origin };
  try {
    seal("x", to);
  } catch {
    throw new Error("This browser's alert key doesn't work.");
  }
  devices.setPush(id, to);
}

export const remove = (id) => devices.setPush(id, null);

async function post(d, text, topic) {
  const { origin } = new URL(d.push.at);
  const res = await fetch(d.push.at, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
    headers: { authorization: pass(origin), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "43200", urgency: "high", topic },
    body: seal(text, d.push),
  });
  res.body?.cancel();
  // the phone turned alerts off or took mun away
  if (res.status === 404 || res.status === 410) remove(d.id);
  else if (!res.ok) throw new Error(`${new URL(origin).hostname} answered ${res.status}.`);
}

function tell(name, what, hash, tag) {
  const topic = crypto.createHash("sha256").update(`${mine().d} ${tag}`).digest("base64url").slice(0, 32);
  for (const d of devices.withPush()) {
    const note = { title: `${clean(name).slice(0, 60)} ${what}`, navigate: `${d.push.origin}/${hash}`, tag: topic, silent: store.settings().sound === "off" };
    post(d, JSON.stringify({ web_push: 8030, notification: note }), topic).catch((err) => log("error", `An alert didn't reach a phone. ${err.message}`));
  }
}

// when
const waiting = new Map();
const news = new Map();
const was = new Map();
const told = new Set();
let here = 0;
let timer = null;

const agentOf = (id) => store.getAgentData(id)?.as || id;
const pageOf = (id) => (store.getAgentData(id)?.boss ? "#/boss" : `#/agent/${id}`);
const bad = { error: "hit an error", budget: "reached its budget" };

export function seen() {
  here = Date.now();
  news.clear();
  told.clear();
}

function soon() {
  if (timer || !devices.withPush().length) return;
  timer = setTimeout(check, SOON);
  timer.unref();
}

function check() {
  timer = null;
  const now = Date.now();
  const left = [...waiting.values()].filter((w) => !w.told);
  if (now - here < AWAY) return left.length && soon();
  for (const w of left) {
    if (now - w.at < SOON - 50) {
      soon();
      continue;
    }
    w.told = true;
    tell(w.name, "needs your OK", w.hash, w.id);
  }
  for (const [id, n] of news) {
    if (!waiting.has(id)) tell(n.name, n.what, n.hash, id);
    told.add(id);
  }
  news.clear();
}

function later(id, name, what, hash) {
  if (Date.now() - here < AWAY || told.has(id)) return;
  news.set(id, { name, what, hash });
  soon();
}

function hear(p) {
  if (p.op === "request") {
    const { id, agentId, agent, race, fix } = p.request;
    const who = agentOf(agentId);
    const w = waiting.get(who) || { id: who, name: agent, hash: fix ? `#/merge/${fix}` : race ? "#/race" : pageOf(agentId), at: Date.now(), asks: new Set() };
    w.asks.add(id);
    waiting.set(who, w);
    soon();
  }
  if (p.op === "answered") for (const [who, w] of waiting) if (w.asks.delete(p.id) && !w.asks.size) waiting.delete(who);
  if (p.op === "agent") {
    const { id, name, status, race } = p.agent;
    const before = was.get(id);
    was.set(id, status);
    if (before !== status && bad[status] && !race) later(id, name, bad[status], pageOf(id));
  }
  if (p.op === "chat" && p.msg.to === "user" && p.msg.from !== "user" && !p.msg.quiet) {
    const a = store.live().find((a) => a.name === p.msg.from && (a.project || "main") === (p.msg.project || "main")) || store.getAgentData(p.msg.about);
    if (a) later(a.id, a.name, "wrote to you", pageOf(a.id));
  }
}

export const boot = () => bus.on("out", hear);
