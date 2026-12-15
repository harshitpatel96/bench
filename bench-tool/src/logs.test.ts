import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RunningError, cleanLogs, cleanPlan, deleteExperimentRun, deleteLogs, experimentLogs, resultDirOf, workTarget } from "./logs";
import { listResults } from "./results";
import { readRootConfig, withRoot } from "./root";
import { writeSettings } from "./settings";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-logs-test-")));
const root = path.join(tmp, "root");
const work = path.join(tmp, "work");
const results = path.join(root, "experiment-runs");
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-15T12:00:00Z");
const KEYS = ["coding__easy__x/s1/r1", "coding__easy__x/s2/r1"];
const saved = { BENCH_ROOT: process.env.BENCH_ROOT, BENCH_WORK: process.env.BENCH_WORK, BENCH_CONFIG_DIR: process.env.BENCH_CONFIG_DIR };
// A live process that looks like `bench run`, for experiment runs that are running.
let live: Bun.Subprocess<"ignore", "pipe", "inherit">;

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function workFolder(id: string): string {
  write(path.join(work, id, "work", "src", "a.ts"), "x".repeat(100));
  write(path.join(work, id, "home", ".cfg"), "y");
  return path.join(work, id, "work");
}

/** A results folder with two runs (one with steps), judges, checks, bench.log, and a retry. */
function makeRun(exp: string, ts: string, o: { finishedDaysAgo?: number; running?: boolean } = {}): string {
  const dir = path.join(results, exp, ts);
  const finished = o.running ? null : new Date(NOW - (o.finishedDaysAgo ?? 0) * DAY).toISOString();
  const runs = KEYS.map((key, i) => ({ key, benchmark: "coding/easy/x", subject: `s${i + 1}`, repeat: 1, status: "done", error: null, score: 80 + i, checks_score: 90, judge_score: 70, judge_spread: null, duration_ms: 1, cost_usd: 0.5, criteria: {} }));
  const summary = { experiment: exp, timestamp: ts, dir, status: o.running ? "running" : "done", started_at: new Date(NOW - 30 * DAY).toISOString(), finished_at: finished, parallel: 0, pid: o.running ? live.pid : 1, counts: { done: 2 }, subjects: [], benchmarks: [], cells: [], rubrics: {}, runs };
  write(path.join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  write(path.join(dir, "experiment.yaml"), "tests: []\n");
  write(path.join(dir, "bench.log"), "log line\n");
  for (const [i, key] of KEYS.entries()) {
    const runDir = path.join(dir, "runs", key);
    const rec = { key, status: "done", score: 80 + i, checks_score: 90, judge_score: 70, work_dir: workFolder(`${exp}-${ts}-${i}`), steps: [], judges: [{ label: "j1", score: 70 }] };
    write(path.join(runDir, "run.json"), `${JSON.stringify(rec, null, 2)}\n`);
    for (const f of ["raw.jsonl", "transcript.md", "stderr.log"]) {
      write(path.join(runDir, f), `${f} of ${key}\n`);
      write(path.join(runDir, "judges", "j1", f), `judge ${f}\n`);
      if (i === 1) write(path.join(runDir, "steps", "1-author-s2", f), `step ${f}\n`);
    }
    for (const f of ["prompt.md", "final.md", "diff.patch", "diff.stat", "checks/ok.log", "judges/j1.json", "judges/j1/final.md", "steps/1-author-s2/final.md"]) write(path.join(runDir, f), `kept ${f}\n`);
  }
  const retried = path.join(dir, "retries", "1", KEYS[0]);
  write(path.join(retried, "run.json"), JSON.stringify({ key: KEYS[0], work_dir: workFolder(`${exp}-${ts}-retry`) }));
  write(path.join(retried, "raw.jsonl"), "old\n");
  return dir;
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else out[r] = fs.readFileSync(path.join(dir, r), "utf8");
    }
  };
  walk("");
  return out;
}

beforeAll(async () => {
  process.env.BENCH_ROOT = root;
  process.env.BENCH_WORK = work;
  process.env.BENCH_CONFIG_DIR = path.join(tmp, "config");
  live = Bun.spawn([process.execPath, "-e", "console.log('ready'); setTimeout(() => {}, 60000)", "run", "/fake/cli.ts"], { stdout: "pipe" });
  // Its argv is in /proc once it prints.
  await live.stdout.getReader().read();
});

beforeEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
  write(path.join(root, "bench.yaml"), "name: root\nresults: experiment-runs\n");
  writeSettings({ log_retention_days: 7 });
});

afterAll(() => {
  live.kill();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("what counts as logs", () => {
  test("log files of runs, steps, judges, bench.log, retries/, and work folders; nothing else", () => {
    const dir = makeRun("e", "20261201-000000");
    const logs = experimentLogs(dir);
    // Three log files of the run and of its judge, plus the work folder's 100 + 1 bytes.
    const one = ["raw.jsonl", "transcript.md", "stderr.log"].reduce((a, f) => a + `${f} of ${KEYS[0]}\n`.length + `judge ${f}\n`.length, 0) + 101;
    expect(logs.runs[KEYS[0]]).toEqual({ bytes: one, deleted: null });
    expect(logs.runs[KEYS[1]].bytes).toBeGreaterThan(one);
    const retries = "old\n".length + JSON.stringify({ key: KEYS[0], work_dir: path.join(work, "e-20261201-000000-retry", "work") }).length + 101;
    expect(logs.bytes).toBe(logs.runs[KEYS[0]].bytes + logs.runs[KEYS[1]].bytes + "log line\n".length + retries);
  });

  test("a work folder outside the work root, or through a link that leaves it, is never a target", () => {
    const own = workFolder("abc");
    expect(workTarget(own, work)).toBe(path.join(work, "abc"));
    expect(workTarget(path.join(tmp, "elsewhere", "work"), work)).toBeNull();
    write(path.join(tmp, "outside", "work", "keep.txt"), "keep");
    fs.symlinkSync(path.join(tmp, "outside"), path.join(work, "link"));
    expect(workTarget(path.join(work, "link", "work"), work)).toBeNull();
    expect(workTarget(path.join(work, ".."), work)).toBeNull();
    expect(workTarget(null, work)).toBeNull();
  });
});

describe("deleting logs", () => {
  test("keeps run.json scores, summary scores, and every kept file byte for byte", () => {
    const dir = makeRun("e", "20261201-000000");
    const before = snapshot(dir);
    const r = deleteLogs(dir, null, "user", new Date(NOW));
    expect(r.runs).toBe(2);
    const after = snapshot(dir);
    const mark = { at: new Date(NOW).toISOString(), by: "user" as const };
    for (const [f, text] of Object.entries(before)) {
      const gone = /(^|\/)(raw\.jsonl|transcript\.md|stderr\.log)$/.test(f) || f === "bench.log" || f.startsWith("retries/");
      if (gone) expect(after[f]).toBeUndefined();
      else if (f.endsWith("run.json") || f === "summary.json") expect(JSON.parse(after[f])).toEqual({ ...JSON.parse(text), logs_deleted: mark });
      else expect(after[f]).toBe(text);
    }
    const scores = (s: string) => JSON.parse(s).runs.map((x: { score: number; checks_score: number; judge_score: number }) => [x.score, x.checks_score, x.judge_score]);
    expect(scores(after["summary.json"])).toEqual(scores(before["summary.json"]));
    expect(fs.readdirSync(work)).toEqual([]);
    expect(experimentLogs(dir)).toEqual({ bytes: 0, runs: Object.fromEntries(KEYS.map((k) => [k, { bytes: 0, deleted: mark }])), deleted: mark });
  });

  test("some runs: only theirs go; bench.log and the summary stay until every run's logs are gone", () => {
    const dir = makeRun("e", "20261201-000000");
    deleteLogs(dir, [KEYS[0]], "user", new Date(NOW));
    expect(fs.existsSync(path.join(dir, "runs", KEYS[0], "raw.jsonl"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "retries", "1", KEYS[0]))).toBe(false);
    expect(fs.existsSync(path.join(dir, "runs", KEYS[1], "raw.jsonl"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "bench.log"))).toBe(true);
    expect(fs.readdirSync(work).sort()).toEqual(["e-20261201-000000-1"]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8")).logs_deleted).toBeUndefined();
    deleteLogs(dir, [KEYS[1]], "user", new Date(NOW));
    expect(fs.existsSync(path.join(dir, "bench.log"))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8")).logs_deleted.by).toBe("user");
    expect(() => deleteLogs(dir, ["nope/s/r1"], "user")).toThrow(/no run nope/);
  });

  test("refuses while the experiment run is running", () => {
    const dir = makeRun("e", "20261201-000000", { running: true });
    expect(() => deleteLogs(dir, null, "user")).toThrow(RunningError);
    expect(() => deleteExperimentRun(dir)).toThrow(RunningError);
    expect(fs.existsSync(path.join(dir, "runs", KEYS[0], "raw.jsonl"))).toBe(true);
  });
});

describe("deleting experiment runs", () => {
  test("removes the folder and its work folders; it vanishes from the results", () => {
    const dir = makeRun("e", "20261201-000000");
    makeRun("e", "20261202-000000");
    expect(listResults("e").map((x) => x.timestamp)).toEqual(["20261202-000000", "20261201-000000"]);
    expect(deleteExperimentRun(resultDirOf("e/20261201-000000"))).toBeGreaterThan(0);
    expect(fs.existsSync(dir)).toBe(false);
    expect(listResults("e").map((x) => x.timestamp)).toEqual(["20261202-000000"]);
    expect(fs.readdirSync(work).filter((n) => n.startsWith("e-20261201"))).toEqual([]);
    expect(fs.readdirSync(work).filter((n) => n.startsWith("e-20261202"))).toHaveLength(3);
    deleteExperimentRun(resultDirOf("e/20261202-000000"));
    expect(fs.existsSync(path.join(results, "e"))).toBe(false);
    expect(() => resultDirOf("e/../x")).toThrow();
  });
});

describe("retention", () => {
  test("cleans the old by finished_at, keeps the young, skips the running; dry run matches", () => {
    const old = makeRun("e", "20261101-000000", { finishedDaysAgo: 8 });
    const young = makeRun("e", "20261210-000000", { finishedDaysAgo: 6 });
    const running = makeRun("f", "20261102-000000", { running: true });
    const plan = cleanPlan(NOW);
    expect(plan.retention_days).toBe(7);
    expect(plan.items).toEqual([{ ref: "e/20261101-000000", finished_at: new Date(NOW - 8 * DAY).toISOString(), bytes: experimentLogs(old).bytes, runs: 2 }]);
    expect(plan.bytes).toBe(plan.items[0].bytes);
    const done = cleanLogs(NOW);
    expect(done).toEqual({ ...plan, deleted: true });
    expect(experimentLogs(old).bytes).toBe(0);
    expect(experimentLogs(old).deleted?.by).toBe("retention");
    expect(experimentLogs(young).bytes).toBeGreaterThan(0);
    expect(experimentLogs(running).bytes).toBeGreaterThan(0);
    expect(cleanPlan(NOW).items).toEqual([]);
  });

  test("the project override wins over the global setting, and null keeps forever", () => {
    makeRun("e", "20261101-000000", { finishedDaysAgo: 8 });
    makeRun("e", "20261110-000000", { finishedDaysAgo: 3 });
    // As the UI does per request: bench.yaml read again for each call.
    const withYaml = <T>(yaml: string, fn: () => T): T => {
      write(path.join(root, "bench.yaml"), `name: root\nresults: experiment-runs\n${yaml}`);
      return withRoot(readRootConfig(root), fn);
    };
    expect(withYaml("logs:\n  retention_days: 2\n", () => cleanPlan(NOW)).items.map((i) => i.ref)).toEqual(["e/20261110-000000", "e/20261101-000000"]);
    expect(withYaml("logs:\n  retention_days: null\n", () => cleanPlan(NOW))).toEqual({ retention_days: null, items: [], bytes: 0 });
    writeSettings({ log_retention_days: null });
    expect(withYaml("", () => cleanLogs(NOW)).items).toEqual([]);
    writeSettings({ log_retention_days: 30 });
    expect(withYaml("logs:\n  retention_days: 5\n", () => cleanLogs(NOW)).items.map((i) => i.ref)).toEqual(["e/20261101-000000"]);
    expect(fs.existsSync(path.join(results, "e", "20261101-000000", "bench.log"))).toBe(false);
    expect(fs.existsSync(path.join(results, "e", "20261110-000000", "bench.log"))).toBe(true);
  });
});
