import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHandler } from "./server";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-ui-test-")));
const home = path.join(tmp, "home");
const root = path.join(home, "root");
const other = path.join(home, "other");
const uiDir = path.join(tmp, "ui");
const KEY = "coding__easy__x/s1/r1";
const runDir = path.join(root, "experiment-runs", "e", "20261211-000000", "runs", KEY);
const saved = { HOME: process.env.HOME, BENCH_CONFIG_DIR: process.env.BENCH_CONFIG_DIR, BENCH_ROOT: process.env.BENCH_ROOT };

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
  // Two listed projects in a home folder of their own, and a project list of their own.
  process.env.HOME = home;
  process.env.BENCH_CONFIG_DIR = path.join(tmp, "config");
  delete process.env.BENCH_ROOT;
  write(path.join(root, "bench.yaml"), "name: root\nresults: experiment-runs\n");
  write(path.join(other, "bench.yaml"), "name: other\nresults: runs-of-other\n");
  write(path.join(other, "runs-of-other", "f", "20261212-000000", "summary.json"), JSON.stringify({ ...summary("done"), experiment: "f", timestamp: "20261212-000000" }));
  write(path.join(tmp, "config", "projects.json"), JSON.stringify({ projects: [{ id: "proj", name: "root", path: root }, { id: "other", name: "other", path: other }] }));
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
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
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
    for (const host of ["127.0.0.1:7460", "localhost:7460", "LOCALHOST:7460", "[::1]:7460", "localhost:17460", "127.0.0.1"]) expect((await call("/api/p/proj/results", { host })).status).toBe(200);
    for (const host of ["evil.example:7460", "localhost.evil.example:7460", "127.0.0.1.evil.example", "[::2]:7460", "localhost:abc", "", null]) {
      const res = await call("/api/p/proj/results", { host });
      expect(res.status).toBe(403);
      expect((await jsonOf<{ error: string }>(res)).error).toContain("not allowed");
    }
    expect((await call("/", { host: "evil.example:7460" })).status).toBe(403);
  });

  test("every non-GET request needs X-Bench: 1", async () => {
    const body = { text: "name: x\ntests: []\n" };
    expect((await call("/api/p/proj/experiments/validate", { method: "POST", body })).status).toBe(403);
    expect((await call("/api/p/proj/experiments/file", { method: "PUT", body: { path: "experiments/y.yaml", text: "a: 1" } })).status).toBe(403);
    expect((await call("/api/p/proj/launch/cancel", { method: "POST", body: { ref: "e/20261211-000000" } })).status).toBe(403);
    expect(fs.existsSync(path.join(root, "experiments", "y.yaml"))).toBe(false);
    expect((await call("/api/p/proj/experiments/validate", { method: "POST", body, bench: true })).status).toBe(200);
  });
});

describe("path containment", () => {
  test("run keys, file names, and experiment refs with .. are refused", async () => {
    for (const p of [
      "/api/p/proj/results/..%2F..%2Fsecret/x",
      "/api/p/proj/results/e/..",
      `/api/p/proj/results/e/20261211-000000/runs/..%2F..%2F..%2Fsummary.json`,
      `/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=../../../../secret.txt`,
      `/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=artifacts/../../../summary.json`,
      `/api/p/proj/results/e/20261211-000000/file?key=..&name=prompt.md`,
      "/api/p/proj/experiments/file?path=experiments/../secret.txt",
      "/api/p/proj/experiments/file?path=/etc/passwd",
    ]) {
      const res = await call(p);
      expect([400, 403, 404]).toContain(res.status);
      expect(await res.text()).not.toContain("SECRET");
    }
  });

  test("symlinks out of a folder are not followed", async () => {
    expect((await call(`/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=artifacts/link.txt`)).status).toBe(403);
    expect((await call("/api/p/proj/experiments/file?path=experiments/link.yaml")).status).toBe(403);
    expect((await call("/leak.txt")).status).toBe(403);
    const ok = await call(`/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=artifacts/ok.txt`);
    expect(ok.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await ok.text()).toBe("fine");
  });

  test("the run never shows the agent prompt, raw output, or env values", async () => {
    const run = await jsonOf<{ files: { name: string }[]; subject_info: { env: string[] } }>(await call(`/api/p/proj/results/e/20261211-000000/runs/${KEY}`));
    expect(run.files.map((f) => f.name)).toEqual(["artifacts/ok.txt", "prompt.md"]);
    expect(run.subject_info.env).toEqual(["TOKEN"]);
    expect(JSON.stringify(run)).not.toContain("hunter2");
    expect((await call(`/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=agent-prompt.md`)).status).toBe(403);
    expect((await call(`/api/p/proj/results/e/20261211-000000/file?key=${KEY}&name=raw.jsonl`)).status).toBe(403);
  });
});

