// fetch wrappers for /api/. A project's endpoints go under /api/p/<id>/ (apiBase), the project list
// under /api/projects. Writes carry X-Bench: 1. Errors throw ApiError with the server's message.
import { apiBase } from "./project.js";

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
  projects: () => call("GET", "/api/projects"),
  /** body: { path } → what Add would do: root found or not, default name, files init would create, problems. */
  projectPreview: (body) => call("POST", "/api/projects/preview", body),
  /** body: { path, name, create } → the added project. */
  projectAdd: (body) => call("POST", "/api/projects/add", body),
  projectRemove: (id) => call("POST", "/api/projects/remove", { id }),
  results: () => call("GET", `${apiBase()}/results`),
  report: (ref) => call("GET", `${apiBase()}/results/${parts(ref)}`),
  /** The snapshot of an experiment run as an editable document: { text, selectors, include_disabled, parallel, source }. */
  editable: (ref) => call("GET", `${apiBase()}/results/${parts(ref)}/editable`),
  run: (ref, key) => call("GET", `${apiBase()}/results/${parts(ref)}/runs/${parts(key)}`),
  root: () => call("GET", `${apiBase()}/root`),
  file: (ref, key, name) => call("GET", `${apiBase()}/results/${parts(ref)}/file?key=${q(key)}&name=${q(name)}`),
  live: () => call("GET", `${apiBase()}/live`),
  benchmarks: () => call("GET", `${apiBase()}/benchmarks`),
  benchmark: (id) => call("GET", `${apiBase()}/benchmarks/${parts(id)}`),
  harnesses: () => call("GET", `${apiBase()}/harnesses`),
  models: (h) => call("GET", `${apiBase()}/models/${q(h)}`),
  agents: (h) => call("GET", `${apiBase()}/agents/${q(h)}`),
  experiments: () => call("GET", `${apiBase()}/experiments`),
  experimentFile: (path) => call("GET", `${apiBase()}/experiments/file?path=${q(path)}`),
  render: (doc) => call("POST", `${apiBase()}/experiments/render`, { doc }),
  /** body: { text, selectors?, include_disabled?, parallel? } → validation with errors, warnings, and revision. */
  validate: (body) => call("POST", `${apiBase()}/experiments/validate`, body),
  save: (path, text, create = false) => call("PUT", `${apiBase()}/experiments/file`, { path, text, ...(create ? { create: true } : {}) }),
  launch: (body) => call("POST", `${apiBase()}/launch`, body),
  cancel: (ref) => call("POST", `${apiBase()}/launch/cancel`, { ref }),
  // Logs, retention, and the pre-flight model check (docs/design/logs-usage.md).
  /** The Experiment page rows of one experiment: its experiment runs by date, with logs size and retention. */
  experimentRuns: (name) => call("GET", `${apiBase()}/experiments/${q(name)}/runs`),
  /** Logs of one experiment run: { logs_bytes, retention_days, logs_until, logs_deleted, runs: { key: { bytes, until, deleted } } }. */
  runLogs: (ref) => call("GET", `${apiBase()}/results/${parts(ref)}/logs`),
  /** Deletes whole experiment runs (their folders). */
  deleteResults: (refs) => call("POST", `${apiBase()}/results/delete`, { refs }),
  /** body: { refs } or { ref, keys } → deletes logs; scores stay. */
  deleteLogs: (body) => call("POST", `${apiBase()}/logs/delete`, body),
  /** body as validate → { results: { harness, model, ok, message, cached }[], problems, errors }. */
  probe: (body) => call("POST", `${apiBase()}/experiments/probe`, body),
  projectSettings: () => call("GET", `${apiBase()}/settings`),
  /** body: { retention_days: N | null } or { reset: true }. */
  saveProjectSettings: (body) => call("POST", `${apiBase()}/settings`, body),
  settings: () => call("GET", "/api/settings"),
  saveSettings: (body) => call("POST", "/api/settings", body),
  /** The cleanup dry run across every listed project. */
  logsPreview: () => call("GET", "/api/logs/preview"),
  logsClean: () => call("POST", "/api/logs/clean", {}),
  /** The Experiments page standings over a window ("30d" | "90d" | "all"), docs/design/standings.md. */
  standings: (window = "all") => call("GET", `${apiBase()}/standings?window=${q(window)}`),
  // The run log (Log tab of the run page).
  /** One run's events after a byte offset: { events, offset, done, logs_deleted? }; `judge` reads that judge's lane. */
  log: (ref, key, { after = 0, judge } = {}) => call("GET", `${apiBase()}/results/${parts(ref)}/runs/${parts(key)}/log?after=${after}${judge ? `&judge=${q(judge)}` : ""}`),
};
