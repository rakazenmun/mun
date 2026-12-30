import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";

export const FOLDER = "page.localhost";
export const mine = new Set();

const near = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]]) near.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [["::", 127], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) near.addSubnet(ip, bits, "ipv6");

export const isNear = (ip) => near.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");
const plain = (name) => name.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
const self = /^(127\.|0\.0\.0\.0$|::1?$|::ffff:(127\.|7f|0\.0\.0\.0|0:0$))/;
const isSelf = (name) => name === "localhost" || name.endsWith(".localhost") || (net.isIP(name) > 0 && self.test(name));

export function spot(url) {
  if (!URL.canParse(url)) return { key: url };
  const u = new URL(url);
  const name = plain(u.hostname);
  const secure = /^(https|wss):$/.test(u.protocol);
  const port = Number(u.port) || (secure ? 443 : 80);
  const own = isSelf(name);
  const show = own ? "localhost" : u.hostname.replace(/\.$/, "");
  return { name, port, own, folder: name === FOLDER, key: [80, 443].includes(port) ? show : `${show}:${port}` };
}

export async function reach({ name, port, own }, box) {
  if (own && box) return box(port);
  if (own) return dial({ host: net.isIP(name) ? name : "localhost", port });
  if (net.isIP(name)) return dial({ host: name, port });
  const list = await dns.promises.lookup(name, { all: true });
  if (list.some((a) => isNear(a.address))) throw Object.assign(new Error("near"), { code: "NEAR" });
  return dial({ host: name, port, lookup: (h, o, done) => (o.all ? done(null, list) : done(null, list[0].address, list[0].family)) });
}

function dial(to) {
  return new Promise((done, fail) => {
    const s = net.connect({ ...to, timeout: 15000 });
    s.once("connect", () => done(s.setTimeout(0)));
    s.once("timeout", () => s.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    s.once("error", fail);
  });
}

const why = { NEAR: "it points at this computer or your network", ENOTFOUND: "there's no site with that name", ECONNREFUSED: "nothing answers there", ETIMEDOUT: "it took too long to answer" };

export async function gate({ ok, serve, box, dial = reach }) {
  const pass = crypto.randomBytes(18).toString("hex");
  const known = `Basic ${Buffer.from(`mun:${pass}`).toString("base64")}`;
  const stopped = new Map();
  const failed = new Map();
  const open = new Set();
  const keep = (s) => {
    open.add(s);
    s.on("error", () => {});
    s.on("close", () => open.delete(s));
    return s;
  };

  async function through(url) {
    const at = spot(url);
    if (at.own && !box && mine.has(at.port)) failed.set(at.key, "that's mun itself");
    else if (!ok(at.key)) stopped.set(at.key, stopped.get(at.key) || url);
    else {
      try {
        return keep(await dial(at, box));
      } catch (err) {
        failed.set(at.key, why[err.code] || err.message);
      }
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    if (req.headers["proxy-authorization"] !== known) return res.writeHead(407, { "proxy-authenticate": 'Basic realm="mun"' }).end();
    if (!URL.canParse(req.url)) return res.writeHead(400).end();
    const url = new URL(req.url);
    const no = () => res.headersSent ? res.destroy() : res.writeHead(502, { "x-mun": "no" }).end();
    if (spot(url).folder) return serve(url, res);
    const socket = await through(url.href);
    if (!socket) return no();
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("proxy-")));
    const out = http.request({ createConnection: () => socket, method: req.method, path: url.pathname + url.search, headers: { ...headers, connection: "close" } }, (got) => {
      got.on("error", no);
      try {
        res.writeHead(got.statusCode, got.statusMessage, got.rawHeaders);
      } catch {
        return res.destroy();
      }
      got.pipe(res);
    });
    out.on("error", no);
    // it comes paused when it went through a proxy
    out.on("socket", (s) => s.resume());
    res.on("close", () => socket.destroy());
    req.pipe(out);
  });

  server.on("connect", async (req, client, head) => {
    keep(client);
    if (req.headers["proxy-authorization"] !== known) return client.end('HTTP/1.1 407 No\r\nproxy-authenticate: Basic realm="mun"\r\ncontent-length: 0\r\n\r\n');
    const url = `https://${req.url}`;
    const socket = URL.canParse(url) && !spot(url).folder && (await through(url));
    if (!socket) return client.end("HTTP/1.1 502 No\r\ncontent-length: 0\r\n\r\n");
    client.write("HTTP/1.1 200 OK\r\n\r\n");
    socket.write(head);
    client.pipe(socket).pipe(client);
    client.on("close", () => socket.destroy());
    socket.on("close", () => client.destroy());
  });
  server.on("connection", keep);
  server.on("clientError", (err, s) => s.destroy());

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  mine.add(server.address().port);
  return {
    port: server.address().port,
    pass,
    stopped,
    failed,
    close() {
      mine.delete(server.address().port);
      server.close();
      for (const s of open) s.destroy();
    },
  };
}
