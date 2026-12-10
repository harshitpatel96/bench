// HTTP server: the JSON API and the static web UI, on 127.0.0.1 only.
import fs from "node:fs";
import path from "node:path";
import * as agents from "./agents";
import * as catalog from "./catalog";
import { UserError } from "./catalog";
import { CONCURRENCY, DATA_DIR, PORT, SUBJECTS_DIR, WEB_DIR } from "./config";
import * as db from "./db";
import * as runner from "./runner";
import { rubricScore } from "./grading";
import { ACTIVE_STATUSES, type ChartCriterion, type ChartsResponse, type RunDetail, type RunSummary, type TaskDef, type Verdict } from "./types";

const VERDICTS: readonly Verdict[] = ["accept", "minor-edits", "major-edits", "reject"];
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
/** Extra local ports that forward to this server, for example a VS Code port forward. */
const TUNNEL_PORTS = (process.env.BENCH_TUNNEL_PORTS ?? "").split(",").filter(Boolean).map(Number);

class NotFound extends Error {}

type Params = Record<string, string>;
type Handler = (req: Request, p: Params, url: URL) => Response | Promise<Response> | unknown;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new UserError("the request body must be JSON");
  }
}

function mustTask(id: string): TaskDef {
  const task = catalog.findTask(id);
  if (!task) throw new NotFound(`task "${id}" does not exist`);
  return task;
}

function mustRun(id: string): db.RunRow {
  const row = db.getRun(id);
  if (!row) throw new NotFound(`run "${id}" does not exist`);
  return row;
}

function runArtifacts(id: string): string[] {
  const dir = runner.runDir(id);
  const names = ["prompt.md", "transcript.txt", "stdout.log", "stderr.log", "diff.patch", "diff.stat", "final.md"];
  const found = names.filter((n) => fs.existsSync(path.join(dir, n)));
  found.push(...catalog.listFiles(path.join(dir, "outputs")).map((f) => `outputs/${f}`));
  for (const n of ["prompt.md", "transcript.txt", "stdout.log", "stderr.log", "final.md"]) {
    if (fs.existsSync(path.join(dir, "judge", n))) found.push(`judge/${n}`);
  }
  return found;
}

/** The last non-empty line of a growing transcript, read from its last 4 KiB. */
function lastLine(file: string): string | null {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, 4096);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, size - length);
    const line = buf.toString("utf8").split("\n").map((l) => l.trim()).filter(Boolean).pop();
    return line ? line.slice(0, 200) : null;
  } finally {
    fs.closeSync(fd);
  }
}

/** Adds what an active run does now: its step, or the last line that the agent or the judge wrote. */
function withActivity(run: RunSummary): RunSummary {
  const dir = runner.runDir(run.id);
  switch (run.status) {
    case "preparing":
      return { ...run, activity: "Copying the fixture and running setup" };
    case "running":
      return { ...run, activity: lastLine(path.join(dir, "transcript.txt")) ?? "Starting the agent" };
    case "checking":
      return { ...run, activity: "Running the checks" };
    case "judging":
      return { ...run, activity: `Judge: ${lastLine(path.join(dir, "judge", "transcript.txt")) ?? "starting"}` };
    default:
      return run;
  }
}

function runDetail(id: string): RunDetail {
  const row = mustRun(id);
  const summary = withActivity(db.runSummary(id)!);
  return {
    ...summary,
    prompt: row.prompt,
    task: JSON.parse(row.task_json),
    subject: JSON.parse(row.subject_json),
    checks: db.parseChecks(row),
    judgement: db.getJudgement(id),
    rating: db.getRating(id),
    artifacts: runArtifacts(id),
  };
}

