// runs in the page
// what a page sends over an open line waits for mun's word first
export const hold = (name) => {
  const tell = globalThis[name];
  delete globalThis[name];
  for (const k of ["WebSocketStream", "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection"]) delete globalThis[k];
  if (!tell || !globalThis.WebSocket) return;
  const { apply } = Reflect;
  const real = WebSocket.prototype.send;
  const held = new Map();
  let n = 0;
  WebSocket.prototype.send = function send(data) {
    if (this.readyState !== 1) return apply(real, this, [data]);
    const it = ArrayBuffer.isView(data) ? data.slice?.() || new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) : data instanceof ArrayBuffer ? data.slice(0) : typeof data === "object" && data instanceof Blob ? data : String(data);
    held.set(++n, [this, it]);
    tell(JSON.stringify({ n, url: this.url, ...(typeof it === "string" ? { body: it.slice(0, 20000) } : { raw: true, body: it.size === undefined ? [...new Uint8Array(it.buffer || it).slice(0, 6)].map((b) => String.fromCharCode(103 + (b >> 4), 103 + (b & 15))).join("") : "blob" }) }));
  };
  addEventListener(name, (ev) => {
    const [n, yes] = ev.detail;
    const [to, it] = held.get(n) || [];
    held.delete(n);
    if (yes && to) apply(real, to, [it]);
  });
};

// a page says these all the time, whatever you press
const chatter = /"(type|t|op|event|action|method|cmd|kind|name)"\s*:\s*"[^"]*(typing|ping|pong|heart ?beat|presence|\back\b|seen|subscribe|focus|blur|cursor|selection|viewport|metric|telemetry|analytics|track)[^"]*"/i;
export const beat = (body) => body.length < 3 || chatter.test(body);
