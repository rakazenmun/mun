import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";

export const PASSWORD = "correct-Horse 77";
export const CODE = "481516";

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body { margin: 0; padding: 24px; font: 18px sans-serif; } input, button, textarea { font: inherit; padding: 8px; margin: 4px 0; }</style></head><body>${body}</body></html>`;

// a made-up shop with an account, for the browser agents use
export async function shop({ body = {} } = {}) {
  const hits = [];
  const ins = new Map();
  const wires = new Set();
  const said = [];
  const server = http.createServer((req, res) => {
    let sent = "";
    req.on("data", (d) => (sent += d)).on("end", () => {
      const url = new URL(req.url, "http://shop");
      hits.push({ method: req.method, url: req.url, sent, cookie: req.headers.cookie || "", agent: req.headers["user-agent"] || "" });
      const who = ins.get(/sid=(\w+)/.exec(req.headers.cookie || "")?.[1]);
      const html = (title, text, more = {}) => res.writeHead(200, { "content-type": "text/html", ...more }).end(page(title, text));
      const to = (where, more = {}) => res.writeHead(302, { location: where, ...more }).end();
      const own = body[url.pathname];
      if (own) return html("Page", typeof own === "function" ? own({ url, who, req }) : own);
      if (url.pathname === "/") return html("Shop", `<h1>Shop</h1><p>${who ? "Hello Ben" : `<a href="/login">Log in</a>`}</p>
<form action="/find"><input name="q" placeholder="Search"><button>Search</button></form>
<ul><li>Blue socks <button onclick="fetch('/api/cart', { method: 'POST', body: 'socks' }).then(() => (n.textContent = '1 in cart'))">Add to cart</button></li></ul><p id="n">Empty cart</p>
<form action="/order" method="post"><label>Address <input name="address"></label><label>Note <textarea name="note"></textarea></label><button>Place order</button></form>
<button onclick="fetch('/api/more', { method: 'POST' }).then(() => more.append('Red hat'))">Load more</button><p id="more"></p>
<button onclick="if (confirm('Delete your list?')) fetch('/api/list', { method: 'DELETE' }).then(() => (this.textContent = 'Gone'))">Delete list</button>
<a href="/list/7/delete">Remove</a> <a href="/about" target="_blank">About</a>`);
      if (url.pathname === "/login" && req.method === "POST") return new URLSearchParams(sent).get("password") === PASSWORD ? to("/code", { "set-cookie": "half=1; HttpOnly" }) : html("Log in", "<h1>Wrong password</h1>");
      if (url.pathname === "/login") return html("Log in", `<h1>Log in</h1><form method="post"><p><input name="user" placeholder="Email" id="user"></p><p><input name="password" type="password" placeholder="Password" id="password" autofocus></p><button type="button" id="eye" onclick="password.type = 'text'">Show</button> <button id="go">Log in</button></form>`);
      if (url.pathname === "/code" && req.method === "POST") {
        if (new URLSearchParams(sent).get("code") !== CODE) return html("Code", "<h1>Wrong code</h1>");
        const sid = crypto.randomBytes(12).toString("hex");
        ins.set(sid, "ben");
        return to("/account", { "set-cookie": `sid=${sid}; HttpOnly; Max-Age=999999` });
      }
      if (url.pathname === "/code") return html("Code", `<h1>Enter the code we sent you</h1><form method="post"><input name="code" id="code" autocomplete="one-time-code" autofocus><button>Go on</button></form>`);
      if (url.pathname === "/account") return who ? html("Account", `<h1>Hello Ben</h1><p>Order 12 comes on Friday</p><p>Balance 40</p><a href="/logout">Log out</a>`) : to("/login");
      if (url.pathname.startsWith("/api/")) return res.end("{}");
      html("Done", `<h1>${url.pathname}</h1><p>${[...url.searchParams].flat().join(" ").replace(/[<&]/g, "")}</p>`);
    });
  });
  server.on("upgrade", (req, s) => {
    const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    s.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`);
    wires.add(s);
    s.on("error", () => {}).on("data", (d) => {
      const n = d[1] & 127;
      const mask = d.subarray(2, 6);
      if ((d[0] & 15) === 1) said.push(Buffer.from(d.subarray(6, 6 + n).map((b, i) => b ^ mask[i % 4])).toString());
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  return {
    port, hits, said, ins,
    at: `localhost:${port}`,
    sent: () => hits.filter((h) => h.method !== "GET").map((h) => `${h.method} ${h.url} ${h.sent}`.trim()),
    close() {
      for (const s of wires) s.destroy();
      server.close();
      server.closeAllConnections();
    },
  };
}

// gives made-up names to shops on this computer, the way a company proxy would
export async function town(names) {
  const open = new Set();
  const server = http.createServer((req, res) => res.writeHead(502).end());
  server.on("connect", (req, client, head) => {
    const shop = names[req.url.replace(/:\d+$/, "")];
    if (!shop) return client.end("HTTP/1.1 502 No\r\ncontent-length: 0\r\n\r\n");
    const to = net.connect(shop.port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      to.write(head);
      client.pipe(to).pipe(client);
    });
    for (const s of [client, to]) {
      open.add(s);
      s.on("error", () => {}).on("close", () => (open.delete(s), client.destroy(), to.destroy()));
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  for (const [name, shop] of Object.entries(names)) shop.at = name;
  process.env.HTTPS_PROXY = `http://127.0.0.1:${server.address().port}`;
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close() {
      server.close();
      for (const s of open) s.destroy();
    },
  };
}