function queueRuns(input: { task_ids?: string[]; subject_ids?: string[]; repeats?: number; judge_subject_id?: string | null; label?: string }) {
  const taskIds = input.task_ids ?? [];
  const subjectIds = input.subject_ids ?? [];
  const repeats = Number(input.repeats ?? 1);
  if (!taskIds.length) throw new UserError("pick at least one task");
  if (!subjectIds.length) throw new UserError("pick at least one subject");
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new UserError("repeats must be from 1 to 10");
  const { tasks } = catalog.loadTasks();
  const { subjects } = catalog.loadSubjects();
  const pick = <T extends { id: string }>(all: T[], ids: string[], kind: string): T[] =>
    ids.map((id) => {
      const found = all.find((x) => x.id === id);
      if (!found) throw new UserError(`${kind} "${id}" does not exist`);
      return found;
    });
  const chosenTasks = pick(tasks, taskIds, "task");
  const chosenSubjects = pick(subjects, subjectIds, "subject");
  const judgeId = input.judge_subject_id || null;
  if (judgeId && !subjects.some((s) => s.id === judgeId)) throw new UserError(`judge "${judgeId}" does not exist`);

  const batchId = db.newId();
  const label = input.label?.trim() || `${chosenSubjects.map((s) => s.name).join(" vs ")} · ${chosenTasks.length} task${chosenTasks.length > 1 ? "s" : ""}`;
  db.insertBatch({ id: batchId, label, judge_subject_id: judgeId, repeats });
  const runIds: string[] = [];
  // Subjects alternate, so that a cancelled or slow batch still compares them fairly.
  for (let r = 0; r < repeats; r++) {
    for (const task of chosenTasks) {
      for (const subject of chosenSubjects) {
        const id = db.newId();
        db.insertRun({ id, batch_id: batchId, task, subject, repeat_index: r, judge_subject_id: judgeId, prompt: task.prompt + runner.PROMPT_SUFFIX });
        runIds.push(id);
      }
    }
  }
  runner.pump();
  return { batch_id: batchId, run_ids: runIds };
}

function mean(values: (number | null)[]): { value: number | null; n: number } {
  const nums = values.filter((v): v is number => v !== null);
  return { value: nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null, n: nums.length };
}

function leaderboard(url: URL) {
  const runs = db
    .listRuns({ category: url.searchParams.get("category") ?? undefined, task_id: url.searchParams.get("task_id") ?? undefined })
    .filter((r) => r.status !== "cancelled");
  const bySubject = Map.groupBy(runs, (r) => r.subject_id);
  const finished = (r: RunSummary) => !ACTIVE_STATUSES.includes(r.status);
  const rows = [...bySubject.entries()].map(([subjectId, list]) => {
    const done = list.filter(finished);
    const human = mean(done.map((r) => r.human_score));
    const judge = mean(done.map((r) => r.judge_score));
    const checks = mean(done.map((r) => r.checks_score));
    const withVerdict = done.filter((r) => r.verdict);
    return {
      subject_id: subjectId,
      subject_name: list[0].subject_name,
      runs: list.length,
      finished: done.length,
      failures: done.filter((r) => r.status === "failed" || r.status === "timeout").length,
      score: mean(done.map((r) => r.human_score ?? r.judge_score)).value,
      human_score: human.value,
      human_n: human.n,
      judge_score: judge.value,
      judge_n: judge.n,
      checks_score: checks.value,
      checks_n: checks.n,
      accept_rate: withVerdict.length
        ? withVerdict.filter((r) => r.verdict === "accept" || r.verdict === "minor-edits").length / withVerdict.length
        : null,
      cost_usd: mean(done.map((r) => r.cost_usd)).value,
      duration_ms: mean(done.map((r) => r.duration_ms)).value,
    };
  });
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));

  const taskMap = new Map<string, { id: string; title: string; category: string }>();
  const cells: Record<string, Record<string, unknown>> = {};
  for (const [subjectId, list] of bySubject) {
    cells[subjectId] = {};
    for (const [taskId, taskRuns] of Map.groupBy(list.filter(finished), (r) => r.task_id)) {
      taskMap.set(taskId, { id: taskId, title: taskRuns[0].task_title, category: taskRuns[0].category });
      cells[subjectId][taskId] = {
        score: mean(taskRuns.map((r) => r.human_score ?? r.judge_score)).value,
        human_score: mean(taskRuns.map((r) => r.human_score)).value,
        judge_score: mean(taskRuns.map((r) => r.judge_score)).value,
        checks_score: mean(taskRuns.map((r) => r.checks_score)).value,
        n: taskRuns.length,
      };
    }
  }
  const matrixTasks = [...taskMap.values()].sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
  return {
    rows,
    matrix: { tasks: matrixTasks, subjects: rows.map((r) => ({ id: r.subject_id, name: r.subject_name })), cells },
  };
}

