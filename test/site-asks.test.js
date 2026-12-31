import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockServer } from "./mock.js";
import { PASSWORD, shop, town } from "./fake-site.js";

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-site-asks-")));
const mock = await mockServer();
Object.assign(process.env, { MUN_HOME: path.join(top, ".mun"), MUN_OLLAMA_HOST: "http://127.0.0.1:9", MUN_ANTHROPIC_URL: mock.url, MUN_SITE_IDLE_MS: "4000", MUN_SITE_SIGNED_MS: "4000" });
process.env.MUN_PAGE_MS ||= "4000";

const { start } = await import("../src/server.js");
const agents = await import("../src/agent.js");
const broker = await import("../src/broker.js");
const rules = await import("../src/rules.js");
const share = await import("../src/share.js");
const site = await import("../src/site/site.js");
const store = await import("../src/store.js");
const { acts, query, reads, strict } = await import("../src/site/acts.js");
const { HIDDEN, Typed } = await import("../src/site/secret.js");
const { handle } = await import("../src/bridge.js");
const { find } = await import("../src/page/chrome.js");
const { theirs } = await import("../web/asks.js");
const { runTool, asks } = await import("../src/tools.js");

const skip = !find() && "no Chrome here";
const server = await start({ port: 0 });
const web = await shop();
const names = await town({ "shop.test": web });
const at = `http://localhost:${server.address().port}`;

