import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let release = {};
let busy = false;
let yml = "";
const server = http.createServer((req, res) => {
  if (req.url === "/latest/latest/download/latest-mac.yml") return res.end(yml);
  if (busy) return res.writeHead(403).end(JSON.stringify({ message: "API rate limit exceeded" }));
  res.end(JSON.stringify(release));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
process.env.MUN_RELEASES_URL = `http://127.0.0.1:${server.address().port}/latest`;
const { newer, latest } = await import("../src/release.js");
test.after(() => server.close());

test("compares versions", () => {
  assert.equal(newer("v0.2.0", "0.1.0"), true);
  assert.equal(newer("v0.1.10", "0.1.9"), true);
  assert.equal(newer("v0.1.0", "0.1.0"), false);
  assert.equal(newer("v0.0.9", "0.1.0"), false);
  assert.equal(newer("1.0.0", "0.9.9"), true);
});

test("finds a newer release and the dmg for this chip", async () => {
  release = {
    tag_name: "v0.2.0",
    html_url: "https://github.com/rakazenmun/mun/releases/tag/v0.2.0",
    assets: [
      { name: "mun-0.2.0-win-x64.exe", browser_download_url: "https://x/win.exe" },
      { name: "mun-0.2.0-mac-x64.dmg", browser_download_url: "https://x/intel.dmg" },
      { name: "mun-0.2.0-mac-arm64.dmg", browser_download_url: "https://x/arm.dmg" },
    ],
  };
  assert.deepEqual(await latest("0.1.0", "arm64"), { version: "0.2.0", url: "https://x/arm.dmg", page: release.html_url });
  assert.equal((await latest("0.1.0", "x64")).url, "https://x/intel.dmg");
  assert.equal(await latest("0.2.0", "arm64"), null);
  release = { ...release, prerelease: true };
  assert.equal(await latest("0.1.0", "arm64"), null);
  release = { tag_name: "v0.3.0", html_url: "https://x/page", assets: [] };
  assert.equal((await latest("0.1.0")).url, "https://x/page");
});

test("finds a newer release when GitHub has answered too often for this address", async (t) => {
  busy = true;
  t.after(() => (busy = false));
  yml = "version: 0.2.7\nfiles:\n  - url: mun-0.2.7-mac-x64.dmg\n    size: 1\n  - url: mun-0.2.7-mac-arm64.dmg\n    size: 1\npath: mun-0.2.7-mac-x64.dmg\n";
  const at = process.env.MUN_RELEASES_URL;
  assert.deepEqual(await latest("0.2.6", "arm64"), { version: "0.2.7", url: `${at}/download/v0.2.7/mun-0.2.7-mac-arm64.dmg`, page: `${at}/tag/v0.2.7` });
  assert.equal(await latest("0.2.7", "arm64"), null);
  yml = "nothing here";
  assert.equal(await latest("0.2.6", "arm64"), null);
});
