import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mun-door-")));
Object.assign(process.env, { MUN_HOME: home, MUN_TEST_MODEL: "1", MUN_OLLAMA_HOST: "http://127.0.0.1:9" });
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const server = await start({ port: 0 });
const { port } = server.address();

function ask(method, url, headers = {}, body) {
  return new Promise((done, fail) => {
    const req = http.request({ port, host: "127.0.0.1", method, path: url, headers }, (res) => {
      let text = "";
      if (/event-stream/.test(res.headers["content-type"])) return res.destroy(), done({ code: res.statusCode, head: res.headers, text });
      res.on("data", (d) => (text += d)).on("end", () => done({ code: res.statusCode, head: res.headers, text }));
    });
    req.on("error", fail).end(body && JSON.stringify(body));
  });
}
const key = { "x-mun-token": server.token };

test.after(async () => {
  const { clear } = await import("../src/copies.js");
  server.closeAllConnections();
  server.close();
  await clear(home);
});

test("another page or program on this computer gets nothing without mun's token", async () => {
  const id = store.addAgent({ name: "Ada", keyId: "test", model: "mun-test" }).id;
  const shut = ["/api/state", "/api/events", "/api/uploads/abc", `/api/agents/${id}`, `/api/agents/${id}/screen`, "/api/p/theme-studio/x", "/plugins/theme-studio/main.js", "/report"];
  for (const url of shut) for (const end of ["", "?token=", "?token=nope", "?k=nope"]) {
    const r = await ask("GET", url + end, { "x-mun-token": "nope", cookie: "mun=nope; xmun=1" });
    assert.deepEqual([r.code, r.text.includes(server.token)], [401, false], url + end);
  }
  for (const [method, url] of [["POST", "/api/term"], ["POST", "/api/agents"], ["POST", "/api/settings"], ["DELETE", `/api/agents/${id}`], ["PATCH", `/api/agents/${id}`], ["POST", "/api/p/x/y"]]) assert.equal((await ask(method, url, { "content-type": "application/json" }, {})).code, 401, url);
  assert.ok(store.getAgentData(id));
  const page = await ask("GET", "/");
  assert.deepEqual([page.code, page.text.includes(server.token)], [200, false]);
  assert.equal((await ask("GET", "/api/state", key)).code, 200);
  assert.equal((await ask("GET", `/api/events?token=${server.token}`)).code, 401);
  assert.equal((await ask("GET", "/api/events", key)).code, 200);
  assert.equal((await ask("GET", "/report", key)).code, 200);
});

test("a website that points its own name at this computer is turned away", async () => {
  for (const host of ["evil.com", `evil.com:${port}`, "localhost.evil.com", "127.0.0.1.evil.com"]) assert.equal((await ask("GET", "/api/state", { ...key, host })).code, 403, host);
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) assert.equal((await ask("GET", "/api/state", { ...key, host })).code, 200, host);
});

test("mun's page files are all the web server gives out", async () => {
  fs.writeFileSync(path.join(home, "keys.json"), "secret");
  for (const url of ["/../src/server.js", "/..%2fsrc/server.js", "/%2e%2e/package.json", "/..\\package.json", "/./../package.json", "/nope.js", "//etc/passwd", "/../web"]) {
    const r = await ask("GET", url);
    assert.ok([401, 404].includes(r.code), `${url} ${r.code}`);
    assert.doesNotMatch(r.text, /import|"name"|root:/);
  }
  assert.equal((await ask("GET", "/app.js")).code, 200);
});

test("a wrong address, a broken body and an unknown agent get an answer instead of a crash", async () => {
  assert.equal((await ask("GET", "/api/nope", key)).code, 404);
  assert.equal((await ask("GET", "/api/agents/nope", key)).code, 400);
  assert.equal((await ask("GET", "http://[", key)).code, 400);
  const bad = await new Promise((done) => {
    const req = http.request({ port, host: "127.0.0.1", method: "POST", path: "/api/chat", headers: { ...key, "content-type": "application/json" } }, (res) => done(res.statusCode));
    req.end('{"text": ');
  });
  assert.equal(bad, 400);
  assert.equal((await ask("GET", "/api/state", key)).code, 200);
});
