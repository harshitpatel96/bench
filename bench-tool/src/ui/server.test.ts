import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHandler } from "./server";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-ui-test-"));
const root = path.join(tmp, "root");
const uiDir = path.join(tmp, "ui");
const KEY = "coding__easy__x/s1/r1";
const runDir = path.join(root, "experiment-runs", "e", "20261211-000000", "runs", KEY);
let savedRoot: string | undefined;

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function summary(status: string, pid?: number) {
  return {
    experiment: "e", timestamp: "20261211-000000", dir: "", status, started_at: "2026-12-11T00:00:00.000Z", finished_at: null, parallel: 0, pid,
    counts: { done: 1 }, subjects: [{ label: "s1", runs: 1, scored: 0, score: null, checks: null, judge: null, spread: null }],
    benchmarks: [{ id: "coding/easy/x", title: "x", runs: 1, scored: 0, score: null, checks: null, judge: null, spread: null }],
    cells: [], rubrics: { "coding/easy/x": [] },
    runs: [{ key: KEY, benchmark: "coding/easy/x", subject: "s1", repeat: 1, status: "done", error: null, score: null, checks_score: null, judge_score: null, judge_spread: null, duration_ms: 1, cost_usd: null, criteria: {} }],
  };
}

beforeAll(async () => {
  savedRoot = process.env.BENCH_ROOT;
  process.env.BENCH_ROOT = root;
  write(path.join(tmp, "secret.txt"), "SECRET");
  write(path.join(uiDir, "index.html"), "<!doctype html><main></main>");
  write(path.join(uiDir, "js", "app.js"), "export {};");
  fs.symlinkSync(path.join(tmp, "secret.txt"), path.join(uiDir, "leak.txt"));
  const results = path.join(root, "experiment-runs", "e", "20261211-000000");
  write(path.join(results, "summary.json"), JSON.stringify(summary("done")));
  write(path.join(results, "experiment.yaml"), "tests: []\n");
  // A run whose bench run is gone: the dead pid of a process that already exited.
  const gone = Bun.spawn(["true"]);
  await gone.exited;
  write(path.join(root, "experiment-runs", "e", "20261211-000100", "summary.json"), JSON.stringify(summary("running", gone.pid)));
  write(
    path.join(runDir, "run.json"),
    JSON.stringify({ key: KEY, benchmark: "coding/easy/x", subject: "s1", repeat: 1, status: "done", judges: [], checks: [], steps: [], subject_info: { label: "s1", harness: "omp", model: null, agent: null, thinking: null, args: [], command: null, env: { TOKEN: "hunter2" } } }),
  );
  write(path.join(runDir, "prompt.md"), "the prompt");
  write(path.join(runDir, "agent-prompt.md"), "AGENT PROMPT");
  write(path.join(runDir, "raw.jsonl"), "{}");
  write(path.join(runDir, "artifacts", "ok.txt"), "fine");
  fs.symlinkSync(path.join(tmp, "secret.txt"), path.join(runDir, "artifacts", "link.txt"));
  write(path.join(root, "experiments", "x.yaml"), "name: x\ntests: []\n");
  write(path.join(tmp, "outside.yaml"), "name: outside\n");
  fs.symlinkSync(path.join(tmp, "outside.yaml"), path.join(root, "experiments", "link.yaml"));
});

