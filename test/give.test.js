import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const user = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mun-give-")));
process.env.HOME = process.env.USERPROFILE = user;
process.env.MUN_HOME = path.join(user, ".mun");
const store = await import("../src/store.js");
const { start } = await import("../src/server.js");
const server = await start({ port: 0, quiet: true });
const base = `http://127.0.0.1:${server.address().port}`;
const head = { "x-mun-token": server.token, "content-type": "application/json" };
const api = async (method, url, body) => (await fetch(base + url, { method, headers: head, body: body && JSON.stringify(body) })).json();
const { pass } = await api("GET", "/api/state");
const work = path.join(user, "bakery");
const shop = path.join(user, "shop");
const zip = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from(Array.from({ length: 300000 }, (_, i) => (i * 7) % 256))]);
fs.mkdirSync(path.join(work, "out", "deep"), { recursive: true });
fs.mkdirSync(shop);
fs.writeFileSync(path.join(work, "out", "site.zip"), zip);
fs.writeFileSync(path.join(work, "out", "deep", "my menü (1).pdf"), "%PDF-1.4");
fs.writeFileSync(path.join(work, "page.html"), "<script>1</script>");
fs.writeFileSync(path.join(work, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
fs.writeFileSync(path.join(work, "empty.bin"), "");
fs.writeFileSync(path.join(shop, "a.txt"), "shop");
fs.writeFileSync(path.join(user, "secret.zip"), "no");
const ada = store.addAgent({ name: "Ada", keyId: "test", model: "mun-test", folder: work });
const key = await api("POST", "/api/keys", { provider: "anthropic", secret: "made-up-key-1" });
const made = await api("POST", "/api/agents", { keyId: key.id, name: "Bo", model: "mun-test", folder: work });
assert.ok(made.id, made.error);
const url = (id, p, more = "") => `${base}/api/agents/${id}/file?path=${encodeURIComponent(p)}&files=${pass}${more}`;

test.after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(user, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("a zip an agent made comes out whole, with its name", async () => {
  const r = await fetch(url(ada.id, "out/site.zip", "&save=1"));
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), zip);
  assert.equal(r.headers.get("content-disposition"), `attachment; filename="site.zip"; filename*=UTF-8''site.zip`);
  assert.equal(r.headers.get("content-length"), String(zip.length));
  const odd = await fetch(url(ada.id, "out/deep/my menü (1).pdf", "&save=1"));
  assert.equal(odd.headers.get("content-disposition"), `attachment; filename="my men_ (1).pdf"; filename*=UTF-8''my%20men%C3%BC%20%281%29.pdf`);
  assert.equal(odd.headers.get("content-type"), "application/octet-stream");
  assert.equal((await fetch(url(ada.id, "empty.bin", "&save=1"))).headers.get("content-length"), "0");
});

test("a zip sent in the chat downloads too", async () => {
  const f = await api("POST", "/api/uploads", { name: "old site.zip", type: "application/zip", data: zip.toString("base64") });
  const r = await fetch(`${base}/api/uploads/${f.id}?files=${pass}&save=1`);
  assert.match(r.headers.get("content-disposition"), /^attachment; filename="old site\.zip"/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), zip);
  assert.equal((await fetch(`${base}/api/uploads/${f.id}?files=${pass}`, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(`${base}/api/uploads/nope?files=${pass}`, { method: "HEAD" })).status, 404);
});

test("only pictures and PDFs open as what they are, and none of them can run", async () => {
  for (const [p, type] of [["logo.svg", "image/svg+xml"], ["out/deep/my menü (1).pdf", "application/pdf"], ["page.html", "application/octet-stream"], ["out/site.zip", "application/octet-stream"]]) {
    const r = await fetch(url(ada.id, p));
    assert.equal(r.headers.get("content-type"), type, p);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy"), /^default-src 'none';.*; sandbox$/);
    await r.arrayBuffer();
  }
});

test("nothing outside the agent's folder comes out", async () => {
  const paths = ["../secret.zip", path.join(user, "secret.zip"), "out/../../secret.zip", "~/secret.zip", "", ".", "out", "gone.zip", "..", "\0"];
  if (process.platform !== "win32") {
    fs.symlinkSync(path.join(user, "secret.zip"), path.join(work, "link.zip"));
    fs.symlinkSync(user, path.join(work, "up"));
    fs.symlinkSync("/dev/zero", path.join(work, "zero.zip"));
    paths.push("link.zip", "up/secret.zip", "zero.zip");
  }
  for (const p of paths) assert.equal((await fetch(url(ada.id, p, "&save=1"))).status, 404, JSON.stringify(p));
  for (const [p] of Object.entries((await api("POST", `/api/agents/${made.id}/named`, { names: paths })).files).filter(([, at]) => at)) assert.fail(p);
  assert.equal((await fetch(url("nobody", "out/site.zip"))).status, 404);
  assert.equal((await fetch(`${base}/api/agents/${ada.id}/file?path=out/site.zip`)).status, 401);
  assert.equal((await fetch(`${base}/api/agents/${ada.id}/file?path=out/site.zip&files=nope`)).status, 401);
});

test("names an agent writes are matched to its files", async () => {
  const names = ["site.zip", "./out/site.zip", "sandbox:/mnt/data/site.zip", path.join(work, "out", "site.zip"), "out/deep/my%20men%C3%BC%20(1).pdf", "nope.zip", "x".repeat(2000)];
  const { files } = await api("POST", `/api/agents/${made.id}/named`, { names });
  assert.deepEqual(files, { "site.zip": "out/site.zip", "./out/site.zip": "out/site.zip", "sandbox:/mnt/data/site.zip": "out/site.zip", [names[3]]: "out/site.zip", [names[4]]: "out/deep/my menü (1).pdf", "nope.zip": "" });
});

test("with more than one folder, each name leads to its own", async () => {
  await api("POST", `/api/agents/${made.id}/folders`, { folder: shop });
  const { files } = await api("POST", `/api/agents/${made.id}/named`, { names: ["shop:a.txt", "shop:/a.txt", "a.txt", "site.zip", path.join(shop, "a.txt")] });
  assert.deepEqual(files, { "shop:a.txt": "shop:/a.txt", "shop:/a.txt": "shop:/a.txt", "a.txt": "shop:/a.txt", "site.zip": "bakery:/out/site.zip", [path.join(shop, "a.txt")]: "shop:/a.txt" });
  assert.equal(await (await fetch(url(made.id, "shop:/a.txt"))).text(), "shop");
  assert.equal((await fetch(url(made.id, "shop:../secret.zip"))).status, 404);
});

test("the PDF page is cut off from mun", async () => {
  const r = await fetch(`${base}/pdf/index.html`);
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /sandbox allow-scripts$/);
  assert.doesNotMatch(csp, /connect-src|allow-same-origin/);
  const lib = await fetch(`${base}/pdf/lib/pdfjs.mjs`);
  assert.equal(lib.status, 200);
  assert.equal(lib.headers.get("access-control-allow-origin"), "*");
  for (const p of ["/pdf/lib/../../package.json", "/pdf/lib/pdfjs.d.mts", "/pdf/lib/index.mjs"]) assert.equal((await fetch(base + p)).status, 404, p);
});
