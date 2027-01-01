const length = (h) => (Number(h.get("retry-after-ms")) || 0) / 1000 || (isNaN(h.get("retry-after")) ? (Date.parse(h.get("retry-after")) - Date.now()) / 1000 : Number(h.get("retry-after"))) || 0;

// the library sleeps as long as it's told to, and the agent said working for hours with nothing to see. mun shows a long wait itself
export function patient(res) {
  if (res.ok || length(res.headers) <= 5) return res;
  const headers = new Headers(res.headers);
  headers.set("x-should-retry", "false");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
