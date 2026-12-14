export default function (mun) {
  mun.page({
    id: "log",
    title: "Chat Log",
    async render(el) {
      el.innerHTML = `<div class="head"><div><h1>Chat Log</h1><div class="sub">Every chat message, saved by day.</div></div></div><div class="chat-log"><div class="days"></div><div class="day md"></div></div>`;
      const { days } = await mun.call("GET", "days");
      const list = el.querySelector(".days");
      const show = async (d) => {
        list.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.d === d));
        const { text } = await mun.call("GET", `day?d=${d}`);
        el.querySelector(".day").innerHTML = mun.md(text || "Nothing saved that day.");
      };
      list.innerHTML = days.length ? days.map((d) => `<button data-d="${d}">${d}</button>`).join("") : `<p class="muted">Nothing saved yet.</p>`;
      list.onclick = (ev) => ev.target.dataset.d && show(ev.target.dataset.d);
      if (days[0]) show(days[0]);
    },
  });
}
