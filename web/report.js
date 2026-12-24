const token = document.querySelector('meta[name="mun-token"]').content;

export function listen(open, close) {
  const show = (ev) => {
    if (!ev.isTrusted) return;
    if (ev.type === "keydown" && (ev.key !== "Enter" || !document.querySelector(".pal-row.on[data-report]"))) return;
    if (ev.type === "click" && !ev.target.closest("[data-report]")) return;
    if (ev.target.closest(".pal")) ev.stopImmediatePropagation(), ev.preventDefault();
    open(`<iframe class="report-frame" title="Report a Problem" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="/report?token=${token}"></iframe>`, "Report a Problem");
    document.querySelector(".report-frame").onload = (e) => e.target.focus();
  };
  document.addEventListener("click", show, true);
  document.addEventListener("keydown", show, true);
  window.addEventListener("message", (ev) => {
    if (ev.data === "close-report" && ev.source === document.querySelector(".report-frame")?.contentWindow) close();
  });
}

const told = (err) => fetch("/api/oops", { method: "POST", headers: { "x-mun-token": token, "content-type": "application/json" }, body: JSON.stringify({ name: err?.name, message: err?.message, stack: err?.stack }) }).catch(() => {});

window.addEventListener("error", (ev) => ev.error && told(ev.error));
window.addEventListener("unhandledrejection", (ev) => told(ev.reason));
