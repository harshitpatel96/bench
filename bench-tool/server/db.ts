// SQLite storage for batches, runs, judgements, and the owner's ratings.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import { DB_PATH, DATA_DIR } from "./config";
import type {
  BatchSummary,
  CheckResult,
  CriterionScore,
  Judgement,
  Rating,
  RunStatus,
  RunSummary,
  SubjectDef,
  TaskDef,
  Verdict,
} from "./types";

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(DB_PATH, { create: true, strict: true });
db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA foreign_keys = ON");
db.run(`CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  judge_subject_id TEXT,
  repeats INTEGER NOT NULL
)`);
db.run(`CREATE TABLE IF NOT EXISTS runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  repeat_index INTEGER NOT NULL,
  judge_subject_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  exit_code INTEGER,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  duration_ms INTEGER,
  cost_usd REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  base_commit TEXT,
  prompt TEXT NOT NULL,
  task_json TEXT NOT NULL,
  subject_json TEXT NOT NULL,
  checks_json TEXT,
  checks_score REAL
)`);
db.run("CREATE INDEX IF NOT EXISTS runs_batch ON runs(batch_id)");
db.run("CREATE INDEX IF NOT EXISTS runs_status ON runs(status)");
db.run(`CREATE TABLE IF NOT EXISTS judgements (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  judge_subject_id TEXT NOT NULL,
  status TEXT NOT NULL,
  scores_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  score REAL,
  error TEXT,
  cost_usd REAL,
  created_at INTEGER NOT NULL
)`);
db.run(`CREATE TABLE IF NOT EXISTS ratings (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  scores_json TEXT NOT NULL,
  verdict TEXT,
  notes TEXT NOT NULL,
  score REAL,
  updated_at INTEGER NOT NULL
)`);

export interface RunRow {
  id: string;
  batch_id: string;
  task_id: string;
  subject_id: string;
  repeat_index: number;
  judge_subject_id: string | null;
  status: RunStatus;
  error: string | null;
  exit_code: number | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  duration_ms: number | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  base_commit: string | null;
  prompt: string;
  task_json: string;
  subject_json: string;
  checks_json: string | null;
  checks_score: number | null;
}

/** Run columns that the runner updates. */
export type RunUpdate = Partial<Omit<RunRow, "id" | "batch_id" | "task_id" | "subject_id" | "repeat_index" | "created_at" | "prompt" | "task_json" | "subject_json">>;

export function newId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 10);
}

export function insertBatch(b: { id: string; label: string; judge_subject_id: string | null; repeats: number }): void {
  db.query("INSERT INTO batches (id, label, created_at, judge_subject_id, repeats) VALUES ($id, $label, $created_at, $judge, $repeats)").run({
    id: b.id,
    label: b.label,
    created_at: Date.now(),
    judge: b.judge_subject_id,
    repeats: b.repeats,
  });
}

export function insertRun(r: {
  id: string;
  batch_id: string;
  task: TaskDef;
  subject: SubjectDef;
  repeat_index: number;
  judge_subject_id: string | null;
  prompt: string;
}): void {
  db.query(
    `INSERT INTO runs (id, batch_id, task_id, subject_id, repeat_index, judge_subject_id, status, created_at, prompt, task_json, subject_json)
     VALUES ($id, $batch_id, $task_id, $subject_id, $repeat_index, $judge, 'queued', $created_at, $prompt, $task_json, $subject_json)`,
  ).run({
    id: r.id,
    batch_id: r.batch_id,
    task_id: r.task.id,
    subject_id: r.subject.id,
    repeat_index: r.repeat_index,
    judge: r.judge_subject_id,
    created_at: Date.now(),
    prompt: r.prompt,
    task_json: JSON.stringify(r.task),
    subject_json: JSON.stringify(r.subject),
  });
}

export function updateRun(id: string, fields: RunUpdate): void {
  const keys = Object.keys(fields) as (keyof RunUpdate)[];
  if (keys.length === 0) return;
  const params: Record<string, string | number | null> = { id };
  for (const k of keys) params[k] = fields[k] ?? null;
  db.query(`UPDATE runs SET ${keys.map((k) => `${k} = $${k}`).join(", ")} WHERE id = $id`).run(params);
}

export function getRun(id: string): RunRow | null {
  return db.query<RunRow, { id: string }>("SELECT * FROM runs WHERE id = $id").get({ id });
}