afterAll(() => {
  if (savedRoot === undefined) delete process.env.BENCH_ROOT;
  else process.env.BENCH_ROOT = savedRoot;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const handle = createHandler({ port: 7460, uiDir });

function call(p: string, init: { method?: string; host?: string | null; bench?: boolean; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.host !== null) headers.host = init.host ?? "127.0.0.1:7460";
  if (init.bench) headers["x-bench"] = "1";
  return handle(new Request(`http://127.0.0.1:7460${p}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }));
}

/** The JSON body of a response, as the endpoint's documented shape; the assertions check it. */
async function jsonOf<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe("Host and X-Bench", () => {
  test("only localhost, 127.0.0.1, and [::1], on any port (forwarders shift ports)", async () => {
    for (const host of ["127.0.0.1:7460", "localhost:7460", "LOCALHOST:7460", "[::1]:7460", "localhost:17460", "127.0.0.1"]) expect((await call("/api/results", { host })).status).toBe(200);
    for (const host of ["evil.example:7460", "localhost.evil.example:7460", "127.0.0.1.evil.example", "[::2]:7460", "localhost:abc", "", null]) {
      const res = await call("/api/results", { host });
      expect(res.status).toBe(403);
      expect((await jsonOf<{ error: string }>(res)).error).toContain("not allowed");
    }
    expect((await call("/", { host: "evil.example:7460" })).status).toBe(403);
  });

  test("every non-GET request needs X-Bench: 1", async () => {
    const body = { text: "name: x\ntests: []\n" };
    expect((await call("/api/experiments/validate", { method: "POST", body })).status).toBe(403);
    expect((await call("/api/experiments/file", { method: "PUT", body: { path: "experiments/y.yaml", text: "a: 1" } })).status).toBe(403);
    expect((await call("/api/launch/cancel", { method: "POST", body: { ref: "e/20261211-000000" } })).status).toBe(403);
    expect(fs.existsSync(path.join(root, "experiments", "y.yaml"))).toBe(false);
    expect((await call("/api/experiments/validate", { method: "POST", body, bench: true })).status).toBe(200);
  });
});

describe("path containment", () => {
  test("run keys, file names, and experiment refs with .. are refused", async () => {
    for (const p of [
      "/api/results/..%2F..%2Fsecret/x",
      "/api/results/e/..",
      `/api/results/e/20261211-000000/runs/..%2F..%2F..%2Fsummary.json`,
      `/api/results/e/20261211-000000/file?key=${KEY}&name=../../../../secret.txt`,
      `/api/results/e/20261211-000000/file?key=${KEY}&name=artifacts/../../../summary.json`,
      `/api/results/e/20261211-000000/file?key=..&name=prompt.md`,
      "/api/experiments/file?path=experiments/../secret.txt",
      "/api/experiments/file?path=/etc/passwd",
    ]) {
      const res = await call(p);
      expect([400, 403, 404]).toContain(res.status);
      expect(await res.text()).not.toContain("SECRET");
    }
  });

  test("symlinks out of a folder are not followed", async () => {
    expect((await call(`/api/results/e/20261211-000000/file?key=${KEY}&name=artifacts/link.txt`)).status).toBe(403);
    expect((await call("/api/experiments/file?path=experiments/link.yaml")).status).toBe(403);
    expect((await call("/leak.txt")).status).toBe(403);
    const ok = await call(`/api/results/e/20261211-000000/file?key=${KEY}&name=artifacts/ok.txt`);
    expect(ok.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await ok.text()).toBe("fine");
  });

  test("the run never shows the agent prompt, raw output, or env values", async () => {
    const run = await jsonOf<{ files: { name: string }[]; subject_info: { env: string[] } }>(await call(`/api/results/e/20261211-000000/runs/${KEY}`));
    expect(run.files.map((f) => f.name)).toEqual(["artifacts/ok.txt", "prompt.md"]);
    expect(run.subject_info.env).toEqual(["TOKEN"]);
    expect(JSON.stringify(run)).not.toContain("hunter2");
    expect((await call(`/api/results/e/20261211-000000/file?key=${KEY}&name=agent-prompt.md`)).status).toBe(403);
    expect((await call(`/api/results/e/20261211-000000/file?key=${KEY}&name=raw.jsonl`)).status).toBe(403);
  });
});

test("a summary that says running but whose pid is gone lists as interrupted", async () => {
  const rows = await jsonOf<{ ref: string; status: string; prev: string | null }[]>(await call("/api/results"));
  expect(rows.map((r) => [r.ref, r.status])).toEqual([
    ["e/20261211-000100", "interrupted"],
    ["e/20261211-000000", "done"],
  ]);
  expect(rows[0].prev).toBe("e/20261211-000000");
  const cancel = await call("/api/launch/cancel", { method: "POST", bench: true, body: { ref: "e/20261211-000100" } });
  expect(cancel.status).toBe(409);
});

describe("static files", () => {
  test("ui/ files by extension, index.html for client routes, 404 for a missing asset", async () => {
    const js = await call("/js/app.js");
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.headers.get("cache-control")).toBe("no-cache");
    for (const p of ["/", "/e/e/20261211-000000", "/compare?runs=a/b,c/d", "/b/coding/easy/x"]) {
      const res = await call(p);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain("<main>");
    }
    expect((await call("/js/missing.js")).status).toBe(404);
    expect((await call("/api/missing")).status).toBe(404);
  });
});

test("saving an experiment: create refuses to overwrite, invalid YAML is refused", async () => {
  const put = (body: unknown) => call("/api/experiments/file", { method: "PUT", bench: true, body });
  expect(await (await put({ path: "experiments/new.yaml", text: "name: new\n", create: true })).json()).toEqual({ path: "experiments/new.yaml" });
  expect((await put({ path: "experiments/new.yaml", text: "name: other\n", create: true })).status).toBe(409);
  expect((await put({ path: "experiments/new.yaml", text: "a: [", create: false })).status).toBe(400);
  expect((await put({ path: "experiments/new.yaml", text: "name: new\nparalel: 1\n" })).status).toBe(200);
  expect(fs.readFileSync(path.join(root, "experiments", "new.yaml"), "utf8")).toBe("name: new\nparalel: 1\n");
});

test("the root: its name, folder, results and experiments folders, and README", async () => {
  expect(await jsonOf<unknown>(await call("/api/root"))).toEqual({ name: "root", path: root, results: "experiment-runs", experiments: "experiments", readme: null });
});

describe("the run gate", () => {
  const text = "name: gate\ndefaults:\n  subjects: [{ label: c, harness: command, command: [echo] }]\ntests:\n  - benchmark: coding/easy/x\n";
  interface Validation {
    problems: { path: string; message: string; line: number | null; severity: string; code: string }[];
    errors: number;
    warnings: number;
    revision: string;
  }
  const validate = async (body: Record<string, unknown>) => jsonOf<Validation>(await call("/api/experiments/validate", { method: "POST", bench: true, body: { text, ...body } }));
  const launch = (body: Record<string, unknown>) => call("/api/launch", { method: "POST", bench: true, body: { path: "experiments/gate.yaml", ...body } });

  test("validate reports each problem's severity, code, and line, the counts, and a revision of its inputs", async () => {
    const v = await validate({});
    expect(v.problems).toContainEqual({ path: "tests[0].benchmark", message: "no such benchmark", line: 5, severity: "error", code: "unknown-benchmark" });
    expect(v.errors).toBe(v.problems.filter((p) => p.severity === "error").length);
    expect(v.warnings).toBe(v.problems.filter((p) => p.severity === "warning").length);
    expect((await validate({})).revision).toBe(v.revision);
    expect((await validate({ selectors: { subject: ["c"] } })).revision).not.toBe(v.revision);
    expect((await validate({ parallel: 2 })).revision).not.toBe(v.revision);
  });

  test("launch refuses (409) without a revision, with a stale one, and with errors", async () => {
    write(path.join(root, "experiments", "gate.yaml"), text);
    const { revision } = await validate({});
    const missing = await launch({});
    expect(missing.status).toBe(409);
    expect(await jsonOf<{ stale: boolean; revision: string }>(missing)).toMatchObject({ stale: true, revision });
    expect((await launch({ revision: "0000" })).status).toBe(409);
    // A revision from other selectors is stale for these.
    expect((await launch({ revision: (await validate({ selectors: { subject: ["c"] } })).revision })).status).toBe(409);
    const bad = await launch({ revision });
    expect(bad.status).toBe(409);
    const body = await jsonOf<{ stale: boolean; errors: number; problems: { code: string }[] }>(bad);
    expect(body.stale).toBe(false);
    expect(body.errors).toBeGreaterThan(0);
    expect(body.problems.map((p) => p.code)).toContain("unknown-benchmark");
    // The file changed after the validation: stale again.
    write(path.join(root, "experiments", "gate.yaml"), `${text}# edited\n`);
    expect(await jsonOf<{ stale: boolean }>(await launch({ revision }))).toMatchObject({ stale: true });
    expect(fs.existsSync(path.join(root, "experiment-runs", "gate"))).toBe(false);
  });
});