/** Finished runs and their per-criterion scores, for the charts. Filters: category, task_id, subject_id. */
function charts(url: URL): ChartsResponse {
  const q = (k: string) => url.searchParams.get(k) || undefined;
  const runs = db
    .listRuns({ category: q("category"), task_id: q("task_id"), subject_id: q("subject_id") })
    .filter((r) => r.status === "done" || r.status === "failed" || r.status === "timeout")
    .map((r) => ({ ...r, score: r.human_score ?? r.judge_score }));
  const scores = db.criterionScores();
  const criteria: ChartCriterion[] = [];
  for (const run of runs) {
    const s = scores.get(run.id);
    if (!s) continue;
    const task = JSON.parse(db.getRun(run.id)!.task_json) as TaskDef;
    for (const c of task.rubric) {
      const judge = s.judge[c.id] ?? null;
      const human = s.human[c.id] ?? null;
      if (judge === null && human === null) continue;
      criteria.push({
        run_id: run.id,
        subject_id: run.subject_id,
        task_id: run.task_id,
        category: run.category,
        criterion_id: c.id,
        criterion_name: c.name,
        weight: c.weight,
        judge,
        human,
      });
    }
  }
  return { runs: runs.reverse(), criteria };
}

function artifact(id: string, url: URL): Response {
  mustRun(id);
  const rel = url.searchParams.get("path") ?? "";
  const dir = runner.runDir(id);
  const file = path.resolve(dir, rel);
  if (!rel || !file.startsWith(dir + path.sep)) throw new UserError("bad artifact path");
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new NotFound(`no artifact ${rel}`);
  const offset = Math.max(0, Math.min(Number(url.searchParams.get("offset") ?? 0) || 0, stat.size));
  return new Response(Bun.file(file).slice(offset, stat.size), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Size": String(stat.size), "Cache-Control": "no-store" },
  });
}

function saveRating(id: string, input: { scores?: Record<string, unknown>; verdict?: unknown; notes?: unknown }) {
  const row = mustRun(id);
  const task = JSON.parse(row.task_json) as TaskDef;
  const scores: Record<string, number> = {};
  for (const [key, value] of Object.entries(input.scores ?? {})) {
    if (value === null || value === undefined) continue;
    if (!task.rubric.some((c) => c.id === key)) throw new UserError(`"${key}" is not in this task's rubric`);
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw new UserError(`score for "${key}" must be an integer from 1 to 5`);
    scores[key] = n;
  }
  const verdict = (input.verdict ?? null) as Verdict | null;
  if (verdict !== null && !VERDICTS.includes(verdict)) throw new UserError(`verdict must be one of ${VERDICTS.join(", ")}`);
  const rating = { scores, verdict, notes: String(input.notes ?? ""), score: rubricScore(task.rubric, scores), updated_at: Date.now() };
  db.setRating(id, rating);
  return { rating };
}

function rerun(id: string) {
  const row = mustRun(id);
  const task = catalog.findTask(row.task_id);
  const subject = catalog.findSubject(row.subject_id);
  if (!task) throw new UserError(`task "${row.task_id}" no longer exists`);
  if (!subject) throw new UserError(`subject "${row.subject_id}" no longer exists`);
  const newId = db.newId();
  db.insertRun({
    id: newId,
    batch_id: row.batch_id,
    task,
    subject,
    repeat_index: row.repeat_index,
    judge_subject_id: row.judge_subject_id,
    prompt: task.prompt + runner.PROMPT_SUFFIX,
  });
  runner.pump();
  return { run_id: newId };
}

