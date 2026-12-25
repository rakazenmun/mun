export class HttpError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

function join(base, path, query) {
  const url = new URL(path, base);
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const v of value) url.searchParams.append(key, v);
    } else {
      url.searchParams.set(key, value);
    }
  }
  return url.href;
}

export class Client {
  constructor({ base, fetch, token = "", log = () => {} }) {
    this.base = base;
    this.fetch = fetch;
    this.token = token;
    this.log = log;
    this.sent = 0;
  }

  headers(extra) {
    const out = { accept: "application/json", ...extra };
    if (this.token) out.authorization = `Bearer ${this.token}`;
    return out;
  }

  async request(method, path, { query, body, headers } = {}) {
    const url = join(this.base, path, query);
    const init = { method, headers: this.headers(headers) };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers["content-type"] = "application/json";
    }
    this.sent++;
    this.log(`${method} ${url}`);
    const res = await this.fetch(url, init);
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (res.status >= 400) {
      throw new HttpError(res.status, data);
    }
    return data;
  }

  get(path, query) {
    return this.request("GET", path, { query });
  }

  post(path, body) {
    return this.request("POST", path, { body });
  }

  async all(path, query = {}) {
    const out = [];
    let page = 1;
    while (true) {
      const got = await this.get(path, { ...query, page });
      out.push(...got.items);
      if (!got.next) return out;
      page = got.next;
    }
  }
}