/** The oldest queued run that is not in `skip`. */
export function nextQueued(skip: Set<string>): RunRow | null {
  const rows = db.query<RunRow, []>("SELECT * FROM runs WHERE status = 'queued' ORDER BY seq LIMIT 50").all();
  return rows.find((r) => !skip.has(r.id)) ?? null;
}

export function deleteRun(id: string): void {
  db.query("DELETE FROM runs WHERE id = $id").run({ id });
}

/** After a restart: queued runs wait again, runs that were in progress fail. */
export function recoverInterrupted(): void {
  db.run(
    `UPDATE runs SET status = 'failed', error = 'The server stopped during this run.', finished_at = ${Date.now()}
     WHERE status IN ('preparing', 'running', 'checking', 'judging')`,
  );
  db.run("UPDATE judgements SET status = 'failed', error = 'The server stopped during judging.' WHERE status = 'pending'");
}

interface SummaryRow extends RunRow {
  batch_label: string;
  j_status: Judgement["status"] | null;
  j_score: number | null;
  r_score: number | null;
  r_verdict: Verdict | null;
}

const SUMMARY_SELECT = `SELECT r.*, b.label AS batch_label, j.status AS j_status, j.score AS j_score,
  g.score AS r_score, g.verdict AS r_verdict
  FROM runs r JOIN batches b ON b.id = r.batch_id
  LEFT JOIN judgements j ON j.run_id = r.id
  LEFT JOIN ratings g ON g.run_id = r.id`;

function toSummary(row: SummaryRow): RunSummary {
  const task = JSON.parse(row.task_json) as TaskDef;
  const subject = JSON.parse(row.subject_json) as SubjectDef;
  return {
    id: row.id,
    batch_id: row.batch_id,
    batch_label: row.batch_label,
    task_id: row.task_id,
    task_title: task.title,
    category: task.category,
    subject_id: row.subject_id,
    subject_name: subject.name,
    repeat_index: row.repeat_index,
    status: row.status,
    error: row.error,
    exit_code: row.exit_code,
    created_at: row.created_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
    duration_ms: row.duration_ms,
    cost_usd: row.cost_usd,
    input_tokens: row.input_tokens,
    output_tokens: row.output_tokens,
    checks_score: row.checks_score,
    judge_score: row.j_score,
    human_score: row.r_score,
    verdict: row.r_verdict,
    judge_status: row.j_status ?? "none",
    judge_subject_id: row.judge_subject_id,
    timeout_sec: task.timeout_sec,
    activity: null,
  };
}

export interface RunFilter {
  batch_id?: string;
  task_id?: string;
  subject_id?: string;
  category?: string;
  /** A run status, or "active" for every status before the run finishes. */
  status?: string;
  limit?: number;
}

export function listRuns(f: RunFilter): RunSummary[] {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  for (const key of ["batch_id", "task_id", "subject_id"] as const) {
    if (f[key]) {
      where.push(`r.${key} = $${key}`);
      params[key] = f[key];
    }
  }
  // "active" means any status before the run finishes.
  if (f.status === "active") {
    where.push("r.status IN ('queued', 'preparing', 'running', 'checking', 'judging')");
  } else if (f.status) {
    where.push("r.status = $status");
    params.status = f.status;
  }
  if (f.category) {
    where.push("json_extract(r.task_json, '$.category') = $category");
    params.category = f.category;
  }
  const limit = f.limit ? `LIMIT ${Math.max(1, Math.floor(f.limit))}` : "";
  const sql = `${SUMMARY_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY r.seq DESC ${limit}`;
  return db.query<SummaryRow, typeof params>(sql).all(params).map(toSummary);
}

export function runSummary(id: string): RunSummary | null {
  const row = db.query<SummaryRow, { id: string }>(`${SUMMARY_SELECT} WHERE r.id = $id`).get({ id });
  return row ? toSummary(row) : null;
}

export function parseChecks(row: RunRow): CheckResult[] {
  return row.checks_json ? (JSON.parse(row.checks_json) as CheckResult[]) : [];
}

interface JudgementRow {
  judge_subject_id: string;
  status: Judgement["status"];
  scores_json: string;
  summary: string;
  score: number | null;
  error: string | null;
  cost_usd: number | null;
  created_at: number;
}

export function getJudgement(runId: string): Judgement | null {
  const row = db
    .query<JudgementRow, { id: string }>(
      "SELECT judge_subject_id, status, scores_json, summary, score, error, cost_usd, created_at FROM judgements WHERE run_id = $id",
    )
    .get({ id: runId });
  if (!row) return null;
  const { scores_json, ...rest } = row;
  return { ...rest, scores: JSON.parse(scores_json) as CriterionScore[] };
}

