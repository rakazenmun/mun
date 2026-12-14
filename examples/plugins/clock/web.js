export default function (mun) {
  mun.command({
    title: "Show the time",
    run: () => mun.toast(new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })),
  });
}