test("a summary that says running but whose pid is gone lists as interrupted", async () => {
  const rows = await jsonOf<{ ref: string; status: string; prev: string | null }[]>(await call("/api/p/proj/results"));
  expect(rows.map((r) => [r.ref, r.status])).toEqual([
    ["e/20261211-000100", "interrupted"],
    ["e/20261211-000000", "done"],
  ]);
  expect(rows[0].prev).toBe("e/20261211-000000");
  const cancel = await call("/api/p/proj/launch/cancel", { method: "POST", bench: true, body: { ref: "e/20261211-000100" } });
  expect(cancel.status).toBe(409);
});

describe("static files", () => {
  test("ui/ files by extension; index.html for / and /p/<id>/ pages; 404 for old routes, unknown ids, and missing assets", async () => {
    const js = await call("/js/app.js");
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.headers.get("cache-control")).toBe("no-cache");
    for (const p of ["/", "/p/proj/", "/p/proj/e/e/20261211-000000", "/p/other/compare?runs=a/b,c/d", "/p/proj/b/coding/easy/x"]) {
      const res = await call(p);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain("<main>");
    }
    const unknown = await call("/p/nope/e/x");
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("<main>");
    for (const p of ["/e/e/20261211-000000", "/run", "/js/missing.js", "/api/p/proj/missing", "/api/results"]) expect((await call(p)).status).toBe(404);
  });
});

test("saving an experiment: create refuses to overwrite, invalid YAML is refused", async () => {
  const put = (body: unknown) => call("/api/p/proj/experiments/file", { method: "PUT", bench: true, body });
  expect(await (await put({ path: "experiments/new.yaml", text: "name: new\n", create: true })).json()).toEqual({ path: "experiments/new.yaml" });
  expect((await put({ path: "experiments/new.yaml", text: "name: other\n", create: true })).status).toBe(409);
  expect((await put({ path: "experiments/new.yaml", text: "a: [", create: false })).status).toBe(400);
  expect((await put({ path: "experiments/new.yaml", text: "name: new\nparalel: 1\n" })).status).toBe(200);
  expect(fs.readFileSync(path.join(root, "experiments", "new.yaml"), "utf8")).toBe("name: new\nparalel: 1\n");
});

test("the root: its name, folder, results and experiments folders, and README", async () => {
  expect(await jsonOf<unknown>(await call("/api/p/proj/root"))).toEqual({ name: "root", path: root, results: "experiment-runs", experiments: "experiments", readme: null });
});