const routes: [method: string, pattern: string, handler: Handler][] = [
  ["GET", "/api/status", () => ({ concurrency: CONCURRENCY, ...db.queueCounts(), data_dir: DATA_DIR })],
  ["GET", "/api/templates", () => ({ task_yaml: catalog.TASK_TEMPLATE, subject_yaml: catalog.SUBJECT_TEMPLATE })],

  ["GET", "/api/tasks", () => catalog.loadTasks()],
  ["POST", "/api/tasks", async (req) => ({ task: catalog.createTask(await body(req)) })],
  [
    "GET",
    "/api/tasks/:id",
    (_req, p) => {
      const task = mustTask(p.id);
      return {
        task,
        yaml: fs.readFileSync(path.join(task.dir, "task.yaml"), "utf8"),
        fixture_files: catalog.listFiles(path.join(task.dir, "fixture")),
        hidden_files: catalog.listFiles(path.join(task.dir, "hidden")),
        has_reference: fs.existsSync(path.join(task.dir, "reference")),
      };
    },
  ],
  ["GET", "/api/harnesses", async () => ({ harnesses: await agents.harnessOptions() })],
  [
    "POST",
    "/api/subjects/compose",
    async (req) => {
      const b = await body<{ harness: agents.Harness; model?: string; agent?: string; instructions?: string; extra_args?: string[]; name?: string; id?: string }>(req);
      const existingIds = catalog.loadSubjects().subjects.map((s) => s.id);
      return agents.composeSubject({ ...b, model: b.model ?? "default" }, existingIds);
    },
  ],
  ["GET", "/api/subjects", () => catalog.loadSubjects()],
  [
    "POST",
    "/api/subjects",
    async (req) => {
      const b = await body<{ id: string; yaml: string; instructions?: string }>(req);
      const id = String(b.id ?? "").trim();
      const yaml = String(b.yaml ?? "");
      const instructions = b.instructions?.trim();
      if (instructions && !yaml.includes(`subjects/prompts/${id}.md`)) {
        throw new UserError(`the YAML must reference the instructions file subjects/prompts/${id}.md`);
      }
      // saveSubject checks the id, that the subject is new, and the YAML before it writes anything.
      const subject = catalog.saveSubject(id, yaml, true);
      if (instructions) {
        fs.mkdirSync(path.join(SUBJECTS_DIR, "prompts"), { recursive: true });
        fs.writeFileSync(path.join(SUBJECTS_DIR, "prompts", `${id}.md`), `${instructions}\n`);
      }
      return { subject };
    },
  ],
  [
    "GET",
    "/api/subjects/:id",
    (_req, p) => {
      const subject = catalog.findSubject(p.id);
      if (!subject) throw new NotFound(`subject "${p.id}" does not exist`);
      return { subject, yaml: fs.readFileSync(subject.file, "utf8") };
    },
  ],
  ["PUT", "/api/subjects/:id", async (req, p) => ({ subject: catalog.saveSubject(p.id, (await body<{ yaml: string }>(req)).yaml, false) })],

  ["GET", "/api/batches", () => ({ batches: db.listBatches() })],
  ["POST", "/api/batches", async (req) => queueRuns(await body(req))],
  [
    "POST",
    "/api/batches/:id/cancel",
    (_req, p) => {
      if (!db.batchExists(p.id)) throw new NotFound(`batch "${p.id}" does not exist`);
      const runs = db.listRuns({ batch_id: p.id }).filter((r) => ACTIVE_STATUSES.includes(r.status));
      // Queued runs first, so that a finished active run does not start one of them.
      runs.sort((a, b) => Number(b.status === "queued") - Number(a.status === "queued"));
      return { cancelled: runs.filter((r) => runner.cancel(r.id)).length };
    },
  ],

  [
    "GET",
    "/api/runs",
    (_req, _p, url) => {
      const q = (k: string) => url.searchParams.get(k) || undefined;
      const limit = Number(q("limit") ?? 200);
      return {
        runs: db
          .listRuns({ batch_id: q("batch_id"), task_id: q("task_id"), subject_id: q("subject_id"), category: q("category"), status: q("status"), limit })
          .map(withActivity),
      };
    },
  ],
  ["GET", "/api/runs/:id", (_req, p) => ({ run: runDetail(p.id) })],
  ["GET", "/api/runs/:id/artifact", (_req, p, url) => artifact(p.id, url)],
  [
    "POST",
    "/api/runs/:id/cancel",
    (_req, p) => {
      mustRun(p.id);
      if (!runner.cancel(p.id)) throw new UserError("the run already finished");
      return { ok: true };
    },
  ],
  [
    "POST",
    "/api/runs/:id/rejudge",
    async (req, p) => {
      mustRun(p.id);
      const { judge_subject_id } = await body<{ judge_subject_id?: string }>(req);
      const judge = judge_subject_id ? catalog.findSubject(judge_subject_id) : undefined;
      if (!judge) throw new UserError(`judge "${judge_subject_id ?? ""}" does not exist`);
      try {
        runner.rejudge(p.id, judge);
      } catch (e) {
        throw new UserError((e as Error).message);
      }
      return { ok: true };
    },
  ],
  ["POST", "/api/runs/:id/rerun", (_req, p) => rerun(p.id)],
  ["PUT", "/api/runs/:id/rating", async (req, p) => saveRating(p.id, await body(req))],
  [
    "DELETE",
    "/api/runs/:id",
    (_req, p) => {
      const row = mustRun(p.id);
      if (ACTIVE_STATUSES.includes(row.status)) throw new UserError("cancel the run before you delete it");
      db.deleteRun(p.id);
      fs.rmSync(runner.runDir(p.id), { recursive: true, force: true });
      return { ok: true };
    },
  ],
  ["GET", "/api/leaderboard", (_req, _p, url) => leaderboard(url)],
  ["GET", "/api/charts", (_req, _p, url) => charts(url)],
];

