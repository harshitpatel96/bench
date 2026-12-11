// fetch wrappers for /api/. Writes carry X-Bench: 1. Errors throw ApiError with the server's message.

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function call(method, url, body) {
  const init = { method, headers: {} };
  if (method !== "GET") {
    init.headers["X-Bench"] = "1";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(url, init);
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `${method} ${url}: HTTP ${res.status}`, data);
  return data;
}

const q = encodeURIComponent;
const parts = (ref) => ref.split("/").map(q).join("/");

export const api = {
  results: () => call("GET", "/api/results"),
  report: (ref) => call("GET", `/api/results/${parts(ref)}`),
  run: (ref, key) => call("GET", `/api/results/${parts(ref)}/runs/${parts(key)}`),
  root: () => call("GET", "/api/root"),
  file: (ref, key, name) => call("GET", `/api/results/${parts(ref)}/file?key=${q(key)}&name=${q(name)}`),
  live: () => call("GET", "/api/live"),
  benchmarks: () => call("GET", "/api/benchmarks"),
  benchmark: (id) => call("GET", `/api/benchmarks/${parts(id)}`),
  harnesses: () => call("GET", "/api/harnesses"),
  models: (h) => call("GET", `/api/models/${q(h)}`),
  agents: (h) => call("GET", `/api/agents/${q(h)}`),
  experiments: () => call("GET", "/api/experiments"),
  experimentFile: (path) => call("GET", `/api/experiments/file?path=${q(path)}`),
  render: (doc) => call("POST", "/api/experiments/render", { doc }),
  /** body: { text, selectors?, include_disabled?, parallel? } → validation with errors, warnings, and revision. */
  validate: (body) => call("POST", "/api/experiments/validate", body),
  save: (path, text, create = false) => call("PUT", "/api/experiments/file", { path, text, ...(create ? { create: true } : {}) }),
  launch: (body) => call("POST", "/api/launch", body),
  cancel: (ref) => call("POST", "/api/launch/cancel", { ref }),
};