export function setJudgement(runId: string, j: Judgement): void {
  db.query(
    `INSERT OR REPLACE INTO judgements (run_id, judge_subject_id, status, scores_json, summary, score, error, cost_usd, created_at)
     VALUES ($run_id, $judge, $status, $scores, $summary, $score, $error, $cost, $created_at)`,
  ).run({
    run_id: runId,
    judge: j.judge_subject_id,
    status: j.status,
    scores: JSON.stringify(j.scores),
    summary: j.summary,
    score: j.score,
    error: j.error,
    cost: j.cost_usd,
    created_at: j.created_at,
  });
}

interface RatingRow {
  scores_json: string;
  verdict: Verdict | null;
  notes: string;
  score: number | null;
  updated_at: number;
}

export function getRating(runId: string): Rating | null {
  const row = db
    .query<RatingRow, { id: string }>("SELECT scores_json, verdict, notes, score, updated_at FROM ratings WHERE run_id = $id")
    .get({ id: runId });
  if (!row) return null;
  const { scores_json, ...rest } = row;
  return { ...rest, scores: JSON.parse(scores_json) as Record<string, number> };
}

export function setRating(runId: string, r: Rating): void {
  db.query(
    `INSERT OR REPLACE INTO ratings (run_id, scores_json, verdict, notes, score, updated_at)
     VALUES ($run_id, $scores, $verdict, $notes, $score, $updated_at)`,
  ).run({ run_id: runId, scores: JSON.stringify(r.scores), verdict: r.verdict, notes: r.notes, score: r.score, updated_at: r.updated_at });
}

/** Per-criterion scores (1-5) from finished judgements and from ratings, by run id. */
export function criterionScores(): Map<string, { judge: Record<string, number>; human: Record<string, number> }> {
  const out = new Map<string, { judge: Record<string, number>; human: Record<string, number> }>();
  const entry = (runId: string) => {
    let e = out.get(runId);
    if (!e) {
      e = { judge: {}, human: {} };
      out.set(runId, e);
    }
    return e;
  };
  const rows = (sql: string) => db.query<{ run_id: string; scores_json: string }, []>(sql).all();
  for (const j of rows("SELECT run_id, scores_json FROM judgements WHERE status = 'done'")) {
    for (const s of JSON.parse(j.scores_json) as CriterionScore[]) entry(j.run_id).judge[s.id] = s.score;
  }
  for (const r of rows("SELECT run_id, scores_json FROM ratings")) Object.assign(entry(r.run_id).human, JSON.parse(r.scores_json));
  return out;
}

export function listBatches(): BatchSummary[] {
  const batches = db
    .query<Omit<BatchSummary, "counts">, []>(
      `SELECT b.id, b.label, b.created_at, b.judge_subject_id, b.repeats,
              MIN(r.started_at) AS started_at, MAX(r.finished_at) AS finished_at,
              AVG(CASE WHEN r.status IN ('done', 'failed', 'timeout') THEN r.finished_at - r.started_at END) AS mean_run_ms
       FROM batches b LEFT JOIN runs r ON r.batch_id = b.id
       GROUP BY b.id ORDER BY b.created_at DESC`,
    )
    .all();
  const counts = db.query<{ batch_id: string; status: RunStatus; n: number }, []>(
    "SELECT batch_id, status, COUNT(*) AS n FROM runs GROUP BY batch_id, status",
  ).all();
  const byBatch = new Map<string, BatchSummary["counts"]>();
  for (const c of counts) {
    const m = byBatch.get(c.batch_id) ?? {};
    m[c.status] = c.n;
    byBatch.set(c.batch_id, m);
  }
  return batches.map((b) => ({ ...b, counts: byBatch.get(b.id) ?? {} }));
}

export function batchExists(id: string): boolean {
  return db.query("SELECT 1 FROM batches WHERE id = $id").get({ id }) !== null;
}

/** Counts of queued and in-progress runs. */
export function queueCounts(): { queued: number; running: number } {
  const row = db
    .query<{ queued: number; running: number }, []>(
      `SELECT COALESCE(SUM(status = 'queued'), 0) AS queued,
              COALESCE(SUM(status IN ('preparing', 'running', 'checking', 'judging')), 0) AS running FROM runs`,
    )
    .get();
  return row ?? { queued: 0, running: 0 };
}
