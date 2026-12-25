export const link = (page) => {
  const s = String(page ?? "").trim();
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(:\d+)?(?=[/?#]|$)/i.test(s) ? `http://${s}` : /^:\d+/.test(s) ? `http://localhost${s}` : s;
};
export const isUrl = (page) => /^https?:\/\//i.test(link(page));

export const viewPage = {
  name: "view_page",
  description: "Open a web page you made and see what it shows, so you can find and fix what's wrong before you say it's done. page is an .html file in your folder, or the address of a server you started, like http://localhost:5173. Leave it out to go on with the open page. You get the page's text, a number for each thing to click or type in, and its errors. do is a list of steps to take on it, like [\"type 2 Buy milk\", \"press Enter\", \"click 3\"]. There's also select 4 Large, hover 5, scroll down, wait 2, back and more, and after steps you only get what changed. picture adds a screenshot, which costs more, so only ask for one to check how it looks. width is the window's width, like 390 for a phone.",
  params: { type: "object", properties: { page: { type: "string" }, do: { type: "array", items: { type: "string" } }, picture: { type: "boolean" }, width: { type: "number" }, reason: { type: "string" } } },
};
