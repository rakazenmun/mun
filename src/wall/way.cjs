const net = require("node:net");
const tls = require("node:tls");
const { Duplex } = require("node:stream");

const way = process.env.MUN_WAY && new URL(process.env.MUN_WAY);
const direct = net.connect;
const near = (h) => !h || /^(localhost|.*\.localhost|127\..*|::1|\[::1\]|0\.0\.0\.0|::)$/i.test(h);

class Way extends Duplex {
  constructor({ host, port, timeout }) {
    super({ allowHalfOpen: true });
    this.connecting = true;
    this.remoteAddress = host;
    this.remotePort = Number(port);
    this.localAddress = "127.0.0.1";
    this.remoteFamily = "IPv4";
    if (timeout) this.setTimeout(timeout);
    const s = (this.way = direct({ host: way.hostname, port: Number(way.port), allowHalfOpen: true }));
    const auth = Buffer.from(`${way.username}:${way.password}`).toString("base64");
    const name = host.includes(":") && host[0] !== "[" ? `[${host}]` : host;
    s.on("connect", () => s.write(`CONNECT ${name}:${port} HTTP/1.1\r\nhost: ${name}:${port}\r\nproxy-authorization: Basic ${auth}\r\n\r\n`));
    s.on("error", (err) => this.destroy(err));
    s.on("close", () => (this.connecting ? this.destroy(this.no(host)) : this.readableEnded ? this.destroy() : this.push(null)));
    let got = Buffer.alloc(0);
    const read = (d) => {
      got = Buffer.concat([got, d]);
      const end = got.indexOf("\r\n\r\n");
      if (end < 0) return;
      s.off("data", read);
      if (!/^HTTP\/1\.\d 200/.test(got.toString("latin1", 0, 14))) return this.destroy(this.no(host));
      this.connecting = false;
      if (got.length > end + 4) this.push(got.subarray(end + 4));
      s.on("data", (x) => (this.clock?.refresh(), this.push(x) || s.pause()));
      s.on("end", () => this.push(null));
      this.emit("connect");
      this.emit("ready");
      this.go?.();
    };
    s.on("data", read);
  }

  no(host) {
    return Object.assign(new Error(`connect ECONNREFUSED ${host}, mun didn't let this program reach it`), { code: "ECONNREFUSED", syscall: "connect", address: host });
  }

  _read() {
    if (!this.connecting) this.way.resume();
  }

  _write(d, enc, done) {
    this.clock?.refresh();
    if (this.connecting) this.go = () => this.way.write(d, enc, done);
    else if (this.way.writable) this.way.write(d, enc, done);
    else done();
  }

  _final(done) {
    if (this.connecting) this.go = () => this.way.end(done);
    else this.way.end(done);
  }

  _destroy(err, done) {
    this.connecting = false;
    clearTimeout(this.clock);
    this.way?.destroy();
    done(err);
  }

  setTimeout(ms, fn) {
    clearTimeout(this.clock);
    this.timeout = ms;
    if (fn) this.once("timeout", fn);
    if (ms) this.clock = setTimeout(() => this.emit("timeout"), ms).unref();
    return this;
  }

  setNoDelay() {
    return this;
  }

  setKeepAlive() {
    return this;
  }

  ref() {
    this.way.ref();
    return this;
  }

  unref() {
    this.way.unref();
    return this;
  }

  address() {
    return { address: "127.0.0.1", family: "IPv4", port: 0 };
  }
}

const sort = (args) => {
  const fn = args.findLast((x) => typeof x === "function");
  const [a, b] = args;
  return [a && typeof a === "object" ? a : { port: a, host: typeof b === "string" ? b : undefined }, fn];
};
const far = (o) => o.port !== undefined && !o.path && !o.socket && !near(o.host);

if (way) {
  net.connect = net.createConnection = function (...args) {
    const [o, fn] = sort(args);
    if (!far(o)) return direct.apply(this, args);
    const s = new Way(o);
    if (fn) s.once("connect", fn);
    return s;
  };
  const secure = tls.connect;
  tls.connect = function (...args) {
    const at = typeof args[0] === "object" ? 0 : args.findIndex((x) => x && typeof x === "object");
    const [first, fn] = sort(args);
    const o = { ...first, ...(at > 0 && args[at]) };
    if (!far(o)) return secure.apply(this, args);
    const socket = new Way(o);
    const s = secure.call(this, { ...o, socket, servername: o.servername ?? (net.isIP(o.host) ? "" : o.host) }, ...(fn ? [fn] : []));
    socket.on("error", (err) => s.destroy(err));
    for (const k of ["ref", "unref"]) {
      const own = s[k];
      s[k] = function () {
        socket[k]();
        return own.call(this);
      };
    }
    socket.once("connect", () => s.emit("connect"));
    return s;
  };
  require("node:module").syncBuiltinESMExports();
}