const compiled = routes.map(([method, pattern, handler]) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  return { method, re, handler };
});

function hostAllowed(req: Request): boolean {
  const host = req.headers.get("host") ?? "";
  const m = host.match(/^(localhost|127\.0\.0\.1|\[::1\]):(\d+)$/);
  return !!m && LOOPBACK.includes(m[1]) && (Number(m[2]) === PORT || TUNNEL_PORTS.includes(Number(m[2])));
}

async function api(req: Request, url: URL): Promise<Response> {
  if (req.method !== "GET" && req.headers.get("x-bench") !== "1") return json({ error: "write requests need the X-Bench: 1 header" }, 403);
  for (const r of compiled) {
    const m = url.pathname.match(r.re);
    if (!m || r.method !== req.method) continue;
    try {
      const out = await r.handler(req, (m.groups ?? {}) as Params, url);
      return out instanceof Response ? out : json(out);
    } catch (e) {
      if (e instanceof UserError) return json({ error: e.message }, 400);
      if (e instanceof NotFound) return json({ error: e.message }, 404);
      console.error(`${req.method} ${url.pathname}:`, e);
      return json({ error: (e as Error).message }, 500);
    }
  }
  return json({ error: "not found" }, 404);
}

function staticFile(url: URL): Response {
  const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return new Response("not found", { status: 404 });
  }
  return new Response(Bun.file(file), { headers: { "Cache-Control": "no-cache" } });
}

db.recoverInterrupted();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  idleTimeout: 60,
  fetch(req) {
    if (!hostAllowed(req)) return new Response("forbidden host", { status: 403 });
    const url = new URL(req.url);
    return url.pathname.startsWith("/api/") ? api(req, url) : staticFile(url);
  },
});
runner.pump();
console.log(`agent-bench on http://localhost:${server.port}  (data in ${DATA_DIR})`);

// SIGHUP comes when the terminal or tmux session that runs the server closes.
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(sig, () => {
    runner.cancelAll();
    // Give the subjects a moment to get SIGTERM, then exit.
    setTimeout(() => process.exit(0), 1500);
  });
}
