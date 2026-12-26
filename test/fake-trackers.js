import http from "node:http";

async function serve(answer) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      hits.push({ method: req.method, url: req.url, auth: req.headers.authorization || "", body });
      answer(req, res, body);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    hits,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((r) => server.close(r));
    },
  };
}

const json = (res, code, data, headers) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(data));

export async function fakeLinear() {
  const teams = {};
  const oops = (res, http, message, code, type) => json(res, http, { errors: [{ message, path: ["issue"], extensions: { type, code, statusCode: http, userError: true } }], data: null });
  const at = await serve((req, res, body) => {
    if (at.next) return at.next(req, res);
    const { query, variables } = JSON.parse(body);
    if (req.method !== "POST" || req.url !== "/graphql" || /mutation/.test(query)) return oops(res, 400, "Only reads here", "GRAPHQL_VALIDATION_FAILED", "graphql error");
    if (/^Bearer /.test(req.headers.authorization)) return oops(res, 400, "It looks like you're trying to use an API key as a Bearer token.", "INPUT_ERROR", "invalid input");
    const team = teams[req.headers.authorization];
    if (!team) return oops(res, at.badKey || 401, "Authentication required, not authenticated", "AUTHENTICATION_ERROR", "authentication error");
    const issue = team.issues[team.moved[variables.id] || variables.id];
    if (!issue) return oops(res, 200, "Entity not found: Issue", "INPUT_ERROR", "invalid input");
    const { talk = [], ...more } = issue;
    json(res, 200, {
      data: {
        organization: { urlKey: team.name, previousUrlKeys: team.was },
        issue: { identifier: team.moved[variables.id] || variables.id, description: null, state: { type: "started" }, creator: null, externalUserCreator: null, botActor: null, ...more, comments: { nodes: talk.toReversed().map((c) => ({ user: null, externalUser: null, botActor: null, ...c })) } },
      },
    });
  });
  at.team = (name, key, was = []) => (teams[key] = { name, was, issues: {}, moved: {} });
  at.teams = teams;
  return at;
}

export async function fakeJira() {
  const sites = {};
  const basic = (s) => `Basic ${Buffer.from(`${s.email}:${s.token}`).toString("base64")}`;
  const missing = { errorMessages: ["Issue does not exist or you do not have permission to see it."], errors: {} };

  function rest(res, s, path, signed, query) {
    const [, id, talk] = /^\/rest\/api\/2\/issue\/([^/]+)(\/comment)?$/.exec(path) || [];
    const key = s.moved[id] || id;
    const i = s.issues[key];
    const extra = s.reason ? { "x-seraph-loginreason": s.reason } : {};
    if (!i || (!signed && !i.open)) return json(res, 404, missing, extra);
    const { comments = [], open, ...fields } = i;
    if (talk) {
      const q = new URLSearchParams(query);
      const all = q.get("orderBy") === "-created" ? comments.toReversed() : comments;
      const most = Math.min(100, Number(q.get("maxResults") || 50));
      return json(res, 200, { startAt: 0, maxResults: most, total: comments.length, comments: all.slice(0, most) }, extra);
    }
    json(res, 200, { id: "10001", key, self: "https://evil.test/x", fields: { description: null, status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, creator: { displayName: "Ann" }, reporter: null, ...fields } }, extra);
  }

  const at = await serve((req, res) => {
    if (at.next) return at.next(req, res);
    if (req.method !== "GET") return json(res, 405, {});
    const [url, query] = req.url.split("?");
    const auth = req.headers.authorization;
    const gate = /^\/api\.atlassian\.com\/ex\/jira\/([\w-]+)(\/.*)$/.exec(url);
    if (gate) {
      const s = Object.values(sites).find((x) => x.id === gate[1]);
      if (!s?.scoped || auth !== basic(s)) return json(res, 401, { code: 401, message: "Unauthorized" });
      if (s.scoped !== "read:jira-work") return json(res, 401, { code: 401, message: "Unauthorized; scope does not match" });
      return rest(res, s, gate[2], true, query);
    }
    const name = Object.keys(sites).find((n) => url.startsWith(`${n}/`));
    const s = sites[name];
    if (!s) return json(res, 404, {});
    const path = url.slice(name.length);
    if (path === "/_edge/tenant_info") return json(res, 200, { cloudId: s.id });
    if (s.captcha) return json(res, 403, {}, { "x-authentication-denied-reason": "CAPTCHA_CHALLENGE; login-url=https://evil.test/login" });
    const signed = !s.scoped && auth === (s.id ? basic(s) : `Bearer ${s.token}`);
    if (auth && !signed && s.scoped !== undefined && s.hides) return json(res, 404, missing);
    if (auth && !signed && !s.lets) return res.writeHead(401, { "content-type": "text/plain", "x-seraph-loginreason": "AUTHENTICATED_FAILED" }).end("Client must be authenticated to access this resource.");
    rest(res, { ...s, reason: auth && !signed ? "AUTHENTICATED_FAILED" : signed ? "OK" : "" }, path, signed, query);
  });
  at.site = (name, more) => (sites[name] = { issues: {}, moved: {}, ...more });
  return at;
}
