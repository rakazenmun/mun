import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mun-team-"));
process.env.MUN_TEST_MODEL = "1";
process.env.MUN_HOME = home;
process.env.MUN_OLLAMA_HOST = "http://127.0.0.1:9";
const { start } = await import("../src/server.js");
const store = await import("../src/store.js");
const { freeLine } = await import("../web/asks.js");
const server = await start({ port: 0 });
const base = `http://localhost:${server.address().port}`;
const token = server.token;

async function api(method, url, data) {
  const res = await fetch(base + url, { method, headers: { "x-mun-token": token, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
  return res.json();
}

test.after(() => server.close());

test("ready-made teams ship with the app", async () => {
  const { teams } = await api("GET", "/api/state");
  assert.deepEqual(teams.map((t) => t.name), ["Dev Team", "Research Team", "Local Team", "Writing Team", "Local Writing Team"]);
  assert.ok(teams.every((t) => t.agents.length && t.agents.every((a) => a.provider && a.model && a.role)));
});

test("a team goes in the empty project, then a new one, with its rules and no keys", async () => {
  const { teams } = await api("GET", "/api/state");
  const key = await api("POST", "/api/keys", { provider: "anthropic", label: "mine", secret: "sk-ant-secret-123456" });
  const dev = teams.find((t) => t.name === "Dev Team");
  const first = await api("POST", "/api/teams", { team: { ...dev, agents: [{ ...dev.agents[0], name: "Planner" }, { ...dev.agents[1], name: "Builder" }, { ...dev.agents[2], name: "Checker" }] }, keyId: key.id });
  assert.deepEqual([first.project, first.agents.map((a) => a.name)], ["main", ["Planner", "Builder", "Checker"]]);
  assert.equal(first.agents[0].lead, true);

  await api("PATCH", `/api/agents/${first.agents[1].id}`, { full: true, plan: true, keyId: key.id, model: "claude-sonnet-5-5" });
  store.addRule(first.agents[0].id, { kind: "command", target: "npm test", at: 1 });
  const file = await api("GET", "/api/projects/main/team");
  assert.equal(JSON.stringify(file).includes("sk-ant"), false);
  assert.equal(JSON.stringify(file).includes(home), false);
  const builder = file.agents.find((a) => a.name === "Builder");
  assert.deepEqual([builder.provider, builder.model, builder.full, builder.plan], ["anthropic", "claude-sonnet-5-5", true, true]);
  assert.deepEqual(file.agents[0].allow, [{ kind: "command", target: "npm test" }]);

  assert.match((await api("POST", "/api/teams", { team: "not json", keyId: "test" })).error, /isn't a mun team file/);
  assert.match((await api("POST", "/api/teams", { team: { ...file, agents: [file.agents[0], file.agents[0]] }, keyId: "test" })).error, /two agents called Planner/);
  const other = { ...file, agents: file.agents.map((a) => (a.name === "Builder" ? a : { ...a, provider: "openai", model: "gpt-5" })) };
  assert.match((await api("POST", "/api/teams", { team: other, keyId: key.id })).error, /Pick a model/);
  const checked = await api("POST", "/api/teams", { check: true, team: JSON.stringify(file) });
  assert.equal(checked.agents.length, 3);
  assert.equal((await api("GET", "/api/state")).projects.length, 1);

  const again = await api("POST", "/api/teams", { team: JSON.stringify(other), keyId: key.id, model: "claude-haiku-5-5" });
  const { projects, agents } = await api("GET", "/api/state");
  assert.equal(projects.find((p) => p.id === again.project).name, "Main 2");
  const mine = agents.filter((a) => a.project === again.project);
  assert.deepEqual(mine.map((a) => [a.name, a.model, a.keyId]), [["Planner", "claude-haiku-5-5", key.id], ["Builder", "claude-sonnet-5-5", key.id], ["Checker", "claude-haiku-5-5", key.id]]);
  assert.equal(mine[1].full, true);
  assert.deepEqual(store.rulesFor(mine[0].id).map((r) => r.target), ["npm test"]);
});

test("the add sheet gets every rule a team file carries, in plain words", async () => {
  const kinds = ["web", "command", "mcp", "plugin", "open", "helper", "path", "text"];
  const allow = kinds.map((kind) => ({ kind, target: `${kind}-target` }));
  const team = await api("POST", "/api/teams", { check: true, team: JSON.stringify({ mun: 1, name: "Mail", agents: [{ name: "Ann", role: "Sort mail\nThen send it out", allow }] }) });
  assert.equal(team.agents[0].role, "Sort mail\nThen send it out");
  assert.deepEqual(team.agents[0].allow.map(freeLine), [
    ["Read from and send data to", "web-target"],
    ["Run this on your computer", "command-target"],
    ["Use the tool", "mcp-target"],
    ["Use the tool", "plugin-target"],
    ["Open links in your browser to", "open-target"],
    ["Make more agents", ""],
  ]);
});

test("a team that can't be made whole isn't made at all", async () => {
  const s = () => api("GET", "/api/state").then(({ agents, projects }) => [agents.length, projects.length]);
  const was = await s();
  const one = { role: "", provider: "test", model: "mun-test" };
  for (const name of ["user", "Everyone", "mun"]) assert.match((await api("POST", "/api/teams", { keyId: "test", team: { mun: 1, name: "T", agents: [{ ...one, name: "Ada" }, { ...one, name }] } })).error, new RegExp(`called ${name}`, "i"));
  assert.match((await api("POST", "/api/teams", { keyId: "test", team: { mun: 1, name: "T", agents: [{ ...one, name: "Ada" }, { ...one, name: "Bob", model: "" }] } })).error, /Pick a model/);
  assert.deepEqual(await s(), was);
});