describe("the run gate", () => {
  const text = "name: gate\ndefaults:\n  subjects: [{ label: c, harness: command, command: [echo] }]\ntests:\n  - benchmark: coding/easy/x\n";
  interface Validation {
    problems: { path: string; message: string; line: number | null; severity: string; code: string }[];
    errors: number;
    warnings: number;
    revision: string;
  }
  const validate = async (body: Record<string, unknown>) => jsonOf<Validation>(await call("/api/p/proj/experiments/validate", { method: "POST", bench: true, body: { text, ...body } }));
  const launch = (body: Record<string, unknown>) => call("/api/p/proj/launch", { method: "POST", bench: true, body: { path: "experiments/gate.yaml", ...body } });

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

describe("the central UI: projects", () => {
  const post = (p: string, body: unknown) => call(p, { method: "POST", bench: true, body });
  const listed = () => JSON.parse(fs.readFileSync(path.join(tmp, "config", "projects.json"), "utf8")).projects.map((p: { id: string }) => p.id);

  test("health names the service", async () => {
    expect(await jsonOf<unknown>(await call("/api/health"))).toMatchObject({ ok: true, service: "bench-ui" });
  });

  test("each project's endpoints read its own root; results do not leak across projects", async () => {
    const a = await jsonOf<{ ref: string }[]>(await call("/api/p/proj/results"));
    const b = await jsonOf<{ ref: string }[]>(await call("/api/p/other/results"));
    expect(a.map((r) => r.ref)).toEqual(["e/20261211-000100", "e/20261211-000000"]);
    expect(b.map((r) => r.ref)).toEqual(["f/20261212-000000"]);
    expect((await jsonOf<{ results: string }>(await call("/api/p/other/root"))).results).toBe("runs-of-other");
    expect((await call("/api/p/other/results/e/20261211-000000")).status).toBe(404);
  });

  test("bench.yaml is read again on each request", async () => {
    write(path.join(other, "bench.yaml"), "name: other\nresults: moved\n");
    expect(await jsonOf<unknown[]>(await call("/api/p/other/results"))).toEqual([]);
    write(path.join(other, "bench.yaml"), "name: other\nresults: runs-of-other\n");
    expect((await jsonOf<unknown[]>(await call("/api/p/other/results"))).length).toBe(1);
  });

  test("an unknown id is a 404 with the ids; a project whose folder is gone is a 409", async () => {
    const res = await call("/api/p/nope/results");
    expect(res.status).toBe(404);
    expect(await jsonOf<{ ids: string[] }>(res)).toMatchObject({ ids: ["proj", "other"] });
    write(path.join(tmp, "config", "projects.json"), JSON.stringify({ projects: [{ id: "proj", name: "root", path: root }, { id: "other", name: "other", path: other }, { id: "gone", name: "gone", path: path.join(home, "gone") }] }));
    expect((await call("/api/p/gone/results")).status).toBe(409);
    const list = await jsonOf<{ projects: { id: string; name: string; path: string; status: string; problem: string | null; latest_run?: { ref: string } | null; last_30_days?: unknown }[] }>(await call("/api/projects"));
    expect(list.projects.map((p) => [p.id, p.status])).toEqual([["proj", "ok"], ["other", "ok"], ["gone", "missing"]]);
    expect(list.projects[0].latest_run?.ref).toBe("e/20261211-000100");
    expect(list.projects[2]).toEqual({ id: "gone", name: "gone", path: path.join(home, "gone"), status: "missing", problem: `${path.join(home, "gone")} does not exist` });
    await post("/api/projects/remove", { id: "gone" });
  });

  test("preview and add: an existing root, guards, and a path already listed", async () => {
    const third = path.join(home, "third");
    write(path.join(third, "bench.yaml"), "name: Third One\n");
    const p = await jsonOf<{ root: string; name: string; id: string; create: boolean; problems: string[]; input: string }>(await post("/api/projects/preview", { path: "~/third/" }));
    expect(p).toMatchObject({ root: third, name: "Third One", id: "third-one", create: false, problems: [], input: "~/third/" });
    // A root inside a listed project, a folder outside the home folder, and a relative path.
    write(path.join(root, "nested", "bench.yaml"), "name: nested\n");
    for (const bad of [path.join(root, "nested"), tmp, "relative/path"]) {
      const res = await post("/api/projects/add", { path: bad });
      expect(res.status).toBe(400);
    }
    const added = await jsonOf<{ project: { id: string }; added: boolean }>(await post("/api/projects/add", { path: third, name: "proj" }));
    expect(added).toMatchObject({ project: { id: "proj-2" }, added: true });
    expect(await jsonOf<unknown>(await post("/api/projects/add", { path: path.join(third, ".") }))).toMatchObject({ project: { id: "proj-2" }, added: false });
    expect(listed()).toEqual(["proj", "other", "proj-2"]);
  });

  test("add with create runs init where there is no root; without create it refuses", async () => {
    const fresh = path.join(home, "fresh");
    const p = await jsonOf<{ create: boolean; init_dir: string; files: string[]; name: string }>(await post("/api/projects/preview", { path: fresh }));
    expect(p).toMatchObject({ create: true, init_dir: fresh, name: "fresh" });
    expect(p.files).toContain("bench.yaml");
    expect((await post("/api/projects/add", { path: fresh })).status).toBe(400);
    expect(fs.existsSync(fresh)).toBe(false);
    const r = await jsonOf<{ project: { id: string; path: string }; created: boolean; files: string[] }>(await post("/api/projects/add", { path: fresh, create: true, name: "Fresh" }));
    expect(r).toMatchObject({ project: { id: "fresh", path: fresh }, created: true });
    expect(r.files).toContain("example/easy/hello-fix/rubric.md");
    expect(fs.readFileSync(path.join(fresh, "bench.yaml"), "utf8")).toContain('name: "Fresh"');
    const bms = await jsonOf<{ benchmarks: { id: string }[] }>(await call("/api/p/fresh/benchmarks"));
    expect(bms.benchmarks.map((x) => x.id)).toEqual(["example/easy/hello-fix"]);
  }, 60_000);

  test("remove takes a project off the list and keeps its files", async () => {
    const r = await jsonOf<{ removed: { id: string; path: string } }>(await post("/api/projects/remove", { id: "fresh" }));
    expect(r.removed.id).toBe("fresh");
    expect(fs.existsSync(path.join(r.removed.path, "bench.yaml"))).toBe(true);
    expect(listed()).not.toContain("fresh");
    expect((await post("/api/projects/remove", { id: "fresh" })).status).toBe(404);
  });
});