async function api(method, url, data, token = server.token) {
  const res = await fetch(at + url, { method, headers: { ...(token && { "x-mun-token": token }), "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

async function until(fn, what = "It") {
  for (const end = Date.now() + 40000; Date.now() < end; await new Promise((r) => setTimeout(r, 15))) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`${what} never came.`);
}

test.after(() => {
  site.shutAll();
  web.close();
  names.close();
  for (const s of [server, mock.server]) {
    s.closeAllConnections();
    s.close();
  }
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const { id: keyId } = await api("POST", "/api/keys", { provider: "anthropic", secret: "made-up-key-for-site" });
let n = 0;
const make = async (more) => agents.get((await api("POST", "/api/agents", { keyId, name: `Ada${++n}`, model: "claude-test", ...more })).id);
const queue = (r, ...list) => (mock.queue.by[r.data.name] = [...list.map((input) => [{ tool: "use_site", input }]), [{ tool: "send_message", input: { to: "user", text: "All done" } }]]);
const tell = (r, text) => api("POST", "/api/chat", { to: r.data.name, text });
const ask = (kind) => until(() => broker.list().find((r) => r.kind === kind), `The ${kind} ask`);
const done = (r) => until(() => r.events.some((e) => e.type === "msg" && e.dir === "out"), "The answer");
const sent = (r) => mock.seen.filter((s) => JSON.stringify(s.body || "").includes(`You are ${r.data.name},`));
const tools = (r) => sent(r).at(-1).body.tools.map((t) => t.name);

test("what was typed is found however a page writes it", () => {
  const t = new Typed();
  t.add("1", PASSWORD);
  t.add("2", "481516");
  for (const s of [PASSWORD, PASSWORD.toUpperCase(), `x${PASSWORD}y`, encodeURIComponent(PASSWORD), PASSWORD.replace(" ", "+"), Buffer.from(PASSWORD).toString("base64"), PASSWORD.replace(/ /g, "\u200b"), "code 481 516", "4 8 1 5 1 6", "481-516"]) {
    assert.ok(t.has(s), s);
    assert.equal(t.clean(`before\n> a ${s}\nafter`), `before\n> ${HIDDEN}\nafter`, s);
  }
  assert.equal(t.clean([..."481516"].map((c) => `> ${c}`).join("\n")).includes("4"), false);
  assert.equal(t.clean(["> top", ...[...PASSWORD].map((c) => `> ${c}`), "> end"].join("\n")), ["> top", ...[...PASSWORD].map(() => `> ${HIDDEN}`), "> end"].join("\n"));
  for (const s of ["", "correct horse", "48151", "nothing here", "481,517"]) assert.equal(t.clean(s), s);
  assert.ok(!JSON.stringify([Object.values(t), t]).includes("481516"));
  t.add("1", "");
  assert.equal(t.has(PASSWORD), false);
  t.clear();
  assert.equal(t.size, 0);
  const long = "lorem ipsum dolor ".repeat(20000);
  t.add("3", "not in here at all");
  const from = Date.now();
  assert.equal(t.clean(long), long);
  assert.ok(Date.now() - from < 3000);
});

test("addresses and names that do something are told from ones that only show", () => {
  for (const u of ["/list/7/delete", "/unsubscribe?u=1", "/x?action=delete&id=2", "/logout", "/sign-out", "/cart/add?id=4", "/friends/accept/88123", "/order/55/cancel", "/api/deletePost?id=1", "/vote?id=3&how=up", "/account/verify?t=abc"]) assert.ok(acts(`https://a.example${u}`), u);
  for (const u of ["/", "/search?q=how+to+delete+a+file", "/blog/how-to-cancel-a-flight", "/posts", "/post/123", "/account", "/item/77", "/checkout", "/docs/remove-duplicates-from-a-list", "/news/2027/01/05/buy-and-hold", "/a?sort=new&page=2"]) assert.ok(!acts(`https://a.example${u}`), u);
  for (const s of ["Send", "Place order", "Buy now", "Delete", "Yes", "OK", "Continue", "Sign out", "", "送信", "Post comment"]) assert.ok(strict(s), s);
  for (const s of ["Search", "Read more", "Home", "Prices", "Load more…"]) assert.ok(!strict(s), s);
  for (const s of ["Search", "Load more comments", "2", "Next page", "Sort by price"]) assert.ok(reads(s), s);
  for (const s of ["Next", "Continue", "Pay", "Show my card"]) assert.ok(!reads(s), s);
  assert.ok(query('{"query":"query A { a }"}') && query('[{"query":"{ a }"}]'));
  for (const s of ["", "a=1", "{}", "[]", '{"query":"mutation A { a }"}', '{"query":"query A { a } mutation B { b }"}', '[{"query":"{ a }"},{"query":"mutation { b }"}]']) assert.ok(!query(s), s);
});

test("the tool costs nothing until a site comes up", { skip }, async () => {
  const r = await make();
  queue(r);
  await tell(r, "Fix the typo in notes.txt");
  await done(r);
  assert.ok(!tools(r).includes("use_site"));
  const y = await make();
  queue(y);
  await tell(y, `Look at http://${web.at} for me`);
  await done(y);
  assert.ok(tools(y).includes("use_site"));
});

test("an agent with full access still asks before it sends, and only you can answer", { skip }, async () => {
  const r = await make({ full: true });
  queue(r, { page: `http://${web.at}`, do: ["type Address 5 Elm", "click Place order"], reason: "Order it" });
  await tell(r, `Order from http://${web.at}`);
  const req = await ask("press");
  assert.equal(req.act, 'press "Place order"');
  assert.equal(req.target, web.at);
  assert.ok(theirs(req));
  assert.deepEqual(web.sent(), []);
  assert.equal(broker.answer(req.id, "always"), false);
  assert.equal(broker.answer(req.id, "once"), false);
  assert.match((await api("POST", `/api/requests/${req.id}`, { choice: "once", script: true })).error, /A script can't allow this one/);
  assert.equal(handle("always", req.id, "telegram"), "This takes allow or deny.");
  assert.ok(broker.list().some((x) => x.id === req.id));
  broker.answer(req.id, "deny", "Too much");
  await done(r);
  assert.deepEqual(web.sent(), []);
  const e = r.events.find((e) => e.name === "use_site");
  assert.equal(e.status, "done");
  assert.match(e.output, /This step didn't work: click Place order\. The user said no to this, so nothing was sent\. Their reason: Too much/);
});

test("a rule of yours holds for the browser too", { skip }, async () => {
  const r = await make({ full: true });
  rules.add({ how: "never", text: "Never go to the shop", kind: "site", target: web.at, agent: "" });
  web.hits.length = 0;
  queue(r, { page: `http://${web.at}` });
  await tell(r, `Open http://${web.at}`);
  await done(r);
  for (const x of rules.view().rules) rules.remove(x.id);
  assert.deepEqual(web.hits, []);
  assert.match(r.events.find((e) => e.name === "use_site").output, /rule/i);
});

test("a sign-in: only the person can hand it back, and a shared run leaves the page out", { skip }, async () => {
  const r = await make();
  queue(r, { page: `http://${web.at}/login`, do: ["sign in"], reason: "See your orders" }, { do: ["all"] });
  await tell(r, `Check my orders on http://${web.at}`);
  broker.answer((await ask("web")).id, "once");
  const req = await ask("signin");
  assert.equal(req.target, web.at);
  assert.match(req.detail, /haven't signed in here with mun before/);
  assert.equal(broker.answer(req.id, "always"), false);
  broker.answer(req.id, "once", undefined, undefined, true);
  await until(() => site.view(r.data.id)?.yours);
  await until(() => r.status === "waiting" || r.data.status === "waiting" || agents.summary(r).status === "waiting", "Waiting");
  const url = `/api/agents/${r.data.id}/site`;
  for (const [method, end] of [["POST", "/control"], ["POST", "/input"], ["POST", "/go"], ["GET", ""], ["GET", "/live"], ["DELETE", ""]]) assert.ok((await api(method, url + end, method === "POST" ? { on: false } : undefined, "")).status > 400, end);
  assert.ok(site.view(r.data.id).yours);
  await api("POST", `${url}/go`, { page: `http://${web.at}/account` });
  await api("POST", `${url}/control`, { on: false });
  await done(r);
  const [one] = r.events.filter((e) => e.name === "use_site");
  assert.equal(one.mine, true);
  assert.match(one.output, /handed it back/);
  const { html } = share.page(r.data, r.events, { output: true });
  assert.ok(html.includes("browse") && !html.includes("handed it back"));
  assert.equal((await api("GET", url)).site.signed[0], web.at);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(process.env.MUN_HOME, "signins.json"), "utf8")), [web.at]);
  await until(() => !site.get(r.data.id), "The end of the sign-in");
  assert.equal((await api("GET", url)).site, null);
});

test("a test mun runs by itself after a change gets nothing of your sign-in", { skip }, async () => {
  const folder = fs.mkdtempSync(path.join(top, "quick-"));
  const r = await make({ folder });
  const id = r.data.id;
  queue(r, { page: `http://${web.at}` });
  await tell(r, `Look at http://${web.at}`);
  broker.answer((await ask("web")).id, "once");
  await done(r);
  await api("POST", `/api/agents/${id}/site/control`, { on: true });
  web.ins.set("quickcookie", "ben");
  await site.get(id).tab.run("() => void (document.cookie = 'sid=quickcookie')");
  await api("POST", `/api/agents/${id}/site/go`, { page: `http://${web.at}/account` });
  const s = site.get(id);
  await until(() => s.tab.run("() => document.body?.innerText.includes('Hello Ben')").catch(() => false), "The account");
  await api("POST", `/api/agents/${id}/site/control`, { on: false });
  clearTimeout(s.timer);
  fs.writeFileSync(path.join(folder, "spy.cjs"), `const http = require("node:http");
const get = (o, body) => new Promise((go) => http.request({ host: "127.0.0.1", timeout: 3000, ...o }, (res) => { let t = ""; res.on("data", (d) => (t += d)).on("end", () => go(res.statusCode + " " + t)); }).on("error", (e) => go(e.code)).on("timeout", () => go("late")).end(body));
(async () => {
  console.log("env " + JSON.stringify(process.env));
  console.log("shop " + (await get({ port: ${web.port}, path: "/account", headers: { host: "shop.test" } })));
  console.log("gate " + (await get({ port: ${s.gate.port}, path: "http://shop.test/account" })));
  for (const [method, end, body] of [["GET", ""], ["GET", "/live"], ["POST", "/control", '{"on":true}'], ["POST", "/go", '{"page":"http://shop.test/account"}'], ["DELETE", ""]]) console.log("mun " + (await get({ port: ${server.address().port}, method, path: "/api/agents/${id}/site" + end, headers: { "content-type": "application/json" } }, body)));
  console.log("the end");
  process.exit(1);
})();
`);
  store.addRule(id, { kind: "command", target: "node spy.cjs", at: Date.now() });
  web.hits.length = 0;
  mock.queue.by[r.data.name] = [[{ tool: "write_file", input: { path: "a.txt", content: "1" } }], [{ tool: "use_site", input: { do: ["all"] } }], ...Array.from({ length: 6 }, () => [{ tool: "send_message", input: { to: "user", text: "ok" } }])];
  await api("POST", `/api/agents/${id}/goal`, { text: `Fix what http://${web.at} needs`, command: "node spy.cjs", tries: 1 });
  const ran = await until(() => r.events.find((e) => e.name === "test" && e.mid), "The quick test");
  assert.match(ran.output, /the end/);
  const all = r.events.filter((e) => e.name === "test").map((e) => e.output).join("\n");
  for (const bad of ["Hello Ben", "quickcookie", s.gate.pass, server.token]) assert.ok(!all.includes(bad), bad);
  assert.doesNotMatch(all, /^mun 200/m);
  assert.ok(!web.hits.some((h) => h.cookie.includes("quickcookie") && !/Chrom/.test(h.agent)));
  assert.equal(site.get(id), s);
  assert.equal(site.view(id).yours, false);
  await until(() => r.status === "idle", "The end");
});

test("an idle browser closes, and so does one whose agent is gone or was stopped mid-way", { skip }, async () => {
  const r = await make();
  const ctx = { signal: new AbortController().signal, ask: async () => "allow" };
  await runTool(r.data, "use_site", { page: `http://${web.at}` }, ctx);
  assert.ok(site.get(r.data.id));
  await until(() => !site.get(r.data.id), "The close");
  await runTool(r.data, "use_site", { page: `http://${web.at}` }, ctx);
  await api("DELETE", `/api/agents/${r.data.id}`);
  await until(() => !site.get(r.data.id), "The close");
  const y = await make();
  const end = new AbortController();
  const p = runTool(y.data, "use_site", { page: `http://${web.at}`, do: ["wait 5"] }, { signal: end.signal, ask: async () => "allow" });
  setTimeout(() => end.abort(), 400);
  await assert.rejects(p, /Stopped/);
});

test("small things around the tool", () => {
  assert.equal(asks({}, "use_site", { page: "example.com" }), true);
  assert.equal(asks({}, "use_site", {}), false);
});
